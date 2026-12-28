// Package observations stores observations, their readings and their jobs
// in Postgres. The OCR workers fill in the readings through the database's
// queue functions (claim_job, complete_job, fail_job); this package creates
// observations with their jobs, reads them back, and applies the edits and
// deletions of uploaders and admins. It also measures the queue and the stored
// files.
package observations

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"uncharted-waters/server/internal/prices"
	"uncharted-waters/server/internal/rules"
	"uncharted-waters/server/internal/telemetry"
)

// JobsChannel is the notification channel that wakes waiting workers when
// new jobs are committed.
const JobsChannel = "uw_jobs"

// ErrNotFound means the alliance has no such observation.
var ErrNotFound = errors.New("observation not found")

// queueLock is the advisory lock key that serialises the commits of uploads,
// so that two of them can't together exceed the server's queue cap.
const queueLock int64 = 0x55570002

// Caps are the queue caps: how many files (observations queued or in
// processing, which are those with a job) one alliance, and all alliances
// together, may have.
type Caps struct {
	PerAlliance int
	Total       int
}

// QueueFullError means an alliance's or the server's queue is full, or would
// be by accepting an upload's new files.
type QueueFullError struct {
	// Server is set for the server's cap, else it is the alliance's.
	Server bool
	// Cap is the cap that is reached.
	Cap int
	// JobsAhead is the number of jobs that have to be processed before
	// there is room: the alliance's own for its cap, every job on the
	// server for the server's. Never the refused upload's.
	JobsAhead int
}

// Error names the cap that is reached.
func (e *QueueFullError) Error() string {
	if e.Server {
		return fmt.Sprintf("the server's queue is full (cap %d)", e.Cap)
	}
	return fmt.Sprintf("the alliance's queue is full (cap %d)", e.Cap)
}

// jobCounts are the jobs waiting for or in processing, of one alliance and
// of the whole server.
type jobCounts struct {
	alliance, total int
}

// countJobs counts the jobs of the alliance and of the whole server.
func countJobs(ctx context.Context, q querier, allianceID string) (jobCounts, error) {
	var c jobCounts
	err := q.QueryRow(ctx,
		"SELECT count(*) FILTER (WHERE alliance_id = $1), count(*) FROM jobs", allianceID,
	).Scan(&c.alliance, &c.total)
	if err != nil {
		return jobCounts{}, fmt.Errorf("counting jobs: %w", err)
	}
	return c, nil
}

// admit returns a *QueueFullError when adding files more jobs of the
// alliance would exceed its cap or the server's, else nil. The alliance's
// cap is reported first.
func (c jobCounts) admit(caps Caps, files int) error {
	switch {
	case c.alliance+files > caps.PerAlliance:
		return &QueueFullError{Cap: caps.PerAlliance, JobsAhead: c.alliance}
	case c.total+files > caps.Total:
		return &QueueFullError{Server: true, Cap: caps.Total, JobsAhead: c.total}
	}
	return nil
}

// querier is a pool or a transaction.
type querier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// Store keeps observations in Postgres.
type Store struct {
	pool       *pgxpool.Pool
	rules      *rules.Rules
	unfinished UnfinishedLimits
}

// NewStore returns a store on pool that checks edited readings against r, and
// limits the unfinished chunked uploads.
func NewStore(pool *pgxpool.Pool, r *rules.Rules, unfinished UnfinishedLimits) *Store {
	return &Store{pool: pool, rules: r, unfinished: unfinished}
}

// CheckRoom returns a *QueueFullError when the alliance or the server
// already has as many files queued or in processing as its cap allows.
func (s *Store) CheckRoom(ctx context.Context, allianceID string, caps Caps) error {
	counts, err := countJobs(ctx, s.pool, allianceID)
	if err != nil {
		return err
	}
	return counts.admit(caps, 1)
}

// New is an uploaded file whose media is already in place.
type New struct {
	ID          string
	Kind        string // image or video
	ContentType string
	FileName    string
	FileHash    []byte // SHA-256
	MediaPath   string
	MediaSize   int64
	CapturedAt  time.Time
}

// Queued is the observation an uploaded file ended up with.
type Queued struct {
	ID     string
	Kind   string
	Status string
	// Duplicate is set when the alliance already had an observation of the
	// same file; it is that observation, and nothing new was stored.
	Duplicate bool
	// Editable is set when the upload's edit token covers the observation:
	// it is new.
	Editable bool
}

// Queue commits the new observations of one upload together with their
// jobs, all or none, and wakes the waiting workers. A file the alliance
// already has (by its hash, also earlier in files) isn't inserted: its
// result is the existing observation, marked as a duplicate, and the caller
// deletes its media file. The results are in the order of files, and the
// jobs are queued in that order. They store the trace context of ctx, so that
// the workers continue the upload's trace.
//
// The new observations are covered by the edit token with the SHA-256
// editTokenHash, which is stored only when there is at least one; Editable
// tells which results it covers.
//
// chunkedUpload is the chunked upload that the only file was sent in, or "".
// When the file is new, that upload is completed in the same commit.
//
// When the new files would take the alliance or the server over its cap,
// nothing is committed and the error is a *QueueFullError. Duplicates don't
// count. Commits are serialised (the alliance's row, then a server-wide
// lock), so that concurrent uploads can't together exceed a cap, and so that
// of concurrent uploads of the same file the later one sees the earlier one's
// observation.
func (s *Store) Queue(ctx context.Context, allianceID string, uploadedAt time.Time, files []New, caps Caps, editTokenHash []byte, chunkedUpload string) ([]Queued, error) {
	queued := make([]Queued, len(files))
	traceContext := telemetry.TraceContext(ctx)
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SELECT FROM alliances WHERE id = $1 FOR UPDATE", allianceID); err != nil {
			return fmt.Errorf("locking the alliance: %w", err)
		}
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", queueLock); err != nil {
			return fmt.Errorf("locking the queue: %w", err)
		}
		before, err := countJobs(ctx, tx, allianceID)
		if err != nil {
			return err
		}
		var newIDs []string
		for i, f := range files {
			// Of two copies in one request, the first is the new one.
			tag, err := tx.Exec(ctx, `
				INSERT INTO observations (id, alliance_id, kind, content_type, file_name, file_hash,
				                          uploaded_at, captured_at, media_path, media_size)
				VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
				ON CONFLICT (alliance_id, file_hash) DO NOTHING`,
				f.ID, allianceID, f.Kind, f.ContentType, f.FileName, f.FileHash,
				uploadedAt, f.CapturedAt, f.MediaPath, f.MediaSize,
			)
			if err != nil {
				return fmt.Errorf("inserting observation: %w", err)
			}
			if tag.RowsAffected() == 0 {
				q := Queued{Duplicate: true}
				if err := tx.QueryRow(ctx,
					"SELECT id, kind, status FROM observations WHERE alliance_id = $1 AND file_hash = $2",
					allianceID, f.FileHash,
				).Scan(&q.ID, &q.Kind, &q.Status); err != nil {
					return fmt.Errorf("loading the observation of a duplicate: %w", err)
				}
				queued[i] = q
				continue
			}
			if _, err := tx.Exec(ctx,
				"INSERT INTO jobs (observation_id, alliance_id, trace_context) VALUES ($1, $2, nullif($3, ''))",
				f.ID, allianceID, traceContext,
			); err != nil {
				return fmt.Errorf("inserting job: %w", err)
			}
			queued[i] = Queued{ID: f.ID, Kind: f.Kind, Status: "queued", Editable: true}
			newIDs = append(newIDs, f.ID)
		}
		if len(newIDs) == 0 {
			return nil
		}
		if err := before.admit(caps, len(newIDs)); err != nil {
			return err
		}
		var tokenID int64
		if err := tx.QueryRow(ctx,
			"INSERT INTO edit_tokens (alliance_id, token_hash, created_at) VALUES ($1, $2, $3) RETURNING id",
			allianceID, editTokenHash, uploadedAt,
		).Scan(&tokenID); err != nil {
			return fmt.Errorf("storing the edit token: %w", err)
		}
		if _, err := tx.Exec(ctx,
			"UPDATE observations SET edit_token_id = $1 WHERE id = ANY($2)", tokenID, newIDs,
		); err != nil {
			return fmt.Errorf("linking the edit token: %w", err)
		}
		if chunkedUpload != "" {
			if _, err := tx.Exec(ctx,
				"UPDATE chunked_uploads SET observation_id = $3 WHERE id = $1 AND alliance_id = $2",
				chunkedUpload, allianceID, newIDs[0],
			); err != nil {
				return fmt.Errorf("completing a chunked upload: %w", err)
			}
		}
		// Delivered when the transaction commits.
		_, err = tx.Exec(ctx, "SELECT pg_notify($1, '')", JobsChannel)
		return err
	})
	if err != nil {
		return nil, err
	}
	return queued, nil
}

// FindFile returns the alliance's observation of the file with the given
// SHA-256, or false.
func (s *Store) FindFile(ctx context.Context, allianceID string, hash []byte) (Queued, bool, error) {
	q := Queued{Duplicate: true}
	err := s.pool.QueryRow(ctx,
		"SELECT id, kind, status FROM observations WHERE alliance_id = $1 AND file_hash = $2",
		allianceID, hash,
	).Scan(&q.ID, &q.Kind, &q.Status)
	if errors.Is(err, pgx.ErrNoRows) {
		return Queued{}, false, nil
	}
	if err != nil {
		return Queued{}, false, fmt.Errorf("looking up a file: %w", err)
	}
	return q, true, nil
}

// Existing returns which of the observation ids exist, of any alliance.
func (s *Store) Existing(ctx context.Context, ids []string) (map[string]bool, error) {
	return s.existing(ctx, "SELECT id FROM observations WHERE id = ANY($1)", ids)
}

// existing returns which of the ids sql finds.
func (s *Store) existing(ctx context.Context, sql string, ids []string) (map[string]bool, error) {
	rows, err := s.pool.Query(ctx, sql, ids)
	if err != nil {
		return nil, fmt.Errorf("looking up ids: %w", err)
	}
	found, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, fmt.Errorf("looking up ids: %w", err)
	}
	exist := make(map[string]bool, len(found))
	for _, id := range found {
		exist[id] = true
	}
	return exist, nil
}

// CycleReadings returns the alliance's readings that count for prices: not
// rejected, with a city, good, price and percentage, from observations
// captured in [start, end), with their edit state.
func (s *Store) CycleReadings(ctx context.Context, allianceID string, start, end time.Time) ([]prices.Reading, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT r.observation_id, r.id, r.city, r.item, r.price, r.price_pct,
		       least(coalesce(r.price_confidence, 0), coalesce(r.price_pct_confidence, 0)),
		       o.captured_at, r.stock, r.edited_by, r.edited_at
		FROM readings r JOIN observations o ON o.id = r.observation_id
		WHERE o.alliance_id = $1 AND o.captured_at >= $2 AND o.captured_at < $3
		  AND NOT r.rejected
		  AND r.city IS NOT NULL AND r.item IS NOT NULL AND r.price IS NOT NULL AND r.price_pct IS NOT NULL`,
		allianceID, start, end)
	if err != nil {
		return nil, fmt.Errorf("loading cycle readings: %w", err)
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (prices.Reading, error) {
		var r prices.Reading
		var conf float32
		var editedAt *time.Time
		err := row.Scan(&r.Ref.ObservationID, &r.Ref.ReadingID, &r.City, &r.Item, &r.Price, &r.PricePct,
			&conf, &r.CapturedAt, &r.Stock, &r.EditedBy, &editedAt)
		r.Confidence = float64(conf)
		r.CapturedAt = r.CapturedAt.UTC()
		if editedAt != nil {
			r.EditedAt = editedAt.UTC()
		}
		return r, err
	})
}

// Activity is how much the alliance uploads: its observations captured in
// [start, end), how many of those are waiting for or in processing, and its
// latest upload of any cycle (nil before the first).
type Activity struct {
	Captured, Processing int
	LastUploadAt         *time.Time
}

// Activity returns the alliance's upload activity for the cycle [start, end).
func (s *Store) Activity(ctx context.Context, allianceID string, start, end time.Time) (Activity, error) {
	var a Activity
	err := s.pool.QueryRow(ctx, `
		SELECT count(*) FILTER (WHERE captured_at >= $2 AND captured_at < $3),
		       count(*) FILTER (WHERE captured_at >= $2 AND captured_at < $3
		                          AND status IN ('queued', 'processing')),
		       max(uploaded_at)
		FROM observations WHERE alliance_id = $1`,
		allianceID, start, end,
	).Scan(&a.Captured, &a.Processing, &a.LastUploadAt)
	if err != nil {
		return Activity{}, fmt.Errorf("counting observations: %w", err)
	}
	if a.LastUploadAt != nil {
		t := a.LastUploadAt.UTC()
		a.LastUploadAt = &t
	}
	return a, nil
}
