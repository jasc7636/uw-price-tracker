package observations

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"uncharted-waters/server/internal/prices"
	"uncharted-waters/server/internal/rules"
)

var (
	// ErrForbidden means the edit token doesn't cover the observation.
	ErrForbidden = errors.New("the edit token doesn't cover this observation")
	// ErrOutdated means the observation has another version than the one a
	// change is based on.
	ErrOutdated = errors.New("the observation has a newer version")
	// ErrBusy means the observation is queued or in processing, so the
	// worker would overwrite an edit.
	ErrBusy = errors.New("the observation is still being processed")
)

// Editors of a reading.
const (
	EditorAdmin    = prices.EditorAdmin
	EditorUploader = prices.EditorUploader
)

// Change is a PATCH of an observation: a new capture time and changes to
// its readings, in the order of the request.
type Change struct {
	CapturedAt *time.Time
	Readings   []ReadingChange
}

// ReadingChange updates (ID with fields), deletes (ID with Delete) or adds
// (no ID) one reading.
type ReadingChange struct {
	ID     string
	Delete bool
	Fields Fields
}

// Fields are the values a change sets; nil leaves a field as it is.
// Stock is set when StockSet, also to nil (unknown).
type Fields struct {
	City     *string
	Item     *string
	Price    *int
	PricePct *int
	Stock    *int
	StockSet bool
}

// FieldProblem is one invalid value of a change. Pointer is a JSON Pointer
// into the PATCH body, e.g. /readings/0/price.
type FieldProblem struct {
	Pointer string
	Detail  string
}

// InvalidError means a change has invalid values; nothing was stored.
type InvalidError struct {
	Problems []FieldProblem
}

// Error names the number of invalid values and the first.
func (e *InvalidError) Error() string {
	return fmt.Sprintf("%d invalid values, the first at %s: %s", len(e.Problems), e.Problems[0].Pointer, e.Problems[0].Detail)
}

// Edit applies a change to the alliance's observation id as editor at time
// at, all or nothing, and raises its version. version is the one the change is
// based on. With an edit token (editToken > 0) the observation must be one the
// token covers.
//
// Errors: ErrNotFound, ErrForbidden, ErrOutdated when version isn't the newest
// one, ErrBusy while the observation is queued or processing, *InvalidError
// when a value fails the rules.
func (s *Store) Edit(ctx context.Context, allianceID, id string, version int, editToken int64, editor string, at time.Time, c Change) error {
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		o, err := lockCovered(ctx, tx, allianceID, id, editToken)
		if err != nil {
			return err
		}
		// The row stays locked until the commit, so the version can't change any more.
		if o.version != version {
			return ErrOutdated
		}
		if o.status == "queued" || o.status == "processing" {
			return ErrBusy
		}
		uploadedAt, added := o.uploadedAt, o.addedReadings

		current, lastPosition, err := loadValues(ctx, tx, id)
		if err != nil {
			return err
		}
		merged, problems := s.check(c, current, uploadedAt)
		if len(problems) > 0 {
			return &InvalidError{Problems: problems}
		}

		for i, rc := range c.Readings {
			v := merged[i]
			switch {
			case rc.ID == "":
				added++
				lastPosition++
				if _, err := tx.Exec(ctx, `
					INSERT INTO readings (observation_id, id, position, rejected, edited_by, edited_at,
					                      city, item, price, price_pct, stock)
					VALUES ($1, $2, $3, false, $4, $5, $6, $7, $8, $9, $10)`,
					id, fmt.Sprintf("a_%02d", added), lastPosition, editor, at,
					v.City, v.Item, v.Price, v.PricePct, v.Stock,
				); err != nil {
					return fmt.Errorf("adding a reading to %s: %w", id, err)
				}
			case rc.Delete:
				if _, err := tx.Exec(ctx,
					"DELETE FROM readings WHERE observation_id = $1 AND id = $2", id, rc.ID,
				); err != nil {
					return fmt.Errorf("deleting reading %s of %s: %w", rc.ID, id, err)
				}
			default:
				// Valid now, so no longer rejected. Only the values change:
				// what the OCR read stays.
				if _, err := tx.Exec(ctx, `
					UPDATE readings SET city = $3, item = $4, price = $5, price_pct = $6, stock = $7,
					       rejected = false, reason = NULL, edited_by = $8, edited_at = $9
					WHERE observation_id = $1 AND id = $2`,
					id, rc.ID, v.City, v.Item, v.Price, v.PricePct, v.Stock, editor, at,
				); err != nil {
					return fmt.Errorf("updating reading %s of %s: %w", rc.ID, id, err)
				}
			}
		}
		if c.CapturedAt != nil {
			if _, err := tx.Exec(ctx,
				"UPDATE observations SET captured_at = $2 WHERE id = $1", id, *c.CapturedAt,
			); err != nil {
				return fmt.Errorf("changing the capture time of %s: %w", id, err)
			}
		}
		if _, err := tx.Exec(ctx,
			"UPDATE observations SET added_readings = $2, version = version + 1 WHERE id = $1", id, added,
		); err != nil {
			return fmt.Errorf("raising the version of %s: %w", id, err)
		}
		return nil
	})
}

// earliestCapture is the earliest capture time a change may set, as the
// upload takes from metadata.
var earliestCapture = time.Date(2000, 1, 1, 0, 0, 0, 0, time.UTC)

// check checks a change against the observation's readings (current) and
// the rules, and returns the values each reading change leaves (for an
// update the current values with the change applied, so the whole reading
// is checked again) or the problems. A problem points at the field the
// change set when it set one of the fields involved, else at the first.
func (s *Store) check(c Change, current map[string]rules.Values, uploadedAt time.Time) ([]rules.Values, []FieldProblem) {
	var problems []FieldProblem
	if t := c.CapturedAt; t != nil && (t.Before(earliestCapture) || t.After(uploadedAt)) {
		problems = append(problems, FieldProblem{
			Pointer: "/captured_at",
			Detail: fmt.Sprintf("The capture time must lie between %s and the upload at %s.",
				earliestCapture.Format(time.RFC3339), uploadedAt.UTC().Format(time.RFC3339)),
		})
	}
	merged := make([]rules.Values, len(c.Readings))
	seen := map[string]bool{}
	for i, rc := range c.Readings {
		pointer := fmt.Sprintf("/readings/%d", i)
		v := rules.Values{}
		if rc.ID != "" {
			old, ok := current[rc.ID]
			switch {
			case !ok:
				problems = append(problems, FieldProblem{Pointer: pointer + "/id",
					Detail: fmt.Sprintf("The observation has no reading %q.", rc.ID)})
				continue
			case seen[rc.ID]:
				problems = append(problems, FieldProblem{Pointer: pointer + "/id",
					Detail: fmt.Sprintf("Reading %q is changed twice.", rc.ID)})
				continue
			}
			seen[rc.ID] = true
			if rc.Delete {
				continue
			}
			v = old
		}
		v = rc.Fields.apply(v)
		merged[i] = v
		for _, p := range s.rules.Check(v) {
			field := p.Fields[0]
			for _, f := range p.Fields {
				if rc.Fields.sets(f) {
					field = f
					break
				}
			}
			problems = append(problems, FieldProblem{Pointer: pointer + "/" + field, Detail: p.Detail})
		}
	}
	return merged, problems
}

// sets reports whether the change sets the field.
func (f Fields) sets(field string) bool {
	switch field {
	case "city":
		return f.City != nil
	case "item":
		return f.Item != nil
	case "price":
		return f.Price != nil
	case "price_pct":
		return f.PricePct != nil
	case "stock":
		return f.StockSet
	}
	return false
}

// locked is the row of an observation locked for a change.
type locked struct {
	version       int
	status        string
	editToken     *int64
	uploadedAt    time.Time
	addedReadings int
	mediaPath     *string
}

// lockCovered locks the alliance's observation id for the rest of tx. With
// an edit token (editToken > 0) it must be one the token covers. Errors:
// ErrNotFound, ErrForbidden.
func lockCovered(ctx context.Context, tx pgx.Tx, allianceID, id string, editToken int64) (locked, error) {
	var o locked
	err := tx.QueryRow(ctx, `
		SELECT version, status, edit_token_id, uploaded_at, added_readings, media_path FROM observations
		WHERE id = $1 AND alliance_id = $2 FOR UPDATE`, id, allianceID,
	).Scan(&o.version, &o.status, &o.editToken, &o.uploadedAt, &o.addedReadings, &o.mediaPath)
	if errors.Is(err, pgx.ErrNoRows) {
		return locked{}, ErrNotFound
	}
	if err != nil {
		return locked{}, fmt.Errorf("loading observation %s: %w", id, err)
	}
	if editToken != 0 && (o.editToken == nil || *o.editToken != editToken) {
		return locked{}, ErrForbidden
	}
	return o, nil
}

// apply returns v with the fields set.
func (f Fields) apply(v rules.Values) rules.Values {
	if f.City != nil {
		v.City = f.City
	}
	if f.Item != nil {
		v.Item = f.Item
	}
	if f.Price != nil {
		v.Price = f.Price
	}
	if f.PricePct != nil {
		v.PricePct = f.PricePct
	}
	if f.StockSet {
		v.Stock = f.Stock
	}
	return v
}

// loadValues returns the current values of every reading of the
// observation, by reading id, and the highest position.
func loadValues(ctx context.Context, tx pgx.Tx, observationID string) (map[string]rules.Values, int, error) {
	rows, err := tx.Query(ctx, `
		SELECT id, position, city, item, price, price_pct, stock FROM readings
		WHERE observation_id = $1`, observationID)
	if err != nil {
		return nil, 0, fmt.Errorf("loading the readings of %s: %w", observationID, err)
	}
	out := map[string]rules.Values{}
	last := 0
	var id string
	var position int
	var v rules.Values
	_, err = pgx.ForEachRow(rows, []any{&id, &position, &v.City, &v.Item, &v.Price, &v.PricePct, &v.Stock}, func() error {
		out[id] = v
		last = max(last, position)
		v = rules.Values{}
		return nil
	})
	if err != nil {
		return nil, 0, fmt.Errorf("loading the readings of %s: %w", observationID, err)
	}
	return out, last, nil
}

// Delete removes the alliance's observation id with its readings and job,
// also while it is queued or processing (the worker's complete_job then
// finds the job gone and does nothing), and returns the path of its media file (empty when it has none), which
// the caller deletes after this commit. version is the one that whoever
// deletes it knows; nil deletes any. With an edit token (editToken > 0) the
// observation must be one the token covers. An edit token none of whose
// observations is left is removed too.
//
// Errors: ErrNotFound, ErrForbidden, ErrOutdated when version isn't the newest
// one.
func (s *Store) Delete(ctx context.Context, allianceID, id string, version *int, editToken int64) (string, error) {
	var mediaPath *string
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		// The queue functions lock a job before its observation. The other way
		// round would be a deadlock with a worker.
		if _, err := tx.Exec(ctx, "SELECT FROM jobs WHERE observation_id = $1 AND alliance_id = $2 FOR UPDATE", id, allianceID); err != nil {
			return fmt.Errorf("locking the job of %s: %w", id, err)
		}
		o, err := lockCovered(ctx, tx, allianceID, id, editToken)
		if err != nil {
			return err
		}
		if version != nil && o.version != *version {
			return ErrOutdated
		}
		mediaPath = o.mediaPath
		if _, err := tx.Exec(ctx, "DELETE FROM observations WHERE id = $1", id); err != nil {
			return fmt.Errorf("deleting observation %s: %w", id, err)
		}
		if o.editToken != nil {
			if _, err := tx.Exec(ctx, `
				DELETE FROM edit_tokens t WHERE t.id = $1
				AND NOT EXISTS (SELECT FROM observations o WHERE o.edit_token_id = t.id)`, *o.editToken,
			); err != nil {
				return fmt.Errorf("removing a used-up edit token: %w", err)
			}
		}
		return nil
	})
	if err != nil || mediaPath == nil {
		return "", err
	}
	return *mediaPath, nil
}
