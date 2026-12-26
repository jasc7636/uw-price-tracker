package app_test

import (
	"bufio"
	"encoding/json"
	"strings"
	"testing"
)

// A token that was never issued.
const madeUpToken = "uwa_madeUpTokenThatWasNeverIssued0000000000000"

// requestsWithTokens gives the tokens of an alliance, and madeUpToken, in every
// way a request can hold one.
func requestsWithTokens(admin, member string) []request {
	return []request{
		{method: "GET", path: "/alliances?token=" + admin + "&format=json"},
		{method: "GET", path: "/alliances?format=json&%74oken=" + admin},
		{method: "GET", path: "/alliances", bearer: member},
		{method: "GET", path: "/alliances?token=" + madeUpToken},
		{method: "GET", path: "/alliances?token=" + member, bearer: admin},
		{method: "DELETE", path: "/alliances?token=" + member},
		{method: "GET", path: "/prices?token=" + member},
		{method: "GET", path: "/nothing-here?token=" + member},
		{method: "POST", path: "/alliances?token=" + admin, body: map[string]string{"name": "x"}},
	}
}

// Every request is logged, and no token ends up in the log: not from the
// query string, not from the Authorization header.
func TestTheAccessLogNeverContainsTokens(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	admin, member := a.adminToken(), a.memberToken()

	requests := requestsWithTokens(admin, member)
	for _, req := range requests {
		h.do(req)
	}

	logs := h.logs.String()
	for _, token := range []string{admin, member, madeUpToken} {
		if strings.Contains(logs, token[4:]) {
			t.Errorf("the log contains a token:\n%s", logs)
		}
	}

	var accessLines int
	scanner := bufio.NewScanner(strings.NewReader(logs))
	for scanner.Scan() {
		var line struct {
			Msg    string `json:"msg"`
			Method string `json:"method"`
			Path   string `json:"path"`
			Status int    `json:"status"`
		}
		if err := json.Unmarshal(scanner.Bytes(), &line); err != nil {
			t.Fatalf("log line is not JSON: %s", scanner.Text())
		}
		if line.Msg == "request" && line.Method != "" && line.Path != "" && line.Status != 0 {
			accessLines++
		}
	}
	// The alliance created at the start is logged too.
	if want := len(requests) + 1; accessLines != want {
		t.Errorf("%d access log lines, want %d:\n%s", accessLines, want, logs)
	}
}
