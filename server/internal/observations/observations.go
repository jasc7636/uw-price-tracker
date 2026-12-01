// Package observations stores observations, their readings and their jobs
// in Postgres. The OCR workers fill in the readings through the database's
// queue functions (claim_job, complete_job, fail_job); this package only
// creates observations with their jobs and reads them back.
package observations

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"uncharted-waters/server/internal/prices"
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
	pool *pgxpool.Pool
}

// NewStore returns a store on pool.
func NewStore(pool *pgxpool.Pool) *Store {
	return &Store{pool: pool}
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
}

// Queue commits the new observations of one upload together with their
// jobs, all or none, and wakes the waiting workers. A file the alliance
// already has (by its hash, also earlier in files) isn't inserted: its
// result is the existing observation, marked as a duplicate, and the caller
// deletes its media file. The results are in the order of files, and the
// jobs are queued in that order.
//
// When the new files would take the alliance or the server over its cap,
// nothing is committed and the error is a *QueueFullError. Duplicates don't
// count. Commits are serialised (the alliance's row, then a server-wide
// lock), so that concurrent uploads can't together exceed a cap, and so that
// of concurrent uploads of the same file the later one sees the earlier one's
// observation.
func (s *Store) Queue(ctx context.Context, allianceID string, uploadedAt time.Time, files []New, caps Caps) ([]Queued, error) {
	queued := make([]Queued, len(files))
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
		newJobs := 0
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
				"INSERT INTO jobs (observation_id, alliance_id) VALUES ($1, $2)", f.ID, allianceID,
			); err != nil {
				return fmt.Errorf("inserting job: %w", err)
			}
			queued[i] = Queued{ID: f.ID, Kind: f.Kind, Status: "queued"}
			newJobs++
		}
		if newJobs == 0 {
			return nil
		}
		if err := before.admit(caps, newJobs); err != nil {
			return err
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
	rows, err := s.pool.Query(ctx, "SELECT id FROM observations WHERE id = ANY($1)", ids)
	if err != nil {
		return nil, fmt.Errorf("looking up observations: %w", err)
	}
	found, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, fmt.Errorf("looking up observations: %w", err)
	}
	exist := make(map[string]bool, len(found))
	for _, id := range found {
		exist[id] = true
	}
	return exist, nil
}

// Observation is a stored observation with its readings.
type Observation struct {
	ID           string
	Kind         string
	Status       string
	FileName     string
	UploadedAt   time.Time
	CapturedAt   time.Time
	Error        *string
	ProcessingMs *int
	Screens      []string
	Cities       []string
	Readings     []Reading
}

// Reading is a stored reading. Each extracted field is nil when nothing was
// read for it.
type Reading struct {
	ID       string
	City     *Extracted[string]
	Item     *Extracted[string]
	Price    *Extracted[int]
	PricePct *Extracted[int]
	Stock    *Extracted[int]
	Screen   *string
	Partial  bool
	FrameMs  *int
	Bbox     []int // nil: no location
	Warnings []string
	Rejected bool
	Reason   *string
	EditedBy *string
	EditedAt *time.Time
}

// Extracted is a field's current value with what the OCR read.
type Extracted[T any] struct {
	Value      *T
	Raw        *string
	Confidence *float32
	Engine     *string
}

// Get returns the observation id of the alliance, or ErrNotFound.
func (s *Store) Get(ctx context.Context, allianceID, id string) (Observation, error) {
	o := Observation{ID: id}
	err := s.pool.QueryRow(ctx, `
		SELECT kind, status, file_name, uploaded_at, captured_at, error, processing_ms, screens, cities
		FROM observations WHERE id = $1 AND alliance_id = $2`, id, allianceID,
	).Scan(&o.Kind, &o.Status, &o.FileName, &o.UploadedAt, &o.CapturedAt, &o.Error, &o.ProcessingMs,
		&o.Screens, &o.Cities)
	if errors.Is(err, pgx.ErrNoRows) {
		return Observation{}, ErrNotFound
	}
	if err != nil {
		return Observation{}, fmt.Errorf("loading observation %s: %w", id, err)
	}
	o.UploadedAt, o.CapturedAt = o.UploadedAt.UTC(), o.CapturedAt.UTC()

	rows, err := s.pool.Query(ctx, `
		SELECT id, screen, partial, frame_ms, bbox, warnings, rejected, reason, edited_by, edited_at,
		       city, city_raw, city_confidence, city_engine,
		       item, item_raw, item_confidence, item_engine,
		       price, price_raw, price_confidence, price_engine,
		       price_pct, price_pct_raw, price_pct_confidence, price_pct_engine,
		       stock, stock_raw, stock_confidence, stock_engine
		FROM readings WHERE observation_id = $1 ORDER BY position`, id)
	if err != nil {
		return Observation{}, fmt.Errorf("loading readings of %s: %w", id, err)
	}
	o.Readings, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (Reading, error) {
		var r Reading
		var city, item, price, pct, stock rawFields
		var cityValue, itemValue *string
		var priceValue, pctValue, stockValue *int
		err := row.Scan(&r.ID, &r.Screen, &r.Partial, &r.FrameMs, &r.Bbox, &r.Warnings, &r.Rejected, &r.Reason,
			&r.EditedBy, &r.EditedAt,
			&cityValue, &city.raw, &city.confidence, &city.engine,
			&itemValue, &item.raw, &item.confidence, &item.engine,
			&priceValue, &price.raw, &price.confidence, &price.engine,
			&pctValue, &pct.raw, &pct.confidence, &pct.engine,
			&stockValue, &stock.raw, &stock.confidence, &stock.engine)
		r.City = extracted(cityValue, city)
		r.Item = extracted(itemValue, item)
		r.Price = extracted(priceValue, price)
		r.PricePct = extracted(pctValue, pct)
		r.Stock = extracted(stockValue, stock)
		if r.EditedAt != nil {
			*r.EditedAt = r.EditedAt.UTC()
		}
		return r, err
	})
	if err != nil {
		return Observation{}, fmt.Errorf("loading readings of %s: %w", id, err)
	}
	return o, nil
}

type rawFields struct {
	raw        *string
	confidence *float32
	engine     *string
}

// extracted is nil when nothing was read and nothing set for the field.
func extracted[T any](value *T, f rawFields) *Extracted[T] {
	if value == nil && f.raw == nil && f.confidence == nil && f.engine == nil {
		return nil
	}
	return &Extracted[T]{Value: value, Raw: f.raw, Confidence: f.confidence, Engine: f.engine}
}

// CycleReadings returns the alliance's readings that vote for prices: not
// rejected, with a city, good, price and percentage, from observations
// captured in [start, end).
func (s *Store) CycleReadings(ctx context.Context, allianceID string, start, end time.Time) ([]prices.Reading, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT r.observation_id, r.id, r.city, r.item, r.price, r.price_pct,
		       least(coalesce(r.price_confidence, 0), coalesce(r.price_pct_confidence, 0)),
		       o.captured_at, r.stock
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
		err := row.Scan(&r.Ref.ObservationID, &r.Ref.ReadingID, &r.City, &r.Item, &r.Price, &r.PricePct,
			&conf, &r.CapturedAt, &r.Stock)
		r.Confidence = float64(conf)
		r.CapturedAt = r.CapturedAt.UTC()
		return r, err
	})
}
