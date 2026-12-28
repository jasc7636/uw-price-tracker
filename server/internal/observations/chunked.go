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

// UnfinishedLimits limit the unfinished chunked uploads.
type UnfinishedLimits struct {
	PerAlliance int // how many one alliance may have
	Total       int // how many all alliances together may have
	// Expiry is how long after its last whole chunk an upload expires, or after
	// its start when there is none. It counts as gone from then on, although
	// EndExpired removes it only later.
	Expiry time.Duration
}

// activeSince is the time after which an upload must have been active not to
// have expired at now.
func (l UnfinishedLimits) activeSince(now time.Time) time.Time {
	return now.Add(-l.Expiry)
}

// TooManyUnfinishedError means that the alliance or the server already has as
// many unfinished uploads as its limit allows.
type TooManyUnfinishedError struct {
	// Server is set for the server's limit, else it is the alliance's.
	Server bool
	// Limit is the limit that is reached.
	Limit int
}

// Error names the limit that is reached.
func (e *TooManyUnfinishedError) Error() string {
	if e.Server {
		return fmt.Sprintf("the server has too many unfinished uploads (limit %d)", e.Limit)
	}
	return fmt.Sprintf("the alliance has too many unfinished uploads (limit %d)", e.Limit)
}

// startLock is the advisory lock key that serialises the starts of chunked
// uploads, so that two of them can't together exceed a limit.
const startLock int64 = 0x55570003

// StartChunked stores a new unfinished upload of the alliance. At a limit it
// stores nothing and returns a *TooManyUnfinishedError, for the alliance's
// limit first.
func (s *Store) StartChunked(ctx context.Context, allianceID string, u ChunkedUpload) error {
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", startLock); err != nil {
			return fmt.Errorf("locking the chunked uploads: %w", err)
		}
		var own, total int
		if err := tx.QueryRow(ctx, `
			SELECT count(*) FILTER (WHERE alliance_id = $1), count(*) FROM chunked_uploads
			WHERE active_at > $2 AND observation_id IS NULL`,
			allianceID, s.unfinished.activeSince(u.StartedAt),
		).Scan(&own, &total); err != nil {
			return fmt.Errorf("counting chunked uploads: %w", err)
		}
		switch limits := s.unfinished; {
		case own >= limits.PerAlliance:
			return &TooManyUnfinishedError{Limit: limits.PerAlliance}
		case total >= limits.Total:
			return &TooManyUnfinishedError{Server: true, Limit: limits.Total}
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO chunked_uploads (id, alliance_id, file_name, size, chunk_size, started_at, active_at)
			VALUES ($1, $2, $3, $4, $5, $6, $6)`,
			u.ID, allianceID, u.FileName, u.Size, u.ChunkSize, u.StartedAt,
		); err != nil {
			return fmt.Errorf("storing a chunked upload: %w", err)
		}
		return nil
	})
}

// Chunked returns the alliance's upload id if it is unfinished at now, or
// ErrNotFound.
func (s *Store) Chunked(ctx context.Context, allianceID, id string, now time.Time) (ChunkedUpload, error) {
	u := ChunkedUpload{ID: id}
	err := s.pool.QueryRow(ctx, `
		SELECT file_name, size, chunk_size, started_at, received
		FROM chunked_uploads WHERE id = $1 AND alliance_id = $2 AND active_at > $3 AND observation_id IS NULL`,
		id, allianceID, s.unfinished.activeSince(now),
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
// arrived whole at now and is in place. It may have arrived before. ErrNotFound
// means that the upload was completed, has ended or expired.
func (s *Store) ChunkReceived(ctx context.Context, allianceID, id string, number int, now time.Time) error {
	tag, err := s.pool.Exec(ctx, `
		UPDATE chunked_uploads SET received = array_append(array_remove(received, $3), $3), active_at = $4
		WHERE id = $1 AND alliance_id = $2 AND active_at > $5 AND observation_id IS NULL`,
		id, allianceID, number, now, s.unfinished.activeSince(now))
	if err != nil {
		return fmt.Errorf("recording a chunk: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// CompletedAgain returns the observation that the alliance's upload id became,
// with the status it has now. The edit token with the SHA-256 editTokenHash
// replaces the one that covered it. ErrNotFound means that the upload isn't
// completed, that it has expired at now, or that its observation was deleted.
func (s *Store) CompletedAgain(ctx context.Context, allianceID, id string, now time.Time, editTokenHash []byte) (fileName string, q Queued, err error) {
	q.Editable = true
	err = s.pool.QueryRow(ctx, `
		UPDATE edit_tokens t SET token_hash = $4
		FROM chunked_uploads u JOIN observations o ON o.id = u.observation_id
		WHERE u.id = $1 AND u.alliance_id = $2 AND u.active_at > $3 AND t.id = o.edit_token_id
		RETURNING o.file_name, o.id, o.kind, o.status`,
		id, allianceID, s.unfinished.activeSince(now), editTokenHash,
	).Scan(&fileName, &q.ID, &q.Kind, &q.Status)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", Queued{}, ErrNotFound
	}
	if err != nil {
		return "", Queued{}, fmt.Errorf("completing an upload again: %w", err)
	}
	return fileName, q, nil
}

// AcceptedAs returns the ID of the observation that the alliance's upload id
// became. ErrNotFound is as for CompletedAgain.
func (s *Store) AcceptedAs(ctx context.Context, allianceID, id string, now time.Time) (string, error) {
	var observationID string
	err := s.pool.QueryRow(ctx, `
		SELECT observation_id FROM chunked_uploads
		WHERE id = $1 AND alliance_id = $2 AND active_at > $3 AND observation_id IS NOT NULL`,
		id, allianceID, s.unfinished.activeSince(now),
	).Scan(&observationID)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", fmt.Errorf("looking up what an upload became: %w", err)
	}
	return observationID, nil
}

// Unfinished returns which of the chunked upload ids are unfinished, of any
// alliance. Expired ones are among them until EndExpired removes them.
func (s *Store) Unfinished(ctx context.Context, ids []string) (map[string]bool, error) {
	return s.existing(ctx, "SELECT id FROM chunked_uploads WHERE id = ANY($1) AND observation_id IS NULL", ids)
}

// EndExpired removes the uploads that have expired at now, of all alliances.
// Their chunks are left to the media cleanup. It skips those that are just being
// deleted with their alliance: locking them in another order could end in a
// deadlock.
func (s *Store) EndExpired(ctx context.Context, now time.Time) error {
	if _, err := s.pool.Exec(ctx,
		"DELETE FROM chunked_uploads WHERE id IN (SELECT id FROM chunked_uploads WHERE active_at <= $1 FOR UPDATE SKIP LOCKED)",
		s.unfinished.activeSince(now),
	); err != nil {
		return fmt.Errorf("ending expired uploads: %w", err)
	}
	return nil
}

// EndChunked removes the alliance's upload id if it is unfinished. A completed
// one stays until it expires, for CompletedAgain. The caller deletes the chunks
// of either.
func (s *Store) EndChunked(ctx context.Context, allianceID, id string) error {
	if _, err := s.pool.Exec(ctx,
		"DELETE FROM chunked_uploads WHERE id = $1 AND alliance_id = $2 AND observation_id IS NULL", id, allianceID,
	); err != nil {
		return fmt.Errorf("ending a chunked upload: %w", err)
	}
	return nil
}
