package httpapi

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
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

// errBrokenUpload means the request body couldn't be read to its end.
var errBrokenUpload = errors.New("the upload was interrupted or isn't valid multipart/form-data")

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
	return uploadBadRequest(errBrokenUpload.Error())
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
	uploadedAt := s.now().UTC().Truncate(time.Microsecond) // as Postgres stores it

	// Before the body is read: a full queue gets 429 at once.
	if resp, err := s.queueFullResponse(s.observations.CheckRoom(ctx, p.AllianceID, s.queue.Caps)); resp != nil || err != nil {
		return resp, err
	}

	var results []api.UploadedFile
	var accepted []observations.New
	var resultIndex []int // of each accepted file
	// On any failure the files already in place are removed again; the
	// folder may keep extra files but never an observation without its file.
	// Until then they are safe from the media cleanup.
	committed := false
	defer func() {
		for _, n := range accepted {
			if committed {
				s.media.Release(n.MediaPath)
			} else {
				_ = s.media.Delete(n.MediaPath)
			}
		}
	}()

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
		if len(results) == maxFilesPerUpload {
			return uploadBadRequest(fmt.Sprintf("An upload may hold at most %d files.", maxFilesPerUpload)), nil
		}
		result, obs, err := s.storeFile(ctx, part, p.AllianceID, uploadedAt)
		if errors.Is(err, errBrokenUpload) {
			return brokenUpload(err), nil
		}
		if err != nil {
			return nil, err
		}
		if obs != nil {
			accepted = append(accepted, *obs)
			resultIndex = append(resultIndex, len(results))
		}
		results = append(results, result)
	}

	if len(results) == 0 {
		return uploadBadRequest("The request has no files; send them as multipart/form-data parts named files."), nil
	}
	if !slices.ContainsFunc(results, func(r api.UploadedFile) bool { return r.Error == nil }) {
		s.metrics.countFiles(ctx, results)
		return allRejected(results), nil
	}
	if len(accepted) == 0 { // only duplicates
		s.metrics.countFiles(ctx, results)
		return api.CreateUpload202JSONResponse{Observations: results}, nil
	}
	editToken, editTokenHash := access.NewEditToken()
	queued, err := s.observations.Queue(ctx, p.AllianceID, uploadedAt, accepted, s.queue.Caps, editTokenHash)
	if err != nil {
		return s.queueFullResponse(err) // the deferred cleanup removes the files
	}
	committed = true
	out := api.CreateUpload202JSONResponse{Observations: results}
	for i, q := range queued {
		if q.Editable {
			out.EditToken = &editToken
		}
		setObservation(&results[resultIndex[i]], q)
		if q.Duplicate {
			// A copy earlier in this request, or uploaded at the same time:
			// stored only for the commit. A failure leaves an orphan for the
			// cleanup.
			_ = s.media.Delete(accepted[i].MediaPath)
		} else {
			s.metrics.measureFile(ctx, accepted[i])
		}
	}
	s.metrics.countFiles(ctx, results)
	return out, nil
}

// queueFullResponse turns a *observations.QueueFullError into its 429
// answer. Other errors are returned as they are; nil gives nil, nil.
//
// Neither the detail nor Retry-After tell anything about other alliances:
// the detail names the alliance's own cap, or says only that the server is
// busy. Retry-After allows 2 s for each job ahead (the alliance's own for its
// cap, every job on the server for the server's), shared by the workers,
// between 30 s and 10 min.
func (s *Server) queueFullResponse(err error) (api.CreateUploadResponseObject, error) {
	full, ok := errors.AsType[*observations.QueueFullError](err)
	if !ok {
		return nil, err
	}
	detail := fmt.Sprintf("Your alliance can have at most %d files waiting for or in processing. "+
		"Try again once some of them are processed.", full.Cap)
	if full.Server {
		detail = "Server busy: too many files are waiting for processing. Try again later."
	}
	workers := max(s.queue.WorkerCount, 1)
	retry := min(max((full.JobsAhead*secondsPerJob+workers-1)/workers, minRetryAfter), maxRetryAfter)
	return api.CreateUpload429ApplicationProblemPlusJSONResponse{
		QueueFullApplicationProblemPlusJSONResponse: api.QueueFullApplicationProblemPlusJSONResponse{
			Body:    newProblem(http.StatusTooManyRequests, problemQueueFull, detail),
			Headers: api.QueueFullResponseHeaders{RetryAfter: &retry},
		},
	}, nil
}

// setObservation fills in the observation an uploaded file ended up with.
func setObservation(r *api.UploadedFile, q observations.Queued) {
	id, kind, status := q.ID, api.UploadedFileKind(q.Kind), api.ObservationStatus(q.Status)
	duplicate, editable := q.Duplicate, q.Editable
	r.Id, r.Kind, r.Status, r.Duplicate, r.Editable = &id, &kind, &status, &duplicate, &editable
}

// storeFile streams one uploaded file into the media folder. It returns the
// file's entry of the response and, when the file is accepted as new, its
// observation; the file is then in place. A file the alliance already has
// isn't put in place; its entry is the existing observation. errBrokenUpload
// means the body ended early.
func (s *Server) storeFile(ctx context.Context, part *multipart.Part, allianceID string, uploadedAt time.Time) (api.UploadedFile, *observations.New, error) {
	result := api.UploadedFile{File: part.FileName()}

	src := &readRecorder{r: part}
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
			fmt.Sprintf("A file may be at most %d bytes.", maxBytes)), nil, nil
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

// readRecorder remembers the error of reading the request, to tell it from
// an error writing the temporary file.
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
