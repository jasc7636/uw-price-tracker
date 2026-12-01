package app_test

import (
	"context"
	"encoding/json"
	"log/slog"
	"maps"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"uncharted-waters/server/internal/app"
	"uncharted-waters/server/internal/dbtest"
)

// startWithRules starts a server with a rules file of the given content and
// returns the error.
func startWithRules(t *testing.T, content string) error {
	t.Helper()
	path := filepath.Join(t.TempDir(), "rules.json")
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	vars := map[string]string{
		"DATABASE_URL":       dbtest.New(t),
		"DOMAIN":             "uw.example",
		"MEMBER_TOKEN_KEY":   testMemberTokenKey,
		"MEDIA_DIR":          t.TempDir(),
		"WORKER_DB_PASSWORD": testWorkerPassword,
		"RULES_FILE":         path,
	}
	cfg, err := app.LoadConfig(func(key string) string { return vars[key] })
	if err != nil {
		t.Fatalf("config: %v", err)
	}
	a, err := app.New(context.Background(), cfg, slog.New(slog.DiscardHandler))
	if err == nil {
		a.Close()
	}
	return err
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
		"good listed twice":   sharedRules(t, map[string]any{"items": []any{dye, dye}}),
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
