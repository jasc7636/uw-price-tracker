package rules

import (
	"bytes"
	"os"
	"testing"
)

// The server's copies of the rules file and its schema are the shared ones.
// After changing a shared file, copy it to internal/rules/.
func TestTheBundledRulesAreTheSharedOnes(t *testing.T) {
	for name, bundled := range map[string][]byte{"rules.json": bundledRules, "rules.schema.json": bundledSchema} {
		shared, err := os.ReadFile("../../../rules/" + name)
		if err != nil {
			t.Fatalf("reading the shared %s: %v", name, err)
		}
		if !bytes.Equal(bytes.ReplaceAll(shared, []byte("\r\n"), []byte("\n")),
			bytes.ReplaceAll(bundled, []byte("\r\n"), []byte("\n"))) {
			t.Errorf("internal/rules/%s differs from rules/%s; copy the shared file", name, name)
		}
	}
}
