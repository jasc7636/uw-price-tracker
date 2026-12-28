package httpapi

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"time"

	"github.com/oklog/ulid/v2"

	"uncharted-waters/server/internal/access"
	"uncharted-waters/server/internal/api"
	"uncharted-waters/server/internal/media"
	"uncharted-waters/server/internal/mediainfo"
	"uncharted-waters/server/internal/observations"
)

// UploadLimits are the configured upload limits.
type UploadLimits struct {
	MaxFileBytes    int64 // per file
	MaxRequestBytes int64 // the whole request body
	ChunkBytes      int64 // of a file sent in chunks, at most MaxRequestBytes
	MaxDimension    int   // width and height in pixels, on the longer side
	MaxVideo        time.Duration
}

// QueueLimits are the configured queue caps and what the Retry-After of a
// full queue is estimated from.
type QueueLimits struct {
	Caps        observations.Caps
	WorkerCount int
}

// secondsPerJob is the estimated processing time of one job, for
// Retry-After.
const secondsPerJob = 2

// Retry-After of a full queue is kept between these, in seconds.
const (
	minRetryAfter = 30
	maxRetryAfter = 600
)

// maxFilesPerUpload is the contract's limit of files per request.
const maxFilesPerUpload = 20

// errBrokenUpload means that a file couldn't be read to its end, from the
// request or from its chunks.
var errBrokenUpload = errors.New("the file couldn't be read to its end")

// limitUploads refuses an upload whose declared length is over the request
// limit before reading it, and stops reading one without a declared length
// once it passes the limit (CreateUpload then answers 413).
func limitUploads(next http.Handler, maxBytes int64) http.Handler {
	path := BasePath + "/uploads"
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost && r.URL.Path == path {
			if r.ContentLength > maxBytes {
				writeProblem(w, requestTooLarge(maxBytes))
				return
			}
			r.Body = http.MaxBytesReader(w, r.Body, maxBytes)
		}
		next.ServeHTTP(w, r)
	})
}

func requestTooLarge(maxBytes int64) api.Problem {
	return newProblem(http.StatusRequestEntityTooLarge, problemTooLarge,
		fmt.Sprintf("An upload may be at most %d bytes in total.", maxBytes))
}

// brokenUpload is the answer when the body couldn't be read: 413 when it
// passed the request limit, else 400.
func brokenUpload(err error) api.CreateUploadResponseObject {
	if tooLarge, ok := errors.AsType[*http.MaxBytesError](err); ok {
		return api.CreateUpload413ApplicationProblemPlusJSONResponse{
			PayloadTooLargeApplicationProblemPlusJSONResponse: api.PayloadTooLargeApplicationProblemPlusJSONResponse(
				requestTooLarge(tooLarge.Limit)),
		}
	}
	return uploadBadRequest("the upload was interrupted or isn't valid multipart/form-data")
}

// CreateUpload stores each file of the request and queues one job per
// accepted file. Each file streams to a temporary file in the media folder
// while its SHA-256 is computed, and is renamed into place before its
// observation and job are committed, all files of the request together.
func (s *Server) CreateUpload(ctx context.Context, req api.CreateUploadRequestObject) (api.CreateUploadResponseObject, error) {
	p, ok := principalFrom(ctx)
	if !ok {
		return nil, errors.New("CreateUpload without a principal")
	}
	up := s.newUpload(p.AllianceID, s.now())
	defer up.close()

	// Before the body is read: a full queue gets 429 at once.
	if err := s.observations.CheckRoom(ctx, p.AllianceID, s.queue.Caps); err != nil {
		return s.uploadFailed(err)
	}

	for {
		part, err := req.Body.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return brokenUpload(err), nil
		}
		if part.FormName() != "files" {
			continue // NextPart skips the rest of it
		}
		if len(up.results) == maxFilesPerUpload {
			return uploadBadRequest(fmt.Sprintf("An upload may hold at most %d files.", maxFilesPerUpload)), nil
		}
		err = up.add(ctx, part.FileName(), part)
		if errors.Is(err, errBrokenUpload) {
			return brokenUpload(err), nil
		}
		if err != nil {
			return nil, err
		}
	}

	if len(up.results) == 0 {
		return uploadBadRequest("The request has no files; send them as multipart/form-data parts named files."), nil
	}
	return up.commit(ctx)
}

// upload is an upload being received: its files so far. Call close when done
// with it.
type upload struct {
	s          *Server
	allianceID string
	uploadedAt time.Time
	// chunkedUpload is the ID of the chunked upload its file was sent in, or "".
	chunkedUpload string

	results     []api.UploadedFile
	accepted    []observations.New
	resultIndex []int // of each accepted file
	committed   bool
}

func (s *Server) newUpload(allianceID string, uploadedAt time.Time) *upload {
	return &upload{
		s: s, allianceID: allianceID,
		uploadedAt: uploadedAt.UTC().Truncate(time.Microsecond), // as Postgres stores it
	}
}

// close removes the files already in place again, unless they were
// committed: the folder may keep extra files but never an observation without
// its file. Until then they are safe from the media cleanup.
func (u *upload) close() {
	for _, n := range u.accepted {
		if u.committed {
			u.s.media.Release(n.MediaPath)
		} else {
			_ = u.s.media.Delete(n.MediaPath)
		}
	}
}

// add stores one file of the upload, read from body, if it is accepted.
// errBrokenUpload means that body couldn't be read to its end.
func (u *upload) add(ctx context.Context, name string, body io.Reader) error {
	result, obs, err := u.s.storeFile(ctx, name, body, u.allianceID, u.uploadedAt)
	if err != nil {
		return err
	}
	if obs != nil {
		u.accepted = append(u.accepted, *obs)
		u.resultIndex = append(u.resultIndex, len(u.results))
	}
	u.results = append(u.results, result)
	return nil
}

// commit queues the accepted files, all or none, and returns the answer to
// the upload.
func (u *upload) commit(ctx context.Context) (api.CreateUploadResponseObject, error) {
	s, results := u.s, u.results
	if !slices.ContainsFunc(results, func(r api.UploadedFile) bool { return r.Error == nil }) {
		s.metrics.countFiles(ctx, results)
		return allRejected(results), nil
	}
	if len(u.accepted) == 0 { // only duplicates
		s.metrics.countFiles(ctx, results)
		return api.CreateUpload202JSONResponse{Observations: results}, nil
	}
	editToken, editTokenHash := access.NewEditToken()
	queued, err := s.observations.Queue(ctx, u.allianceID, u.uploadedAt, u.accepted, s.queue.Caps, editTokenHash, u.chunkedUpload)
	if err != nil {
		return s.uploadFailed(err) // close removes the files
	}
	u.committed = true
	out := api.CreateUpload202JSONResponse{Observations: results}
	for i, q := range queued {
		if q.Editable {
			out.EditToken = &editToken
		}
		setObservation(&results[u.resultIndex[i]], q)
		if q.Duplicate {
			// A copy earlier in this request, or uploaded at the same time:
			// stored only for the commit. A failure leaves an orphan for the
			// cleanup.
			_ = s.media.Delete(u.accepted[i].MediaPath)
		} else {
			s.metrics.measureFile(ctx, u.accepted[i])
		}
	}
	s.metrics.countFiles(ctx, results)
	return out, nil
}

// uploadFailed is the answer to an upload that failed with err: 429 when a
// queue is full. Other errors are returned as they are.
func (s *Server) uploadFailed(err error) (api.CreateUploadResponseObject, error) {
	full, ok := s.queueFull(err)
	if !ok {
		return nil, err
	}
	return api.CreateUpload429ApplicationProblemPlusJSONResponse{QueueFullApplicationProblemPlusJSONResponse: full}, nil
}

// queueFull turns a *observations.QueueFullError into its 429 answer. It
// returns false for any other error.
//
// Neither the detail nor Retry-After tell anything about other alliances:
// the detail names the alliance's own cap, or says only that the server is
// busy. Retry-After allows 2 s for each job ahead (the alliance's own for its
// cap, every job on the server for the server's), shared by the workers,
// between 30 s and 10 min.
func (s *Server) queueFull(err error) (api.QueueFullApplicationProblemPlusJSONResponse, bool) {
	full, ok := errors.AsType[*observations.QueueFullError](err)
	if !ok {
		return api.QueueFullApplicationProblemPlusJSONResponse{}, false
	}
	detail := fmt.Sprintf("Your alliance can have at most %d files waiting for or in processing. "+
		"Try again once some of them are processed.", full.Cap)
	if full.Server {
		detail = "Server busy: too many files are waiting for processing. Try again later."
	}
	workers := max(s.queue.WorkerCount, 1)
	retry := min(max((full.JobsAhead*secondsPerJob+workers-1)/workers, minRetryAfter), maxRetryAfter)
	return noRoom(detail, retry), true
}

// noRoom is the 429 answer that allows another try after retryAfter seconds.
func noRoom(detail string, retryAfter int) api.QueueFullApplicationProblemPlusJSONResponse {
	return api.QueueFullApplicationProblemPlusJSONResponse{
		Body:    newProblem(http.StatusTooManyRequests, problemQueueFull, detail),
		Headers: api.QueueFullResponseHeaders{RetryAfter: &retryAfter},
	}
}

// setObservation fills in the observation an uploaded file ended up with.
func setObservation(r *api.UploadedFile, q observations.Queued) {
	id, kind, status := q.ID, api.UploadedFileKind(q.Kind), api.ObservationStatus(q.Status)
	duplicate, editable := q.Duplicate, q.Editable
	r.Id, r.Kind, r.Status, r.Duplicate, r.Editable = &id, &kind, &status, &duplicate, &editable
}

// storeFile streams one uploaded file from body into the media folder. It returns the
// file's entry of the response and, when the file is accepted as new, its
// observation; the file is then in place. A file the alliance already has
// isn't put in place; its entry is the existing observation. errBrokenUpload
// means that body ended early.
func (s *Server) storeFile(ctx context.Context, name string, body io.Reader, allianceID string, uploadedAt time.Time) (api.UploadedFile, *observations.New, error) {
	result := api.UploadedFile{File: name}

	src := &readRecorder{r: body}
	head := make([]byte, mediainfo.SniffLen)
	n, err := io.ReadFull(src, head)
	if err != nil && !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF) {
		return result, nil, fmt.Errorf("%w: %w", errBrokenUpload, err)
	}
	head = head[:n]
	typ, ok := mediainfo.Sniff(head)
	if !ok {
		return rejected(result, api.UploadedFileErrorTypeUnsupportedMediaType,
			"Only PNG, JPEG and WebP images and MP4 and MOV videos are accepted."), nil, nil
	}

	tmp, err := s.media.CreateTemp()
	if err != nil {
		return result, nil, err
	}
	hash := sha256.New()
	w := io.MultiWriter(tmp, hash)
	if _, err := w.Write(head); err != nil {
		tmp.Remove()
		return result, nil, err
	}
	// One byte more than allowed tells a file that is too large.
	maxBytes := s.limits.MaxFileBytes
	copied, err := io.CopyN(w, src, maxBytes-int64(n)+1)
	if err != nil && !errors.Is(err, io.EOF) {
		tmp.Remove()
		if src.err != nil {
			return result, nil, fmt.Errorf("%w: %w", errBrokenUpload, src.err)
		}
		return result, nil, err // writing the temporary file failed
	}
	size := int64(n) + copied
	if size > maxBytes {
		tmp.Remove()
		return rejected(result, api.UploadedFileErrorTypeFileTooLarge,
			fileTooLarge(maxBytes)), nil, nil
	}

	info, err := mediainfo.Read(tmp, size, typ)
	if err != nil {
		tmp.Remove()
		if errors.Is(err, mediainfo.ErrNoVideo) {
			return rejected(result, api.UploadedFileErrorTypeUnsupportedMediaType,
				"The file has no video track."), nil, nil
		}
		if errors.Is(err, mediainfo.ErrUnreadable) {
			return rejected(result, api.UploadedFileErrorTypeUnreadable,
				"The file's headers can't be read; it may be damaged or cut off."), nil, nil
		}
		return result, nil, err
	}
	if maxDim := s.limits.MaxDimension; info.LongerSide() > maxDim {
		tmp.Remove()
		return rejected(result, api.UploadedFileErrorTypeFileTooLarge,
			fmt.Sprintf("The %s is %d×%d pixels; width and height may be at most %d.",
				typ.Kind, info.Width, info.Height, maxDim)), nil, nil
	}
	if maxLen := s.limits.MaxVideo; typ.Kind == "video" && info.Duration > maxLen {
		tmp.Remove()
		return rejected(result, api.UploadedFileErrorTypeVideoTooLong,
			fmt.Sprintf("The video is %.1f s long; it may be at most %d s.",
				info.Duration.Seconds(), int(maxLen/time.Second))), nil, nil
	}

	sum := hash.Sum(nil)
	existing, found, err := s.observations.FindFile(ctx, allianceID, sum)
	if err != nil || found {
		tmp.Remove()
		if found {
			setObservation(&result, existing)
		}
		return result, nil, err
	}

	id := ulid.Make().String()
	path, err := media.Path(allianceID, id, typ.Ext)
	if err != nil {
		tmp.Remove()
		return result, nil, err
	}
	if err := s.media.Put(tmp, path); err != nil {
		return result, nil, err
	}

	return result, &observations.New{
		ID:          id,
		Kind:        typ.Kind,
		ContentType: typ.ContentType,
		FileName:    result.File,
		FileHash:    sum,
		MediaPath:   path,
		MediaSize:   size,
		CapturedAt:  captureTime(info, uploadedAt),
	}, nil
}

// earliestCapture is the earliest plausible capture time; earlier times
// from metadata are taken as unset.
var earliestCapture = time.Date(2000, 1, 1, 0, 0, 0, 0, time.UTC)

// captureTime is when a file was captured: from its metadata, else the
// upload time. Dates in file names aren't used: they are local times of an
// unknown zone. A time after the upload can't be right (a local time taken
// as UTC, a wrong clock); the upload time is used instead.
func captureTime(info mediainfo.Info, uploadedAt time.Time) time.Time {
	t := info.CapturedAt
	if t.Before(earliestCapture) || t.After(uploadedAt) {
		return uploadedAt
	}
	return t.UTC().Truncate(time.Microsecond)
}

// readRecorder remembers the error of reading the source, usually the
// request, to tell it from an error writing the temporary file.
type readRecorder struct {
	r   io.Reader
	err error
}

func (r *readRecorder) Read(p []byte) (int, error) {
	n, err := r.r.Read(p)
	if err != nil && !errors.Is(err, io.EOF) {
		r.err = err
	}
	return n, err
}

func fileTooLarge(maxBytes int64) string {
	return fmt.Sprintf("A file may be at most %d bytes.", maxBytes)
}

func rejected(result api.UploadedFile, typ api.UploadedFileErrorType, detail string) api.UploadedFile {
	result.Error = &struct {
		Detail *string                   `json:"detail,omitempty"`
		Type   api.UploadedFileErrorType `json:"type"`
	}{Detail: &detail, Type: typ}
	return result
}

// allRejected is the answer when no file was accepted: 415 when no file has
// a supported type, 413 when every file is too large, else 400. The problem
// lists each file's reason.
func allRejected(results []api.UploadedFile) api.CreateUploadResponseObject {
	var errs []fieldError
	reasons := map[api.UploadedFileErrorType]int{}
	for i, r := range results {
		reasons[r.Error.Type]++
		errs = append(errs, fieldError{
			Pointer: fmt.Sprintf("/files/%d", i),
			Detail:  fmt.Sprintf("%s: %s", r.Error.Type, *r.Error.Detail),
		})
	}
	switch len(results) {
	case reasons[api.UploadedFileErrorTypeUnsupportedMediaType]:
		return api.CreateUpload415ApplicationProblemPlusJSONResponse{
			UnsupportedMediaTypeApplicationProblemPlusJSONResponse: api.UnsupportedMediaTypeApplicationProblemPlusJSONResponse(
				newProblem(http.StatusUnsupportedMediaType, problemUnsupportedMedia, "No file has a supported type.", errs...)),
		}
	case reasons[api.UploadedFileErrorTypeFileTooLarge]:
		return api.CreateUpload413ApplicationProblemPlusJSONResponse{
			PayloadTooLargeApplicationProblemPlusJSONResponse: api.PayloadTooLargeApplicationProblemPlusJSONResponse(
				newProblem(http.StatusRequestEntityTooLarge, problemTooLarge, "Every file is too large.", errs...)),
		}
	}
	return api.CreateUpload400ApplicationProblemPlusJSONResponse{
		BadRequestApplicationProblemPlusJSONResponse: api.BadRequestApplicationProblemPlusJSONResponse(
			newProblem(http.StatusBadRequest, problemBadRequest, "No file was accepted.", errs...)),
	}
}

func uploadBadRequest(detail string) api.CreateUploadResponseObject {
	return api.CreateUpload400ApplicationProblemPlusJSONResponse{
		BadRequestApplicationProblemPlusJSONResponse: api.BadRequestApplicationProblemPlusJSONResponse(
			newProblem(http.StatusBadRequest, problemBadRequest, detail)),
	}
}
