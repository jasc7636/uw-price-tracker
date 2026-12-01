package app_test

import (
	"encoding/hex"
	"net/http"
	"reflect"
	"regexp"
	"strings"
	"testing"
	"time"
)

var (
	ulidPattern       = regexp.MustCompile(`^[0-9A-HJKMNP-TV-Z]{26}$`)
	memberLinkPattern = regexp.MustCompile(`^https://uw\.example/#uwm_[A-Za-z0-9_-]{43}$`)
	adminLinkPattern  = regexp.MustCompile(`^https://uw\.example/#uwa_[A-Za-z0-9_-]{43}$`)
)

func TestCreatingAnAllianceReturnsMemberAndAdminLinks(t *testing.T) {
	h := newHarness(t)

	r := h.do(request{method: "POST", path: "/alliances", body: map[string]string{"name": "Northern Traders"}})

	if r.status != http.StatusCreated {
		t.Fatalf("status = %d, want 201; body %s", r.status, r.body)
	}
	var a createdAlliance
	r.json(t, &a)
	if !ulidPattern.MatchString(a.ID) {
		t.Errorf("id = %q, want a ULID", a.ID)
	}
	if a.Name != "Northern Traders" {
		t.Errorf("name = %q, want Northern Traders", a.Name)
	}
	if created, err := time.Parse(time.RFC3339, a.CreatedAt); err != nil || time.Since(created) > time.Minute {
		t.Errorf("created_at = %q, want the current time", a.CreatedAt)
	}
	if !memberLinkPattern.MatchString(a.MemberURL) {
		t.Errorf("member_url = %q, want https://uw.example/#uwm_<43 chars>", a.MemberURL)
	}
	if !adminLinkPattern.MatchString(a.AdminURL) {
		t.Errorf("admin_url = %q, want https://uw.example/#uwa_<43 chars>", a.AdminURL)
	}
}

// alliance is the response of GET /alliances.
type alliance struct {
	ID        string         `json:"id"`
	Name      string         `json:"name"`
	CreatedAt string         `json:"created_at"`
	Role      string         `json:"role"`
	MemberURL string         `json:"member_url"`
	Stats     map[string]any `json:"stats"`
}

func TestBothLinksOpenTheAllianceWithTheirRole(t *testing.T) {
	h := newHarness(t)
	created := h.createAlliance("Northern Traders")
	h.createAlliance("Someone Else")

	for _, tc := range []struct {
		token string
		role  string
	}{
		{created.memberToken(), "member"},
		{created.adminToken(), "admin"},
	} {
		t.Run(tc.role, func(t *testing.T) {
			r := h.do(request{method: "GET", path: "/alliances", bearer: tc.token})

			if r.status != http.StatusOK {
				t.Fatalf("status = %d, want 200; body %s", r.status, r.body)
			}
			var a alliance
			r.json(t, &a)
			if a.ID != created.ID || a.Name != "Northern Traders" || a.CreatedAt != created.CreatedAt {
				t.Errorf("alliance = %+v, want id %s, name Northern Traders, created_at %s",
					a, created.ID, created.CreatedAt)
			}
			if a.Role != tc.role {
				t.Errorf("role = %q, want %q", a.Role, tc.role)
			}
			if a.MemberURL != created.MemberURL {
				t.Errorf("member_url = %q, want the link from creation %q", a.MemberURL, created.MemberURL)
			}
			wantStats := map[string]any{
				"cities_with_prices": 0.0, "prices": 0.0, "conflicts": 0.0,
				"observations": 0.0, "observations_processing": 0.0, "last_upload_at": nil,
			}
			if !reflect.DeepEqual(a.Stats, wantStats) {
				t.Errorf("stats = %v, want %v", a.Stats, wantStats)
			}
		})
	}
}

func TestAnAllianceNeedsANameOf1To64Characters(t *testing.T) {
	h := newHarness(t)

	for name, body := range map[string]any{
		"empty":    map[string]string{"name": ""},
		"blank":    map[string]string{"name": "   "},
		"missing":  map[string]string{},
		"65 chars": map[string]string{"name": strings.Repeat("ä", 65)},
	} {
		t.Run(name, func(t *testing.T) {
			p := wantProblem(t, h.do(request{method: "POST", path: "/alliances", body: body}), http.StatusUnprocessableEntity)
			if len(p.Errors) != 1 || p.Errors[0].Pointer != "/name" {
				t.Errorf("errors = %+v, want one pointing at /name", p.Errors)
			}
		})
	}

	t.Run("64 chars", func(t *testing.T) {
		a := h.createAlliance(strings.Repeat("ä", 64))
		if a.Name != strings.Repeat("ä", 64) {
			t.Errorf("name = %q", a.Name)
		}
	})
}

func TestAMalformedBodyIsABadRequest(t *testing.T) {
	h := newHarness(t)

	for name, body := range map[string]string{
		"not JSON":       "name=Northern",
		"wrong type":     `{"name": 42}`,
		"truncated JSON": `{"name": "Nor`,
	} {
		t.Run(name, func(t *testing.T) {
			wantProblem(t, h.do(request{method: "POST", path: "/alliances", body: body}), http.StatusBadRequest)
		})
	}
}

// The database never holds a token in plain text: the admin token is stored
// as a hash, the member token as a hash and encrypted.
func TestTokensAreNotStoredInPlainText(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")

	dump := h.dumpDatabase()

	for _, token := range []string{a.memberToken(), a.adminToken()} {
		for _, form := range []string{token, token[4:], hex.EncodeToString([]byte(token)), hex.EncodeToString([]byte(token[4:]))} {
			if strings.Contains(dump, form) {
				t.Errorf("the database contains token %s in plain text", token[:4]+"…")
			}
		}
	}
	if !strings.Contains(dump, a.ID) {
		t.Fatalf("the dump doesn't contain the alliance; is it dumping the right database?")
	}
}

func TestAlliancesSurviveARestart(t *testing.T) {
	first := newHarness(t)
	a := first.createAlliance("Northern Traders")

	// The second server runs the migrations again on the same database.
	second := startServer(t, first.dbURL)
	r := second.do(request{method: "GET", path: "/alliances", bearer: a.memberToken()})

	if r.status != http.StatusOK {
		t.Fatalf("status = %d, want 200; body %s", r.status, r.body)
	}
	var got alliance
	r.json(t, &got)
	if got.ID != a.ID || got.MemberURL != a.MemberURL {
		t.Errorf("alliance = %+v, want id %s and member_url %s", got, a.ID, a.MemberURL)
	}
}
