package app_test

import (
	"context"
	"os"
	"reflect"
	"slices"
	"testing"

	"github.com/jackc/pgx/v5"
)

// execAsOwner runs a statement in the test database as its owner.
func (h *harness) execAsOwner(sql string, args ...any) {
	h.t.Helper()
	if _, err := connect(h.t, h.dbURL).Exec(context.Background(), sql, args...); err != nil {
		h.t.Fatalf("%s: %v", sql, err)
	}
}

// storedPlace is what earlier versions of the server read of a reading's place.
type storedPlace struct {
	ID      string
	FrameMs *int
	Bbox    []int
}

// storedPlaces returns the columns for a reading's place that earlier
// versions of the server read, in the order of the readings.
func (h *harness) storedPlaces(observationID string) []storedPlace {
	h.t.Helper()
	rows, err := connect(h.t, h.dbURL).Query(context.Background(),
		"SELECT id, frame_ms, bbox FROM readings WHERE observation_id = $1 ORDER BY position", observationID)
	if err != nil {
		h.t.Fatal(err)
	}
	places, err := pgx.CollectRows(rows, pgx.RowToStructByPos[storedPlace])
	if err != nil {
		h.t.Fatal(err)
	}
	return places
}

// placeAt is a place of a reading in the API's answer.
func placeAt(frameMs int, matches bool, bbox ...int) location {
	return location{FrameMs: &frameMs, Bbox: bbox, Matches: matches}
}

// asDocument is the place as the worker writes it.
func (l location) asDocument() any {
	return map[string]any{"frame_ms": l.FrameMs, "bbox": l.Bbox, "matches": l.Matches}
}

func TestTheAPIHasAllPlacesOfAReading(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	tobacco := []location{placeAt(0, false, 1, 2, 30, 40), placeAt(4200, true, 5, 6, 70, 80), placeAt(11800, true, 9, 10, 110, 120)}
	pearls := []location{placeAt(4200, true, 0, 0, 10, 10)}
	id, editToken := h.processFile(a.memberToken(), recordingFile("rec.mp4"), resultDoc(
		withPlaces(ocrReading("Seville", "Tobacco", 412, 88, 120, 0.95),
			tobacco[0].asDocument(), tobacco[1].asDocument(), tobacco[2].asDocument()),
		withPlaces(ocrReading("Seville", "Pearls", 712, 95, 30, 0.9), pearls[0].asDocument()),
	))

	check := func(when string, o observation) {
		t.Helper()
		for i, want := range [][]location{tobacco, pearls} {
			if got := o.Readings[i].Locations; !reflect.DeepEqual(got, want) {
				t.Errorf("%s, %s has the places %+v, want %+v", when, o.Readings[i].ID, got, want)
			}
		}
	}
	check("as completed", h.getObservation(a.memberToken(), id))

	// An earlier version of the server shows the first place that matches.
	first := 4200
	want := []storedPlace{{"r_01", &first, []int{5, 6, 70, 80}}, {"r_02", &first, []int{0, 0, 10, 10}}}
	if got := h.storedPlaces(id); !reflect.DeepEqual(got, want) {
		t.Errorf("the columns for one place have %+v, want %+v", got, want)
	}

	corrected := h.mustPatch(editToken, id, map[string]any{"readings": []any{
		map[string]any{"id": "r_01", "price": 440, "stock": 0},
		map[string]any{"city": "Seville", "item": "Cloth", "price": 240, "price_pct": 96},
	}})
	check("corrected", corrected)
	if added := corrected.readingByID("a_01"); added == nil || added.Locations == nil || len(added.Locations) != 0 {
		t.Errorf("the added reading is %+v, want it with an empty list of places", added)
	}
}

func TestReadingsFromBeforeTheListOfPlacesHaveTheirOnePlace(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	recording, editToken := h.processFile(token, recordingFile("rec.mp4"), resultDoc(
		withPlaces(ocrReading("Seville", "Tobacco", 412, 88, 120, 0.95), placeAt(4200, true, 1, 2, 30, 40).asDocument()),
		withPlaces(rejectedReading(ocrReading("Seville", "Pearls", 9999, 95, 1, 0.9), "implausible"), placeAt(0, true, 5, 6, 70, 80).asDocument()),
	))
	h.mustPatch(editToken, recording, map[string]any{"readings": []any{
		map[string]any{"city": "Seville", "item": "Cloth", "price": 240, "price_pct": 96},
	}})
	screenshot := h.process(token, resultDoc(ocrReading("Lisbon", "Tobacco", 450, 90, 80, 0.95)))
	// The database as it was before the migration.
	h.execAsOwner("ALTER TABLE readings DROP COLUMN locations")
	h.execAsOwner("DELETE FROM schema_migrations WHERE version = '0013_places_of_readings'")

	updated := startServer(t, h.dbURL)

	places := [][]location{}
	for _, r := range slices.Concat(updated.getObservation(token, recording).Readings, updated.getObservation(token, screenshot).Readings) {
		places = append(places, r.Locations)
	}
	want := [][]location{
		{placeAt(4200, true, 1, 2, 30, 40)},
		{placeAt(0, true, 5, 6, 70, 80)},
		{}, // added by hand
		{{Bbox: []int{40, 600, 1000, 210}, Matches: true}},
	}
	if !reflect.DeepEqual(places, want) {
		t.Errorf("places = %+v, want %+v", places, want)
	}
}

// After going back to an earlier version, its server stores its own schema,
// and its workers' documents have one place per reading.
func TestADocumentOfAnEarlierVersionIsStoredWithOneMatchingPlace(t *testing.T) {
	h := newHarness(t)
	token := h.createAlliance("Northern Traders").memberToken()
	earlier, err := os.ReadFile("testdata/result-document-one-location.schema.json")
	if err != nil {
		t.Fatal(err)
	}
	h.execAsOwner("UPDATE json_schemas SET schema = $1 WHERE name = 'result-document'", string(earlier))
	earlierForm := func(reading map[string]any, frameMs any) map[string]any {
		r := withPlaces(reading)
		delete(r, "locations")
		r["location"] = map[string]any{"frame_ms": frameMs, "bbox": []any{1, 2, 30, 40}}
		return r
	}
	id := h.uploadOne(token, recordingFile("rec.mp4"))
	w := h.worker()
	doc := resultDoc(
		earlierForm(ocrReading("Seville", "Tobacco", 412, 88, 120, 0.95), 4200),
		earlierForm(ocrReading("Seville", "Pearls", 712, 95, 30, 0.9), nil),
	)
	delete(doc, "language")

	done, err := w.completeUnchecked(w.mustClaim(), doc)
	if err != nil || !done {
		t.Fatalf("complete_job = %v, %v; want the document stored", done, err)
	}

	o := h.getObservation(token, id)
	want := [][]location{{placeAt(4200, true, 1, 2, 30, 40)}, {{Bbox: []int{1, 2, 30, 40}, Matches: true}}}
	if got := [][]location{o.Readings[0].Locations, o.Readings[1].Locations}; !reflect.DeepEqual(got, want) {
		t.Errorf("places = %+v, want %+v", got, want)
	}
	first := 4200
	stored := []storedPlace{{"r_01", &first, []int{1, 2, 30, 40}}, {"r_02", nil, []int{1, 2, 30, 40}}}
	if got := h.storedPlaces(id); !reflect.DeepEqual(got, stored) {
		t.Errorf("the columns for one place have %+v, want %+v", got, stored)
	}
}
