package app_test

import (
	"context"
	"slices"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

func TestACompletedJobMakesTheObservationDoneWithItsReadings(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id := h.uploadOne(a.memberToken(), pngFile("Screenshot_20261130-121500.png"))
	w := h.worker()

	job := w.mustClaim()
	if job.ObservationID != id || job.MediaPath != a.ID+"/"+id+".png" || job.Attempt != 1 {
		t.Fatalf("claimed %+v, want attempt 1 of observation %s at %s/%s.png", job, id, a.ID, id)
	}
	if got := h.getObservation(a.memberToken(), id).Status; got != "processing" {
		t.Errorf("status after claim = %s, want processing", got)
	}

	noCity := rejectedReading(ocrReading("Seville", "Pearls", 712, 95, 0, 0.9), "city_unmatched")
	noCity["city"] = map[string]any{"value": nil, "raw": "S#V1", "confidence": 0.31, "engine": "tessdata_fast"}
	doc := resultDoc(ocrReading("Seville", "Tobacco", 412, 88, 45812, 0.95), noCity)
	if !w.complete(job, doc) {
		t.Fatal("complete_job returned false for the claimed job")
	}

	o := h.getObservation(a.memberToken(), id)
	if o.Status != "done" || o.ProcessingMs == nil || *o.ProcessingMs != 240 || o.Error != nil {
		t.Errorf("status %s, processing_ms %v, error %v; want done after 240 ms", o.Status, o.ProcessingMs, o.Error)
	}
	if len(o.Screens) != 1 || o.Screens[0] != "purchase" || len(o.Cities) != 1 || o.Cities[0] != "Seville" {
		t.Errorf("screens %v, cities %v; want [purchase], [Seville]", o.Screens, o.Cities)
	}
	if len(o.Readings) != 2 {
		t.Fatalf("readings = %+v, want 2", o.Readings)
	}
	good, bad := o.Readings[0], o.Readings[1]
	if good.ID == bad.ID || good.Status != "current" || good.Reason != nil ||
		good.City.Value != "Seville" || *good.City.Raw != "SEVILLE" || *good.City.Engine != "tessdata_fast" ||
		good.Item.Value != "Tobacco" || good.Price.Value != 412.0 || *good.Price.Raw != "412 88%" ||
		good.PricePct.Value != 88.0 || good.Stock.Value != 45812.0 || *good.Screen != "purchase" ||
		len(good.Locations) != 1 || len(good.Locations[0].Bbox) != 4 || good.Locations[0].FrameMs != nil ||
		!good.Locations[0].Matches {
		t.Errorf("first reading = %+v, want the current Seville Tobacco reading as completed", good)
	}
	if bad.Status != "rejected" || bad.Reason == nil || *bad.Reason != "city_unmatched" ||
		bad.City.Value != nil || *bad.City.Raw != "S#V1" {
		t.Errorf("second reading = %+v, want rejected as city_unmatched with its raw city", bad)
	}
	if s := o.Summary; s.Readings != 2 || s.Current != 1 || s.Rejected != 1 || s.Conflict != 0 || s.Expired != 0 {
		t.Errorf("summary = %+v, want 2 readings: 1 current, 1 rejected", s)
	}
	if _, ok := w.claim(); ok {
		t.Error("the completed job can still be claimed")
	}
}

func TestCompleteJobRejectsADocumentThatDoesNotMatchTheSchema(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id := h.uploadOne(a.memberToken(), pngFile("shot.png"))
	w := h.worker()
	job := w.mustClaim()

	valid := func() map[string]any { return resultDoc(ocrReading("Seville", "Tobacco", 412, 88, 45812, 0.95)) }
	firstReading := func(doc map[string]any) map[string]any { return doc["readings"].([]map[string]any)[0] }
	cases := map[string]func(doc map[string]any){
		"missing processing_ms":     func(d map[string]any) { delete(d, "processing_ms") },
		"missing language":          func(d map[string]any) { delete(d, "language") },
		"language as a number":      func(d map[string]any) { d["language"] = 1 },
		"negative processing_ms":    func(d map[string]any) { d["processing_ms"] = -1 },
		"fractional processing_ms":  func(d map[string]any) { d["processing_ms"] = 1.5 },
		"unknown top-level field":   func(d map[string]any) { d["job_id"] = 7 },
		"unknown screen":            func(d map[string]any) { d["screens"] = []any{"inventory"} },
		"repeated city":             func(d map[string]any) { d["cities"] = []any{"Seville", "Seville"} },
		"warnings not strings":      func(d map[string]any) { d["warnings"] = []any{3} },
		"readings not an array":     func(d map[string]any) { d["readings"] = map[string]any{} },
		"reading without stock":     func(d map[string]any) { delete(firstReading(d), "stock") },
		"rejected without a reason": func(d map[string]any) { firstReading(d)["rejected"] = true },
		"reason but not rejected":   func(d map[string]any) { firstReading(d)["reason"] = "no_price" },
		"unknown reason": func(d map[string]any) {
			firstReading(d)["rejected"] = true
			firstReading(d)["reason"] = "blurry"
		},
		"confidence above 1": func(d map[string]any) { firstReading(d)["price"].(map[string]any)["confidence"] = 1.2 },
		"price as a string":  func(d map[string]any) { firstReading(d)["price"].(map[string]any)["value"] = "412" },
		"empty engine":       func(d map[string]any) { firstReading(d)["item"].(map[string]any)["engine"] = "" },
		"empty city name":    func(d map[string]any) { firstReading(d)["city"].(map[string]any)["value"] = "" },
		"bbox with 3 numbers": func(d map[string]any) {
			firstReading(d)["locations"] = []any{map[string]any{"frame_ms": nil, "bbox": []any{1, 2, 3}, "matches": true}}
		},
		"bbox negative": func(d map[string]any) {
			firstReading(d)["locations"] = []any{map[string]any{"frame_ms": nil, "bbox": []any{-1, 2, 3, 4}, "matches": true}}
		},
		"reading without places": func(d map[string]any) { firstReading(d)["locations"] = []any{} },
		"reading without a matching place": func(d map[string]any) {
			firstReading(d)["locations"] = []any{place(0, false), place(4200, false)}
		},
		"place that doesn't say whether it matches": func(d map[string]any) {
			firstReading(d)["locations"] = []any{place(0, true), map[string]any{"frame_ms": 4200, "bbox": []any{1, 2, 3, 4}}}
		},
		"reading in the form of an earlier worker": func(d map[string]any) {
			delete(firstReading(d), "locations")
			firstReading(d)["location"] = map[string]any{"frame_ms": nil, "bbox": []any{1, 2, 3, 4}}
		},
		"unread sold-out stock with a confidence": func(d map[string]any) {
			firstReading(d)["stock"] = map[string]any{"value": 0, "raw": nil, "confidence": 0.5, "engine": nil}
		},
		"unread stock that isn't 0": func(d map[string]any) {
			firstReading(d)["stock"] = map[string]any{"value": 12, "raw": nil, "confidence": nil, "engine": nil}
		},
		"not an object": nil,
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			var doc any = []any{"not", "an", "object"}
			if mutate != nil {
				d := valid()
				mutate(d)
				doc = d
			}
			if validateResultDocument(doc) == nil {
				t.Fatalf("bad test case: the shared schema accepts the document")
			}

			done, err := w.completeUnchecked(job, doc)

			if err == nil || sqlState(err) != "22023" {
				t.Fatalf("complete_job = %v, %v; want an invalid_parameter_value error", done, err)
			}
		})
	}

	if o := h.getObservation(a.memberToken(), id); o.Status != "processing" || len(o.Readings) != 0 {
		t.Errorf("after the rejected documents: status %s with %d readings, want processing without readings",
			o.Status, len(o.Readings))
	}
	if !w.complete(job, valid()) {
		t.Error("the job can't be completed with a valid document after the rejected ones")
	}
}

func TestTheWorkerRoleMayOnlyExecuteTheQueueFunctions(t *testing.T) {
	h := newHarness(t)
	h.createAlliance("Northern Traders")
	w := h.worker()
	ctx := context.Background()

	// Every function and table of the server's schema, as the worker sees it.
	rows, err := w.conn.Query(ctx, `
		SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
		WHERE n.nspname = 'public' AND has_function_privilege(p.oid, 'EXECUTE')
		ORDER BY 1`)
	if err != nil {
		t.Fatal(err)
	}
	functions, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"claim_job", "complete_job", "extend_job", "fail_job"}; !slices.Equal(functions, want) {
		t.Errorf("the worker may execute %v, want only %v", functions, want)
	}

	for _, stmt := range []string{
		"SELECT * FROM alliances",
		"SELECT * FROM observations",
		"SELECT * FROM jobs",
		"DELETE FROM readings",
		"UPDATE json_schemas SET schema = 'true'",
		"SELECT * FROM jsonschema_errors('true', 'null', 'true', '')",
	} {
		if _, err := w.conn.Exec(ctx, stmt); sqlState(err) != "42501" {
			t.Errorf("%s as the worker: %v, want permission denied", stmt, err)
		}
	}
}

func TestUploadsWakeWaitingWorkers(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	w := h.worker()
	ctx := context.Background()
	if _, err := w.conn.Exec(ctx, "LISTEN uw_jobs"); err != nil {
		t.Fatal(err)
	}

	h.uploadOne(a.memberToken(), pngFile("shot.png"))

	waitCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if _, err := w.conn.WaitForNotification(waitCtx); err != nil {
		t.Fatalf("no notification on uw_jobs after an upload: %v", err)
	}
	if _, ok := w.claim(); !ok {
		t.Error("the worker was woken but finds no job")
	}
}

func TestAFailedJobLeavesTheObservationFailedWithItsError(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id := h.uploadOne(a.memberToken(), pngFile("shot.png"))
	w := h.worker()
	job := w.mustClaim()

	if !w.fail(job, "cannot decode image") {
		t.Fatal("fail_job returned false for the claimed job")
	}

	o := h.getObservation(a.memberToken(), id)
	if o.Status != "failed" || o.Error == nil || *o.Error != "cannot decode image" || len(o.Readings) != 0 {
		t.Errorf("observation = %+v, want failed with the error message", o)
	}
	if _, ok := w.claim(); ok {
		t.Error("the failed job can still be claimed")
	}
	if w.complete(job, resultDoc()) {
		t.Error("complete_job after fail_job returned true")
	}
}
