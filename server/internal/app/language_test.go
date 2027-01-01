package app_test

import "testing"

// languages returns the observation's language as the list and the details
// have it, "" for null.
func (h *harness) languages(token, id string) [2]string {
	h.t.Helper()
	r := h.do(request{method: "GET", path: "/observations?id=" + id, bearer: token})
	var list struct {
		Observations []observation `json:"observations"`
	}
	r.json(h.t, &list)
	if r.status != 200 || len(list.Observations) != 1 {
		h.t.Fatalf("listing %s: status %d, body %s", id, r.status, r.body)
	}
	var out [2]string
	for i, language := range []*string{list.Observations[0].Language, h.getObservation(token, id).Language} {
		if language != nil {
			out[i] = *language
		}
	}
	return out
}

var (
	inEnglish       = [2]string{"en", "en"}
	withoutLanguage = [2]string{"", ""}
)

func TestAnObservationHasTheLanguageOfItsResultDocument(t *testing.T) {
	h := newHarness(t)
	token := h.createAlliance("Northern Traders").memberToken()

	english, editToken := h.processEditable(token, resultDoc(ocrReading("Seville", "Tobacco", 440, 88, 120, 0.95)))
	unknown := h.process(token, resultDoc())
	waiting := h.uploadOne(token, pngFile("waiting.png"))

	for name, c := range map[string]struct {
		id   string
		want [2]string
	}{
		"read in English":      {english, inEnglish},
		"without known screen": {unknown, withoutLanguage},
		"waiting":              {waiting, withoutLanguage},
	} {
		if got := h.languages(token, c.id); got != c.want {
			t.Errorf("%s: language %q in the list and the details, want %q", name, got, c.want)
		}
	}

	edited := h.mustPatch(editToken, english, map[string]any{"readings": []any{map[string]any{"id": "r_01", "stock": 0}}})
	if edited.Language == nil || *edited.Language != "en" {
		t.Errorf("language after an edit = %v, want it unchanged", edited.Language)
	}
}

// After going back to the version before, its server stores its own schema,
// and its workers' documents have no language.
func TestADocumentOfAVersionWithoutLanguagesIsStoredWithoutOne(t *testing.T) {
	h := newHarness(t)
	token := h.createAlliance("Northern Traders").memberToken()
	h.execAsOwner(`UPDATE json_schemas
		SET schema = jsonb_set(schema, '{required}', (schema -> 'required') - 'language') #- '{properties,language}'
		WHERE name = 'result-document'`)
	id := h.uploadOne(token, pngFile("a.png"))
	w := h.worker()
	doc := resultDoc(ocrReading("Seville", "Tobacco", 440, 88, 120, 0.95))
	delete(doc, "language")

	done, err := w.completeUnchecked(w.mustClaim(), doc)
	if err != nil || !done {
		t.Fatalf("complete_job = %v, %v; want the document stored", done, err)
	}

	if got := h.languages(token, id); got != withoutLanguage {
		t.Errorf("language %q in the list and the details, want none", got)
	}
	if n := len(h.getObservation(token, id).Readings); n != 1 {
		t.Errorf("%d readings, want the document's one", n)
	}
}

func TestUploadsFromBeforeTheLanguageAreEnglishIfAScreenWasRecognised(t *testing.T) {
	h := newHarness(t)
	token := h.createAlliance("Northern Traders").memberToken()
	w := h.worker()
	doc := func(screens ...any) map[string]any {
		d := resultDoc()
		d["screens"] = append([]any{}, screens...)
		return d
	}
	type upload struct {
		name, id string
		want     [2]string
	}
	var uploads []upload
	for _, c := range []struct {
		name string
		doc  map[string]any
		want [2]string
	}{
		{"purchase tab", doc("purchase"), inEnglish},
		{"sell tab", doc("sell"), inEnglish},
		{"popup, after an unknown screen", doc("unknown", "products_info"), inEnglish},
		{"unknown screen", doc("unknown"), withoutLanguage},
		{"no still moment", doc(), withoutLanguage},
	} {
		id := h.uploadOne(token, pngFile("a.png"))
		w.complete(w.mustClaim(), c.doc)
		uploads = append(uploads, upload{c.name, id, c.want})
	}
	failed := h.uploadOne(token, pngFile("b.png"))
	w.fail(w.mustClaim(), "The file can't be read as an image.")
	waiting := h.uploadOne(token, pngFile("c.png"))
	uploads = append(uploads, upload{"failed", failed, withoutLanguage}, upload{"waiting", waiting, withoutLanguage})
	// The database as it was before the migration.
	h.execAsOwner("ALTER TABLE observations DROP COLUMN language")
	h.execAsOwner("DELETE FROM schema_migrations WHERE version = '0014_language'")

	updated := startServer(t, h.dbURL)

	for _, u := range uploads {
		if got := updated.languages(token, u.id); got != u.want {
			t.Errorf("%s: language %q in the list and the details, want %q", u.name, got, u.want)
		}
	}
}
