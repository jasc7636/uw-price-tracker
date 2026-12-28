package observations

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
)

// ChunkedUpload is a file that is being sent in chunks. Its chunks are
// numbered from 1.
type ChunkedUpload struct {
	ID        string
	FileName  string
	Size      int64 // of the whole file
	ChunkSize int64 // of each chunk; the last one has the rest
	StartedAt time.Time
	// Received are the numbers of the chunks that arrived whole.
	Received []int
}

// Chunks is how many chunks the file has.
func (u ChunkedUpload) Chunks() int {
	return int((u.Size + u.ChunkSize - 1) / u.ChunkSize)
}

// SizeOf is the size the chunk must have, or false when the file has no chunk
// with this number.
func (u ChunkedUpload) SizeOf(number int) (int64, bool) {
	if number < 1 || number > u.Chunks() {
		return 0, false
	}
	return min(u.ChunkSize, u.Size-int64(number-1)*u.ChunkSize), true
}

// Missing are the numbers of the chunks that haven't arrived, in order.
func (u ChunkedUpload) Missing() []int {
	var missing []int
	for number := range u.Chunks() {
		if !slices.Contains(u.Received, number+1) {
			missing = append(missing, number+1)
		}
	}
	return missing
}

// StartChunked stores a new unfinished upload of the alliance.
func (s *Store) StartChunked(ctx context.Context, allianceID string, u ChunkedUpload) error {
	if _, err := s.pool.Exec(ctx, `
		INSERT INTO chunked_uploads (id, alliance_id, file_name, size, chunk_size, started_at)
		VALUES ($1, $2, $3, $4, $5, $6)`,
		u.ID, allianceID, u.FileName, u.Size, u.ChunkSize, u.StartedAt,
	); err != nil {
		return fmt.Errorf("storing a chunked upload: %w", err)
	}
	return nil
}

// Chunked returns the alliance's unfinished upload id, or ErrNotFound.
func (s *Store) Chunked(ctx context.Context, allianceID, id string) (ChunkedUpload, error) {
	u := ChunkedUpload{ID: id}
	err := s.pool.QueryRow(ctx, `
		SELECT file_name, size, chunk_size, started_at, received
		FROM chunked_uploads WHERE id = $1 AND alliance_id = $2`, id, allianceID,
	).Scan(&u.FileName, &u.Size, &u.ChunkSize, &u.StartedAt, &u.Received)
	if errors.Is(err, pgx.ErrNoRows) {
		return ChunkedUpload{}, ErrNotFound
	}
	if err != nil {
		return ChunkedUpload{}, fmt.Errorf("loading a chunked upload: %w", err)
	}
	return u, nil
}

// ChunkReceived records that a chunk of the alliance's unfinished upload id
// arrived whole and is in place. It may have arrived before. ErrNotFound
// means that the upload has ended.
func (s *Store) ChunkReceived(ctx context.Context, allianceID, id string, number int) error {
	tag, err := s.pool.Exec(ctx, `
		UPDATE chunked_uploads SET received = array_append(array_remove(received, $3), $3)
		WHERE id = $1 AND alliance_id = $2`, id, allianceID, number)
	if err != nil {
		return fmt.Errorf("recording a chunk: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// Unfinished returns which of the chunked upload ids are unfinished, of any
// alliance.
func (s *Store) Unfinished(ctx context.Context, ids []string) (map[string]bool, error) {
	return s.existing(ctx, "SELECT id FROM chunked_uploads WHERE id = ANY($1)", ids)
}

// EndChunked removes the alliance's unfinished upload id. The caller deletes
// its chunks.
func (s *Store) EndChunked(ctx context.Context, allianceID, id string) error {
	if _, err := s.pool.Exec(ctx,
		"DELETE FROM chunked_uploads WHERE id = $1 AND alliance_id = $2", id, allianceID,
	); err != nil {
		return fmt.Errorf("ending a chunked upload: %w", err)
	}
	return nil
}
