package httpapi

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"time"

	"uncharted-waters/server/internal/api"
	"uncharted-waters/server/internal/media"
	"uncharted-waters/server/internal/observations"
)

// GetObservationMedia serves the observation's original file with its
// content type, with Range (206, 416) and conditional requests.
func (s *Server) GetObservationMedia(ctx context.Context, req api.GetObservationMediaRequestObject) (api.GetObservationMediaResponseObject, error) {
	p, ok := principalFrom(ctx)
	if !ok {
		return nil, errors.New("GetObservationMedia without a principal")
	}
	httpReq, ok := requestFrom(ctx)
	if !ok {
		return nil, errors.New("GetObservationMedia without its HTTP request")
	}
	notFound := api.GetObservationMedia404ApplicationProblemPlusJSONResponse{
		NotFoundApplicationProblemPlusJSONResponse: api.NotFoundApplicationProblemPlusJSONResponse(
			newProblem(http.StatusNotFound, problemNotFound, "The alliance has no such observation, or its file is not available.")),
	}

	m, err := s.observations.Media(ctx, p.AllianceID, req.Oid)
	if errors.Is(err, observations.ErrNotFound) {
		return notFound, nil
	}
	if err != nil {
		return nil, err
	}
	f, err := s.media.Open(m.Path)
	if errors.Is(err, os.ErrNotExist) {
		return notFound, nil
	}
	if err != nil {
		return nil, fmt.Errorf("opening the media of %s: %w", req.Oid, err)
	}
	return mediaResponse{
		req:         httpReq,
		file:        f,
		contentType: m.ContentType, // detected from the file's first bytes at upload
		etag:        `"` + hex.EncodeToString(m.FileHash) + `"`,
		modified:    m.UploadedAt,
	}, nil
}

// GetObservationFrame serves the picture that a worker saved of a recording's
// frame, with conditional requests.
func (s *Server) GetObservationFrame(ctx context.Context, req api.GetObservationFrameRequestObject) (api.GetObservationFrameResponseObject, error) {
	p, ok := principalFrom(ctx)
	if !ok {
		return nil, errors.New("GetObservationFrame without a principal")
	}
	httpReq, ok := requestFrom(ctx)
	if !ok {
		return nil, errors.New("GetObservationFrame without its HTTP request")
	}
	notFound := api.GetObservationFrame404ApplicationProblemPlusJSONResponse{
		NotFoundApplicationProblemPlusJSONResponse: api.NotFoundApplicationProblemPlusJSONResponse(
			newProblem(http.StatusNotFound, problemNotFound, "The alliance has no such recording, or there is no picture of this frame.")),
	}

	found, err := s.observations.HasRecording(ctx, p.AllianceID, req.Oid)
	if err != nil {
		return nil, err
	}
	if !found {
		return notFound, nil
	}
	path, err := media.PicturePath(p.AllianceID, req.Oid, req.FrameMs)
	if err != nil {
		return nil, err
	}
	f, err := s.media.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		return notFound, nil
	}
	if err != nil {
		return nil, fmt.Errorf("opening a picture of %s: %w", req.Oid, err)
	}
	picture, err := pictureResponse(httpReq, f)
	if err != nil {
		_ = f.Close()
		return nil, fmt.Errorf("reading a picture of %s: %w", req.Oid, err)
	}
	return picture, nil
}

// pictureResponse serves the picture in f. Its hash isn't stored anywhere, but
// a picture is small enough to be read for it each time. The file's time alone
// wouldn't do: a repeated job can replace the picture within the same second.
func pictureResponse(req *http.Request, f *os.File) (mediaResponse, error) {
	info, err := f.Stat()
	if err != nil {
		return mediaResponse{}, err
	}
	hash := sha256.New()
	if _, err := io.Copy(hash, f); err != nil {
		return mediaResponse{}, err
	}
	return mediaResponse{
		req:         req,
		file:        f,
		contentType: "image/jpeg",
		etag:        `"` + hex.EncodeToString(hash.Sum(nil)) + `"`,
		modified:    info.ModTime(),
	}, nil
}

// mediaResponse serves a media file or a picture with the standard library's
// content serving, which handles Range (206, multipart ranges, 416) and the
// conditional request headers. The generated responses only stream a body;
// this type satisfies the same interfaces.
type mediaResponse struct {
	req         *http.Request
	file        io.ReadSeekCloser
	contentType string
	etag        string // strong: the file's SHA-256
	modified    time.Time
}

func (m mediaResponse) VisitGetObservationMediaResponse(w http.ResponseWriter) error {
	return m.serve(w)
}

func (m mediaResponse) VisitGetObservationFrameResponse(w http.ResponseWriter) error {
	return m.serve(w)
}

func (m mediaResponse) serve(w http.ResponseWriter) error {
	defer m.file.Close()
	h := w.Header()
	h.Set("Content-Type", m.contentType)
	h.Set("ETag", m.etag)
	h.Set("X-Content-Type-Options", "nosniff")
	// Tokens may be in the URL: only the viewer's own browser keeps a copy,
	// and revalidates it, so a deleted file stops showing.
	h.Set("Cache-Control", "private, no-cache")
	http.ServeContent(&problemWriter{ResponseWriter: w}, m.req, "", m.modified, m.file)
	return nil
}

// problemWriter turns the plain-text errors of http.ServeContent (416,
// 412) into problems. Headers set before the error, such as Content-Range,
// stay.
type problemWriter struct {
	http.ResponseWriter
	failed bool
}

func (w *problemWriter) WriteHeader(status int) {
	if status < 400 {
		w.ResponseWriter.WriteHeader(status)
		return
	}
	w.failed = true
	typ, detail := problemBadRequest, ""
	switch status {
	case http.StatusInternalServerError:
		typ = problemInternal // the file can't be read
	case http.StatusRequestedRangeNotSatisfiable:
		typ, detail = problemRangeNotSatisfiable, "No requested range lies within the file."
	case http.StatusPreconditionFailed:
		typ, detail = problemPreconditionFailed, "The file doesn't match the request's preconditions."
	}
	writeProblem(w.ResponseWriter, newProblem(status, typ, detail))
}

func (w *problemWriter) Write(p []byte) (int, error) {
	if w.failed {
		return len(p), nil // the plain-text message, replaced by the problem
	}
	return w.ResponseWriter.Write(p)
}
