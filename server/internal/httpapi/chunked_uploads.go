package httpapi

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/oklog/ulid/v2"

	"uncharted-waters/server/internal/access"
	"uncharted-waters/server/internal/api"
	"uncharted-waters/server/internal/media"
	"uncharted-waters/server/internal/observations"
)

// maxFileName is the contract's limit for the name of a file sent in chunks.
const maxFileName = 255

// unfinishedRetryAfter is the Retry-After when there are too many unfinished
// uploads, in seconds. When one of them ends can't be foreseen, and it must
// not tell anything about those of other alliances.
const unfinishedRetryAfter = 60

// StartChunkedUpload starts the upload of one file in chunks.
func (s *Server) StartChunkedUpload(ctx context.Context, req api.StartChunkedUploadRequestObject) (api.StartChunkedUploadResponseObject, error) {
	p, ok := principalFrom(ctx)
	if !ok {
		return nil, errors.New("StartChunkedUpload without a principal")
	}
	badRequest := func(detail string) (api.StartChunkedUploadResponseObject, error) {
		return api.StartChunkedUpload400ApplicationProblemPlusJSONResponse{
			BadRequestApplicationProblemPlusJSONResponse: api.BadRequestApplicationProblemPlusJSONResponse(
				newProblem(http.StatusBadRequest, problemBadRequest, detail)),
		}, nil
	}
	if req.Body == nil {
		return badRequest("The request needs a JSON body.")
	}
	name, size := req.Body.File, req.Body.Size
	// Postgres can't store a NUL character.
	if name == "" || utf8.RuneCountInString(name) > maxFileName || strings.ContainsRune(name, 0) {
		return badRequest(fmt.Sprintf("file must be the file's name, with 1 to %d characters.", maxFileName))
	}
	if size < 1 {
		return badRequest("size must be the file's size in bytes, at least 1.")
	}
	// Before the queue: waiting for room wouldn't help.
	if maxBytes := s.limits.MaxFileBytes; size > maxBytes {
		detail := fileTooLarge(maxBytes)
		s.metrics.countFiles(ctx, []api.UploadedFile{
			rejected(api.UploadedFile{File: name}, api.UploadedFileErrorTypeFileTooLarge, detail),
		})
		return api.StartChunkedUpload413ApplicationProblemPlusJSONResponse{
			PayloadTooLargeApplicationProblemPlusJSONResponse: api.PayloadTooLargeApplicationProblemPlusJSONResponse(
				newProblem(http.StatusRequestEntityTooLarge, problemTooLarge, detail)),
		}, nil
	}
	if err := s.observations.CheckRoom(ctx, p.AllianceID, s.queue.Caps); err != nil {
		full, ok := s.queueFull(err)
		if !ok {
			return nil, err
		}
		return api.StartChunkedUpload429ApplicationProblemPlusJSONResponse{QueueFullApplicationProblemPlusJSONResponse: full}, nil
	}

	u := observations.ChunkedUpload{
		ID:        ulid.Make().String(),
		FileName:  filepath.Base(name), // as for a file sent whole
		Size:      size,
		ChunkSize: s.limits.ChunkBytes,
		StartedAt: s.now().UTC().Truncate(time.Microsecond), // as Postgres stores it
	}
	err := s.observations.StartChunked(ctx, p.AllianceID, u)
	if tooMany, ok := errors.AsType[*observations.TooManyUnfinishedError](err); ok {
		return api.StartChunkedUpload429ApplicationProblemPlusJSONResponse{
			QueueFullApplicationProblemPlusJSONResponse: noRoom(tooManyUnfinished(tooMany), unfinishedRetryAfter),
		}, nil
	}
	if err != nil {
		return nil, err
	}
	return api.StartChunkedUpload201JSONResponse{Id: u.ID, ChunkSize: u.ChunkSize, Chunks: u.Chunks()}, nil
}

// SendChunk stores one chunk of an unfinished upload. It streams to a
// temporary file and is renamed into place once it is whole, so one that
// breaks off doesn't replace one that arrived before.
func (s *Server) SendChunk(ctx context.Context, req api.SendChunkRequestObject) (api.SendChunkResponseObject, error) {
	p, ok := principalFrom(ctx)
	if !ok {
		return nil, errors.New("SendChunk without a principal")
	}
	httpReq, ok := requestFrom(ctx)
	if !ok {
		return nil, errors.New("SendChunk without its HTTP request")
	}
	badRequest := func(detail string) (api.SendChunkResponseObject, error) {
		return api.SendChunk400ApplicationProblemPlusJSONResponse{
			BadRequestApplicationProblemPlusJSONResponse: api.BadRequestApplicationProblemPlusJSONResponse(
				newProblem(http.StatusBadRequest, problemBadRequest, detail)),
		}, nil
	}

	notFound := api.SendChunk404ApplicationProblemPlusJSONResponse{
		NotFoundApplicationProblemPlusJSONResponse: chunkedUploadNotFound(),
	}

	u, err := s.observations.Chunked(ctx, p.AllianceID, req.Uid, s.now())
	if errors.Is(err, observations.ErrNotFound) {
		return notFound, nil
	}
	if err != nil {
		return nil, err
	}
	size, ok := u.SizeOf(req.Number)
	if !ok {
		return badRequest(fmt.Sprintf("The upload has the chunks 1 to %d.", u.Chunks()))
	}
	wrongSize := fmt.Sprintf("Chunk %d must have exactly %d bytes.", req.Number, size)
	if declared := httpReq.ContentLength; declared >= 0 && declared != size {
		return badRequest(wrongSize)
	}
	path, err := media.ChunkPath(p.AllianceID, u.ID, req.Number)
	if err != nil {
		return nil, err
	}

	tmp, err := s.media.CreateTemp()
	if err != nil {
		return nil, err
	}
	src := &readRecorder{r: req.Body}
	// One byte more than allowed tells a chunk that is too large.
	received, err := io.Copy(tmp, io.LimitReader(src, size+1))
	switch {
	case src.err != nil:
		tmp.Remove()
		return badRequest("The chunk was interrupted.")
	case err != nil: // writing the temporary file failed
		tmp.Remove()
		return nil, err
	case received != size:
		tmp.Remove()
		return badRequest(wrongSize)
	}
	if err := s.media.Put(tmp, path); err != nil {
		return nil, err
	}
	s.media.Release(path) // from here on the unfinished upload protects it
	err = s.observations.ChunkReceived(ctx, p.AllianceID, u.ID, req.Number, s.now())
	if errors.Is(err, observations.ErrNotFound) { // it has ended or expired meanwhile
		// Unless it is being completed: then its chunks are still read. What is
		// left is up to the cleanup.
		select {
		case s.completing <- struct{}{}:
			s.deleteChunks(ctx, p.AllianceID, u.ID)
			<-s.completing
		default:
		}
		return notFound, nil
	}
	if err != nil {
		return nil, err
	}
	return api.SendChunk204Response{}, nil
}

// CompleteChunkedUpload puts the chunks together and takes the file like one
// that was sent whole. The upload has ended then when the file is refused or a
// duplicate. When it is accepted, completing can be repeated until the upload
// expires, in case the answer got lost. When the queue is full the upload goes
// on: only this last step has to be repeated.
func (s *Server) CompleteChunkedUpload(ctx context.Context, req api.CompleteChunkedUploadRequestObject) (api.CompleteChunkedUploadResponseObject, error) {
	p, ok := principalFrom(ctx)
	if !ok {
		return nil, errors.New("CompleteChunkedUpload without a principal")
	}
	done, err := s.waitToComplete(ctx)
	if err != nil {
		return nil, err
	}
	defer done()
	// The upload may expire while its chunks are put together.
	defer s.media.KeepChunks(p.AllianceID, req.Uid)()

	u, err := s.observations.Chunked(ctx, p.AllianceID, req.Uid, s.now())
	if errors.Is(err, observations.ErrNotFound) {
		return s.completeAgain(ctx, p.AllianceID, req.Uid)
	}
	if err != nil {
		return nil, err
	}
	if missing := u.Missing(); len(missing) > 0 {
		return api.CompleteChunkedUpload409ApplicationProblemPlusJSONResponse(chunksMissing(missing)), nil
	}

	answer, err := s.takeChunks(ctx, p.AllianceID, u)
	if err != nil {
		return nil, err
	}
	if _, full := answer.(api.CreateUpload429ApplicationProblemPlusJSONResponse); !full {
		s.endChunkedUpload(ctx, p.AllianceID, u.ID)
	}
	return completed{answer}, nil
}

// completeAgain answers the repeated completion of an upload whose file was
// accepted: with the same observation, and a new edit token in place of the
// first one, which is stored only as a hash. The file was counted the first
// time.
func (s *Server) completeAgain(ctx context.Context, allianceID, id string) (api.CompleteChunkedUploadResponseObject, error) {
	editToken, editTokenHash := access.NewEditToken()
	fileName, observation, err := s.observations.CompletedAgain(ctx, allianceID, id, s.now(), editTokenHash)
	if errors.Is(err, observations.ErrNotFound) {
		return api.CompleteChunkedUpload404ApplicationProblemPlusJSONResponse{
			NotFoundApplicationProblemPlusJSONResponse: chunkedUploadNotFound(),
		}, nil
	}
	if err != nil {
		return nil, err
	}
	file := api.UploadedFile{File: fileName}
	setObservation(&file, observation)
	return completed{api.CreateUpload202JSONResponse{EditToken: &editToken, Observations: []api.UploadedFile{file}}}, nil
}

// DiscardChunkedUpload gives up an upload. When its file was already accepted,
// which a client that lost the answer doesn't know, its observation is deleted.
// It waits for an upload that is being completed, so that its chunks aren't
// deleted meanwhile, and nothing is left of what was discarded.
func (s *Server) DiscardChunkedUpload(ctx context.Context, req api.DiscardChunkedUploadRequestObject) (api.DiscardChunkedUploadResponseObject, error) {
	p, ok := principalFrom(ctx)
	if !ok {
		return nil, errors.New("DiscardChunkedUpload without a principal")
	}
	done, err := s.waitToComplete(ctx)
	if err != nil {
		return nil, err
	}
	defer done()

	u, err := s.observations.Chunked(ctx, p.AllianceID, req.Uid, s.now())
	if errors.Is(err, observations.ErrNotFound) {
		return s.discardAccepted(ctx, p.AllianceID, req.Uid)
	}
	if err != nil {
		return nil, err
	}
	if err := s.observations.EndChunked(ctx, p.AllianceID, u.ID); err != nil {
		return nil, err
	}
	s.deleteChunks(ctx, p.AllianceID, u.ID)
	return api.DiscardChunkedUpload204Response{}, nil
}

// discardAccepted deletes the observation that an upload became. The upload
// itself goes with it. Its client never learned of the observation, so it
// can't know a version.
func (s *Server) discardAccepted(ctx context.Context, allianceID, id string) (api.DiscardChunkedUploadResponseObject, error) {
	observationID, err := s.observations.AcceptedAs(ctx, allianceID, id, s.now())
	if err == nil {
		err = s.deleteObservation(ctx, allianceID, observationID, nil, 0)
	}
	if errors.Is(err, observations.ErrNotFound) {
		return api.DiscardChunkedUpload404ApplicationProblemPlusJSONResponse{
			NotFoundApplicationProblemPlusJSONResponse: chunkedUploadNotFound(),
		}, nil
	}
	if err != nil {
		return nil, err
	}
	return api.DiscardChunkedUpload204Response{}, nil
}

// waitToComplete waits until no chunked upload is being completed, and keeps
// others from it until done is called.
func (s *Server) waitToComplete(ctx context.Context) (done func(), err error) {
	select {
	case s.completing <- struct{}{}:
		return func() { <-s.completing }, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// takeChunks takes the file that the upload's chunks make up into the queue,
// and answers like CreateUpload.
func (s *Server) takeChunks(ctx context.Context, allianceID string, u observations.ChunkedUpload) (api.CreateUploadResponseObject, error) {
	// Before the chunks are put together: a full queue gets 429 at once.
	if err := s.observations.CheckRoom(ctx, allianceID, s.queue.Caps); err != nil {
		return s.uploadFailed(err)
	}
	up := s.newUpload(allianceID, u.StartedAt)
	up.chunkedUpload = u.ID
	defer up.close()
	chunks := s.media.OpenChunks(allianceID, u.ID, u.Chunks())
	defer chunks.Close()
	if err := up.add(ctx, u.FileName, chunks); err != nil {
		return nil, fmt.Errorf("putting the chunks of %s together: %w", u.ID, err)
	}
	// Also when the client is gone: it can ask for the answer again. Cancelled
	// while it commits, this could delete the file of a stored observation.
	return up.commit(context.WithoutCancel(ctx))
}

// endChunkedUpload removes the chunks of an upload that was answered for good,
// and the upload itself unless its file was accepted. The answer has to reach
// the client, so a failure is only logged. An upload whose file was refused or
// a duplicate then stays unfinished, and completing it again gives the same
// answer. The chunks of an accepted one are left to the cleanup.
func (s *Server) endChunkedUpload(ctx context.Context, allianceID, id string) {
	ctx = context.WithoutCancel(ctx) // also when the client is gone
	if err := s.observations.EndChunked(ctx, allianceID, id); err != nil {
		s.logger.WarnContext(ctx, "ending a chunked upload failed", "upload", id, "error", err)
		return
	}
	s.deleteChunks(ctx, allianceID, id)
}

// deleteChunks deletes the chunks of an upload that has ended. When that fails,
// they are left to the cleanup.
func (s *Server) deleteChunks(ctx context.Context, allianceID, id string) {
	if err := s.media.DeleteChunks(allianceID, id); err != nil {
		s.logger.WarnContext(ctx, "deleting the chunks of an upload failed", "upload", id, "error", err)
	}
}

// tooManyUnfinished is the detail of the 429 answer. Like that of a full
// queue, it names only the alliance's own limit.
func tooManyUnfinished(e *observations.TooManyUnfinishedError) string {
	if e.Server {
		return "Server busy: too many large files are being sent. Try again later."
	}
	return fmt.Sprintf("Your alliance can have at most %d unfinished uploads of large files. "+
		"Try again once one of them is finished.", e.Limit)
}

// chunkedUploadNotFound is the same answer for an unknown ID, an upload that
// has ended or expired, a completed one that takes no more chunks, and one of
// another alliance.
func chunkedUploadNotFound() api.NotFoundApplicationProblemPlusJSONResponse {
	return api.NotFoundApplicationProblemPlusJSONResponse(
		newProblem(http.StatusNotFound, problemNotFound, "The alliance has no such unfinished upload."))
}

// chunksMissing is the answer when an upload can't be completed yet.
func chunksMissing(numbers []int) api.Problem {
	names := make([]string, len(numbers))
	errs := make([]fieldError, len(numbers))
	for i, number := range numbers {
		names[i] = strconv.Itoa(number)
		errs[i] = fieldError{Pointer: "/chunks/" + names[i], Detail: "This chunk hasn't arrived."}
	}
	return newProblem(http.StatusConflict, problemConflict,
		"Chunks of the file are missing: "+strings.Join(names, ", ")+".", errs...)
}

// completed answers the completion of a chunked upload the way an ordinary
// upload is answered.
type completed struct{ api.CreateUploadResponseObject }

func (c completed) VisitCompleteChunkedUploadResponse(w http.ResponseWriter) error {
	return c.VisitCreateUploadResponse(w)
}
