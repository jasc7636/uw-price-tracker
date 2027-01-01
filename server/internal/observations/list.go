package observations

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"uncharted-waters/server/internal/prices"
)

// Cycle is the current price cycle [Start, End) with its prices. Reading
// statuses are calculated against it when observations are read.
type Cycle struct {
	Start, End time.Time
	Prices     []prices.Price
}

// Summary is a stored observation with its reading counts.
type Summary struct {
	ID string
	// Version goes up with every edit, and when the observation is finished.
	Version      int
	Kind         string
	Status       string
	FileName     string
	UploadedAt   time.Time
	CapturedAt   time.Time
	CurrentCycle bool // captured in the current cycle
	// Language is the code of the language the game was read in, nil when no
	// known screen was seen and while the observation isn't done.
	Language     *string
	Screens      []string
	Cities       []string
	Error        *string
	ProcessingMs *int
	// MediaAvailable is set while the observation has its media file.
	MediaAvailable bool
	// FirstFrameMs is the time of the earliest frame of a recording that a
	// reading has a place in, rejected ones included. It is nil without one.
	FirstFrameMs *int
	Counts       Counts
	// EditedBy is admin if an admin edited any reading, else uploader if
	// the uploader did, else nil.
	EditedBy *string
}

// Counts are an observation's readings by status. Warnings counts the
// readings with at least one warning.
type Counts struct {
	Readings, Current, Conflict, Rejected, Expired, Warnings int
}

// Observation is a stored observation with its readings.
type Observation struct {
	Summary
	Readings []Reading
}

// Reading is a stored reading. Each extracted field is nil when nothing was
// read for it.
type Reading struct {
	ID        string
	Status    string // calculated when read, see readingStatus
	City      *Extracted[string]
	Item      *Extracted[string]
	Price     *Extracted[int]
	PricePct  *Extracted[int]
	Stock     *Extracted[int]
	Screen    *string
	Partial   bool
	Locations []Location // empty for an added reading
	Warnings  []string
	Rejected  bool
	Reason    *string
	EditedBy  *string
	EditedAt  *time.Time
}

// Location is a place of a reading: a frame of the recording, or the
// screenshot, and a box in it, where the reading's good can be seen. Its JSON
// is how the database stores it.
type Location struct {
	FrameMs *int  `json:"frame_ms"` // nil for a screenshot
	Bbox    []int `json:"bbox"`
	// Matches is set when the reading's values were read here.
	Matches bool `json:"matches"`
}

// Extracted is a field's current value with what the OCR read.
type Extracted[T any] struct {
	Value      *T
	Raw        *string
	Confidence *float32
	Engine     *string
}

// Filter narrows a list of observations. Zero fields don't narrow it.
type Filter struct {
	IDs          []string // only these; nil for all
	Status       string   // the observation's status
	City         string   // with at least one reading of this city
	Item         string   // with at least one reading of this good
	CurrentCycle bool     // captured in the current cycle
	// EditedBy is "none" for no edited reading, or "uploader" or "admin"
	// for at least one reading edited by that role.
	EditedBy string
	// NeedsReview, when set, keeps only the observations that need a review
	// (true), or all others (false). An observation needs one when it was
	// captured in the current cycle and has a reading that is in conflict or
	// rejected and that nobody has edited.
	NeedsReview *bool
}

// Cursor is the position after an observation in the list, which is
// ordered newest capture first.
type Cursor struct {
	CapturedAt time.Time
	ID         string
}

// ErrInvalidCursor means a cursor isn't one String made.
var ErrInvalidCursor = errors.New("invalid cursor")

// String encodes the cursor for a URL.
func (c Cursor) String() string {
	return base64.RawURLEncoding.EncodeToString(
		[]byte(strconv.FormatInt(c.CapturedAt.UnixMicro(), 10) + "." + c.ID))
}

// ParseCursor decodes a cursor from String.
func ParseCursor(s string) (Cursor, error) {
	b, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		return Cursor{}, ErrInvalidCursor
	}
	micros, id, ok := strings.Cut(string(b), ".")
	us, err := strconv.ParseInt(micros, 10, 64)
	if !ok || err != nil || len(id) != 26 {
		return Cursor{}, ErrInvalidCursor
	}
	return Cursor{CapturedAt: time.UnixMicro(us).UTC(), ID: id}, nil
}

// cycleQuery starts a query that calculates reading statuses: $1 is the
// alliance, $2 and $3 the current cycle's bounds, and the CTE consensus
// holds the cycle's prices.
func cycleQuery(allianceID string, c Cycle) (string, []any) {
	cities := make([]string, len(c.Prices))
	items := make([]string, len(c.Prices))
	priceValues := make([]int, len(c.Prices))
	pcts := make([]int, len(c.Prices))
	for i, p := range c.Prices {
		cities[i], items[i], priceValues[i], pcts[i] = p.City, p.Item, p.Price, p.PricePct
	}
	return `
		WITH consensus AS (
			SELECT * FROM unnest($4::text[], $5::text[], $6::integer[], $7::integer[])
				AS c (city, item, price, price_pct)
		)`, []any{allianceID, c.Start, c.End, cities, items, priceValues, pcts}
}

// inCurrentCycle is the SQL for whether observation o, in a cycleQuery, was
// captured in the current cycle.
const inCurrentCycle = "(o.captured_at >= $2 AND o.captured_at < $3)"

// readingStatus is the SQL for the status of reading r of observation o, in
// a cycleQuery, calculated when read: rejected as stored; expired when
// captured outside the current cycle (capture times never lie after the
// upload, so that is an earlier cycle); else current when the reading has
// its (city, good)'s price and percentage, and conflict when not. A reading
// missing its city, good, price or percentage has no price to agree with,
// so it is in conflict.
const readingStatus = `
	CASE
		WHEN r.rejected THEN 'rejected'
		WHEN NOT ` + inCurrentCycle + ` THEN 'expired'
		WHEN EXISTS (SELECT FROM consensus c
		             WHERE (c.city, c.item, c.price, c.price_pct) = (r.city, r.item, r.price, r.price_pct))
			THEN 'current'
		ELSE 'conflict'
	END`

// List returns the alliance's observations that pass filter, newest capture
// first, starting after the cursor (nil for the first page). With limit > 0
// it returns at most limit observations and, when there are more, the
// cursor of the next page; limit 0 returns them all.
func (s *Store) List(ctx context.Context, allianceID string, cycle Cycle, filter Filter, after *Cursor, limit int) ([]Summary, *Cursor, error) {
	sql, args := cycleQuery(allianceID, cycle)
	arg := func(v any) string {
		args = append(args, v)
		return "$" + strconv.Itoa(len(args))
	}
	where := []string{"o.alliance_id = $1"}
	withReading := func(condition string) string {
		return "EXISTS (SELECT FROM readings r WHERE r.observation_id = o.id AND " + condition + ")"
	}
	if filter.IDs != nil {
		where = append(where, "o.id = ANY("+arg(filter.IDs)+"::text[])")
	}
	if filter.Status != "" {
		where = append(where, "o.status = "+arg(filter.Status))
	}
	if filter.City != "" {
		where = append(where, withReading("r.city = "+arg(filter.City)))
	}
	if filter.Item != "" {
		where = append(where, withReading("r.item = "+arg(filter.Item)))
	}
	if filter.CurrentCycle {
		where = append(where, inCurrentCycle)
	}
	switch filter.EditedBy {
	case "":
	case "none":
		where = append(where, "NOT "+withReading("r.edited_by IS NOT NULL"))
	default:
		where = append(where, withReading("r.edited_by = "+arg(filter.EditedBy)))
	}
	if filter.NeedsReview != nil {
		condition := "(" + inCurrentCycle + " AND s.open_readings > 0)"
		if !*filter.NeedsReview {
			condition = "NOT " + condition
		}
		where = append(where, condition)
	}
	if after != nil {
		where = append(where, "(o.captured_at, o.id) < ("+arg(after.CapturedAt)+"::timestamptz, "+arg(after.ID)+"::text)")
	}
	sql += `
		SELECT o.id, o.version, o.kind, o.status, o.file_name, o.uploaded_at, o.captured_at,
		       ` + inCurrentCycle + `,
		       o.language, o.screens, o.cities, o.error, o.processing_ms,
		       o.media_path IS NOT NULL AND o.media_deleted_at IS NULL,
		       s.first_frame_ms,
		       s.readings, s.current, s.conflict, s.rejected, s.expired, s.warnings, s.edited_by
		FROM observations o
		CROSS JOIN LATERAL (
			SELECT count(*) AS readings,
			       count(*) FILTER (WHERE status = 'current') AS current,
			       count(*) FILTER (WHERE status = 'conflict') AS conflict,
			       count(*) FILTER (WHERE status = 'rejected') AS rejected,
			       count(*) FILTER (WHERE status = 'expired') AS expired,
			       count(*) FILTER (WHERE warned) AS warnings,
			       count(*) FILTER (WHERE status IN ('conflict', 'rejected') AND edited_by IS NULL) AS open_readings,
			       CASE WHEN bool_or(edited_by = 'admin') THEN 'admin'
			            WHEN bool_or(edited_by = 'uploader') THEN 'uploader'
			       END AS edited_by,
			       min(first_frame_ms) AS first_frame_ms
			FROM (SELECT ` + readingStatus + ` AS status,
			             cardinality(r.warnings) > 0 AS warned, r.edited_by,
			             (SELECT min((l ->> 'frame_ms')::integer) FROM jsonb_array_elements(r.locations) l) AS first_frame_ms
			      FROM readings r WHERE r.observation_id = o.id) statuses
		) s
		WHERE ` + strings.Join(where, " AND ") + `
		ORDER BY o.captured_at DESC, o.id DESC`
	if limit > 0 {
		sql += " LIMIT " + arg(limit+1) // one more tells whether there is a next page
	}

	rows, err := s.pool.Query(ctx, sql, args...)
	if err != nil {
		return nil, nil, fmt.Errorf("listing observations: %w", err)
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (Summary, error) {
		var o Summary
		c := &o.Counts
		err := row.Scan(&o.ID, &o.Version, &o.Kind, &o.Status, &o.FileName, &o.UploadedAt, &o.CapturedAt, &o.CurrentCycle,
			&o.Language, &o.Screens, &o.Cities, &o.Error, &o.ProcessingMs, &o.MediaAvailable, &o.FirstFrameMs,
			&c.Readings, &c.Current, &c.Conflict, &c.Rejected, &c.Expired, &c.Warnings, &o.EditedBy)
		o.UploadedAt, o.CapturedAt = o.UploadedAt.UTC(), o.CapturedAt.UTC()
		return o, err
	})
	if err != nil {
		return nil, nil, fmt.Errorf("listing observations: %w", err)
	}
	if limit > 0 && len(list) > limit {
		list = list[:limit]
		last := list[limit-1]
		return list, &Cursor{CapturedAt: last.CapturedAt, ID: last.ID}, nil
	}
	return list, nil, nil
}

// Get returns the observation id of the alliance with its readings, or
// ErrNotFound. Reading statuses are calculated against cycle. When it is
// edited at the same time, the readings may be newer than the version, but
// never older: the version is loaded first.
func (s *Store) Get(ctx context.Context, allianceID, id string, cycle Cycle) (Observation, error) {
	list, _, err := s.List(ctx, allianceID, cycle, Filter{IDs: []string{id}}, nil, 1)
	if err != nil {
		return Observation{}, err
	}
	if len(list) == 0 {
		return Observation{}, ErrNotFound
	}
	o := Observation{Summary: list[0]}

	sql, args := cycleQuery(allianceID, cycle)
	sql += `
		SELECT ` + readingStatus + `,
		       r.id, r.screen, r.partial, r.locations, r.warnings, r.rejected, r.reason, r.edited_by, r.edited_at,
		       r.city, r.city_raw, r.city_confidence, r.city_engine,
		       r.item, r.item_raw, r.item_confidence, r.item_engine,
		       r.price, r.price_raw, r.price_confidence, r.price_engine,
		       r.price_pct, r.price_pct_raw, r.price_pct_confidence, r.price_pct_engine,
		       r.stock, r.stock_raw, r.stock_confidence, r.stock_engine
		FROM readings r JOIN observations o ON o.id = r.observation_id
		WHERE o.alliance_id = $1 AND o.id = $8
		ORDER BY r.position`
	rows, err := s.pool.Query(ctx, sql, append(args, id)...)
	if err != nil {
		return Observation{}, fmt.Errorf("loading readings of %s: %w", id, err)
	}
	o.Readings, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (Reading, error) {
		var r Reading
		var city, item, price, pct, stock rawFields
		var cityValue, itemValue *string
		var priceValue, pctValue, stockValue *int
		err := row.Scan(&r.Status, &r.ID, &r.Screen, &r.Partial, &r.Locations, &r.Warnings, &r.Rejected, &r.Reason,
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

// Media is where an observation's media file is.
type Media struct {
	Path        string // relative to the media folder
	ContentType string
	FileHash    []byte // SHA-256
	UploadedAt  time.Time
}

// Media returns the media file of the alliance's observation id, or
// ErrNotFound when there is no such observation or it has no media file.
func (s *Store) Media(ctx context.Context, allianceID, id string) (Media, error) {
	var m Media
	err := s.pool.QueryRow(ctx, `
		SELECT media_path, content_type, file_hash, uploaded_at FROM observations
		WHERE id = $1 AND alliance_id = $2 AND media_path IS NOT NULL AND media_deleted_at IS NULL`,
		id, allianceID,
	).Scan(&m.Path, &m.ContentType, &m.FileHash, &m.UploadedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return Media{}, ErrNotFound
	}
	if err != nil {
		return Media{}, fmt.Errorf("loading the media of %s: %w", id, err)
	}
	m.UploadedAt = m.UploadedAt.UTC()
	return m, nil
}

// HasRecording reports whether id is a recording of the alliance, whatever its
// status is and whether its media file still exists.
func (s *Store) HasRecording(ctx context.Context, allianceID, id string) (bool, error) {
	var found bool
	err := s.pool.QueryRow(ctx,
		`SELECT EXISTS (SELECT FROM observations WHERE id = $1 AND alliance_id = $2 AND kind = 'video')`,
		id, allianceID,
	).Scan(&found)
	if err != nil {
		return false, fmt.Errorf("looking up the recording %s: %w", id, err)
	}
	return found, nil
}
