package app_test

import (
	"encoding/json"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// startWithRules starts a server with a rules file of the given content and
// returns the error.
func startWithRules(t *testing.T, content string) error {
	t.Helper()
	path := filepath.Join(t.TempDir(), "rules.json")
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	return tryStart(t, "RULES_FILE", path)
}

// sharedRules returns the shared rules file with top-level keys replaced.
func sharedRules(t *testing.T, changes map[string]any) string {
	t.Helper()
	data, err := os.ReadFile("../../../rules/rules.json")
	if err != nil {
		t.Fatal(err)
	}
	var doc map[string]any
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatal(err)
	}
	maps.Copy(doc, changes)
	out, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	return string(out)
}

// englishAndGerman returns these two languages of the shared rules file, in this order.
func englishAndGerman(t *testing.T) []map[string]any {
	t.Helper()
	var doc struct {
		Languages []map[string]any `json:"languages"`
	}
	if err := json.Unmarshal([]byte(sharedRules(t, nil)), &doc); err != nil {
		t.Fatal(err)
	}
	var languages []map[string]any
	for _, code := range []string{"en", "de"} {
		i := slices.IndexFunc(doc.Languages, func(language map[string]any) bool { return language["code"] == code })
		if i < 0 {
			t.Fatalf("no language %q in the shared rules file", code)
		}
		languages = append(languages, doc.Languages[i])
	}
	return languages
}

// unknownPorcelainRules writes the shared rules file with Porcelain's weight
// and base price unknown (null) and returns its path.
func unknownPorcelainRules(t *testing.T) string {
	t.Helper()
	data, err := os.ReadFile("../../../rules/rules.json")
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Items []map[string]any `json:"items"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatal(err)
	}
	for _, item := range doc.Items {
		if item["name"] == "Porcelain" {
			item["weight"], item["base_price"] = nil, nil
		}
	}
	path := filepath.Join(t.TempDir(), "rules.json")
	if err := os.WriteFile(path, []byte(sharedRules(t, map[string]any{"items": doc.Items})), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestTheServerRefusesARulesFileThatViolatesItsSchema(t *testing.T) {
	dye := map[string]any{"name": "Dye", "weight": 20, "base_price": 300}
	for name, content := range map[string]string{
		"not JSON":            "{",
		"misspelt key":        sharedRules(t, map[string]any{"price_pct": map[string]any{"min": 85, "maks": 110}}),
		"unknown price check": sharedRules(t, map[string]any{"price_check": "tolerance"}),
		"good listed twice":   sharedRules(t, map[string]any{"items": []any{dye, dye}, "languages": englishAndGerman(t)[:1]}),
		"no languages":        sharedRules(t, map[string]any{"languages": []any{}}),
		"range the wrong way": sharedRules(t, map[string]any{"stock": map[string]any{"min": 10, "max": 1}}),
	} {
		t.Run(name, func(t *testing.T) {
			if err := startWithRules(t, content); err == nil || !strings.Contains(err.Error(), "rules file") {
				t.Errorf("starting: %v, want an error about the rules file", err)
			}
		})
	}
	if err := startWithRules(t, sharedRules(t, nil)); err != nil {
		t.Errorf("starting with the shared rules file: %v", err)
	}
}

func TestTheServerRefusesARulesFileWithWrongNamesInALanguage(t *testing.T) {
	// german returns the languages with a name in German changed, or removed if shown is nil.
	german := func(kind, name string, shown any) []map[string]any {
		languages := englishAndGerman(t)
		names := languages[1][kind].(map[string]any)
		if names[name] = shown; shown == nil {
			delete(names, name)
		}
		return languages
	}
	withoutItems := englishAndGerman(t)
	delete(withoutItems[1], "items")
	named := englishAndGerman(t)
	named[0]["cities"] = named[1]["cities"]
	twice := append(englishAndGerman(t), englishAndGerman(t)[1])

	for name, tc := range map[string]struct {
		languages []map[string]any
		want      string
	}{
		"city missing":          {german("cities", "Hamburg", nil), `languages[1].cities: German has no name for "Hamburg"`},
		"good missing":          {german("items", "Agate", nil), `languages[1].items: German has no name for "Agate"`},
		"unknown city":          {german("cities", "Atlantis", "Atlantis"), `languages[1].cities: German has a name for "Atlantis", which isn't in cities`},
		"unknown good":          {german("items", "Rum", "Rum"), `languages[1].items: German has a name for "Rum", which isn't in items`},
		"same name":             {german("items", "Gold", "Perlen"), `languages[1].items: "Gold" and "Pearls" have the same name in German: "Perlen" and "Perlen"`},
		"same but for accents":  {german("items", "Gold", "pérlen"), `languages[1].items: "Gold" and "Pearls" have the same name in German: "pérlen" and "Perlen"`},
		"same but for a stroke": {german("cities", "Edo", "Łondon"), `languages[1].cities: "London" and "Edo" have the same name in German: "London" and "Łondon"`},
		"no goods":              {withoutItems, `missing property 'items'`},
		"English with names":    {named, `languages[0].cities: English has no names of its own, they are in cities`},
		"language listed twice": {twice, `languages: the code "de" is listed twice`},
	} {
		t.Run(name, func(t *testing.T) {
			err := startWithRules(t, sharedRules(t, map[string]any{"languages": tc.languages}))
			if err == nil || !strings.Contains(err.Error(), "rules file") || !strings.Contains(err.Error(), tc.want) {
				t.Errorf("starting: %v, want an error with %q", err, tc.want)
			}
		})
	}
}

func TestEditsAreCheckedAgainstTheConfiguredRulesFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "rules.json")
	wide := sharedRules(t, map[string]any{"price_pct": map[string]any{"min": 50, "max": 150}})
	if err := os.WriteFile(path, []byte(wide), 0o600); err != nil {
		t.Fatal(err)
	}
	h := newHarness(t, "RULES_FILE", path)
	a := h.createAlliance("Northern Traders")
	id, editToken := h.processEditable(a.memberToken(), resultDoc(ocrReading("Seville", "Tobacco", 440, 88, 120, 0.95)))

	// 130 % is implausible by the shared file, plausible by this one.
	o := h.mustPatch(editToken, id, map[string]any{"readings": []any{
		map[string]any{"id": "r_01", "price": 650, "price_pct": 130},
	}})

	if r := o.readingByID("r_01"); r.PricePct.Value != 130.0 {
		t.Errorf("percentage = %v, want 130", r.PricePct.Value)
	}
}
