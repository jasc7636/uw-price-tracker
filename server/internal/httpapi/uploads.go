package httpapi

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"time"

	"github.com/oklog/ulid/v2"

	"uncharted-waters/server/internal/api"
	"uncharted-waters/server/internal/media"
	"uncharted-waters/server/internal/observations"
)

// mediaType is a supported file type, recognised by its magic bytes.
type mediaType struct {
	kind        string // image or video
	contentType string
	ext         string
}

// sniffLen is how many leading bytes sniff needs.
const sniffLen = 12

// sniff returns the type of a file starting with head, or false.
func sniff(head []byte) (mediaType, bool) {
	switch {
	case bytes.HasPrefix(head, []byte("\x89PNG\r\n\x1a\n")):
		return mediaType{"image", "image/png", "png"}, true
	case bytes.HasPrefix(head, []byte("\xff\xd8\xff")):
		return mediaType{"image", "image/jpeg", "jpg"}, true
	case len(head) >= 12 && bytes.Equal(head[:4], []byte("RIFF")) && bytes.Equal(head[8:12], []byte("WEBP")):
		return mediaType{"image", "image/webp", "webp"}, true
	}
	return mediaType{}, false
}

// errBrokenUpload means the request body couldn't be read to its end.
var errBrokenUpload = errors.New("the upload was interrupted or isn't valid multipart/form-data")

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

	var results []api.UploadedFile
	var accepted []observations.New
	// On any failure the files already in place are removed again; the
	// folder may keep extra files but never an observation without its file.
	committed := false
	defer func() {
		if !committed {
			for _, n := range accepted {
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
			return uploadBadRequest(errBrokenUpload.Error()), nil
		}
		if part.FormName() != "files" {
			continue // NextPart skips the rest of it
		}
		result, obs, err := s.storeFile(part, p.AllianceID)
		if errors.Is(err, errBrokenUpload) {
			return uploadBadRequest(err.Error()), nil
		}
		if err != nil {
			return nil, err
		}
		if obs != nil {
			obs.CapturedAt = uploadedAt
			accepted = append(accepted, *obs)
		}
		results = append(results, result)
	}

	if len(results) == 0 {
		return uploadBadRequest("The request has no files; send them as multipart/form-data parts named files."), nil
	}
	if len(accepted) == 0 {
		return allRejected(results), nil
	}
	if err := s.observations.Queue(ctx, p.AllianceID, uploadedAt, accepted); err != nil {
		return nil, err
	}
	committed = true
	return api.CreateUpload202JSONResponse{Observations: results}, nil
}

// storeFile streams one uploaded file into the media folder. It returns the
// file's entry of the response and, when the file is accepted, its
// observation; the file is then in place. errBrokenUpload means the body
// ended early.
func (s *Server) storeFile(part *multipart.Part, allianceID string) (api.UploadedFile, *observations.New, error) {
	result := api.UploadedFile{File: part.FileName()}

	src := &readRecorder{r: part}
	head := make([]byte, sniffLen)
	n, err := io.ReadFull(src, head)
	if err != nil && !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF) {
		return result, nil, errBrokenUpload
	}
	head = head[:n]
	typ, ok := sniff(head)
	if !ok {
		return rejected(result, api.UploadedFileErrorTypeUnsupportedMediaType, "Only PNG, JPEG and WebP images are accepted."), nil, nil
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
	copied, err := io.CopyN(w, src, s.maxFileBytes-int64(n)+1)
	if err != nil && !errors.Is(err, io.EOF) {
		tmp.Remove()
		if src.err != nil {
			return result, nil, errBrokenUpload
		}
		return result, nil, err // writing the temporary file failed
	}
	size := int64(n) + copied
	if size > s.maxFileBytes {
		tmp.Remove()
		return rejected(result, api.UploadedFileErrorTypeFileTooLarge,
			fmt.Sprintf("A file may be at most %d bytes.", s.maxFileBytes)), nil, nil
	}

	id := ulid.Make().String()
	path, err := media.Path(allianceID, id, typ.ext)
	if err != nil {
		tmp.Remove()
		return result, nil, err
	}
	if err := s.media.Put(tmp, path); err != nil {
		return result, nil, err
	}

	queued := api.Queued
	kind := api.UploadedFileKind(typ.kind)
	duplicate, editable := false, false // edit tokens come with a later ticket
	result.Id, result.Kind, result.Status = &id, &kind, &queued
	result.Duplicate, result.Editable = &duplicate, &editable
	return result, &observations.New{
		ID:          id,
		Kind:        typ.kind,
		ContentType: typ.contentType,
		FileName:    result.File,
		FileHash:    hash.Sum(nil),
		MediaPath:   path,
		MediaSize:   size,
	}, nil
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
