package app_test

import (
	"bytes"
	"net/http"
	"net/url"
	"testing"
)

func TestTheTokenCanBeAQueryParameter(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")

	r := h.do(request{method: "GET", path: "/alliances?token=" + url.QueryEscape(a.adminToken())})

	if r.status != http.StatusOK {
		t.Fatalf("status = %d, want 200; body %s", r.status, r.body)
	}
	var got alliance
	r.json(t, &got)
	if got.ID != a.ID || got.Role != "admin" {
		t.Errorf("alliance = %+v, want id %s with role admin", got, a.ID)
	}
}

func TestTheSameTokenInHeaderAndQueryIsAccepted(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")

	r := h.do(request{method: "GET", path: "/alliances?token=" + a.memberToken(), bearer: a.memberToken()})

	if r.status != http.StatusOK {
		t.Fatalf("status = %d, want 200; body %s", r.status, r.body)
	}
}

func TestDifferentTokensInHeaderAndQueryAreABadRequest(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	other := h.createAlliance("Southern Traders")

	for name, req := range map[string]request{
		"two valid tokens":  {method: "GET", path: "/alliances?token=" + other.memberToken(), bearer: a.memberToken()},
		"member and admin":  {method: "GET", path: "/alliances?token=" + a.adminToken(), bearer: a.memberToken()},
		"valid and unknown": {method: "GET", path: "/alliances?token=uwm_unknown", bearer: a.memberToken()},
		"two query tokens":  {method: "GET", path: "/alliances?token=" + a.memberToken() + "&token=" + a.adminToken()},
	} {
		t.Run(name, func(t *testing.T) {
			wantProblem(t, h.do(req), http.StatusBadRequest)
		})
	}
}

func TestMissingAndUnknownTokensGetTheSame401(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	// A token of the right shape that was never issued.
	unknown := "uwa_" + a.adminToken()[4:len(a.adminToken())-1] + "x"
	if unknown == a.adminToken() {
		unknown = "uwa_" + a.adminToken()[4:len(a.adminToken())-1] + "y"
	}

	cases := map[string]request{
		"no token":            {method: "GET", path: "/alliances"},
		"unknown admin token": {method: "GET", path: "/alliances", bearer: unknown},
		"unknown query token": {method: "GET", path: "/alliances?token=uwm_nope"},
		"no prefix":           {method: "GET", path: "/alliances", bearer: a.adminToken()[4:]},
		"edit-shaped token":   {method: "GET", path: "/alliances", bearer: "uwe_" + a.adminToken()[4:]},
		"empty query token":   {method: "GET", path: "/alliances?token="},
		"other scheme": {method: "GET", path: "/alliances",
			header: http.Header{"Authorization": {"Basic " + a.adminToken()}}},
	}
	var first response
	for name, req := range cases {
		t.Run(name, func(t *testing.T) {
			r := h.do(req)
			wantProblem(t, r, http.StatusUnauthorized)
			if first.status == 0 {
				first = r
				return
			}
			if !bytes.Equal(r.body, first.body) || !equalHeaders(r.header, first.header) {
				t.Errorf("401 differs:\n%s %v\n%s %v", r.body, r.header, first.body, first.header)
			}
		})
	}
}

func TestAValidTokenWithoutTheRoleIsForbidden(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")

	// Deleting the alliance and rotating its links need the admin token.
	for _, req := range []request{
		{method: "DELETE", path: "/alliances", bearer: a.memberToken()},
		{method: "POST", path: "/alliances/links:rotate", bearer: a.memberToken()},
	} {
		t.Run(req.method+" "+req.path, func(t *testing.T) {
			wantProblem(t, h.do(req), http.StatusForbidden)
		})
	}
}

func TestOperationsNotBuiltYetAnswerNotImplemented(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")

	r := h.do(request{method: "GET", path: "/routes?capacity=100", bearer: a.memberToken()})

	wantProblem(t, r, http.StatusNotImplemented)
}

func TestUnknownRoutesAreProblems(t *testing.T) {
	h := newHarness(t)

	wantProblem(t, h.do(request{method: "GET", path: "/nothing-here"}), http.StatusNotFound)
	r := h.do(request{method: "PUT", path: "/alliances"})
	wantProblem(t, r, http.StatusMethodNotAllowed)
	if r.header.Get("Allow") == "" {
		t.Errorf("405 without an Allow header")
	}
}

func equalHeaders(a, b http.Header) bool {
	for _, k := range []string{"Content-Type", "WWW-Authenticate"} {
		if a.Get(k) != b.Get(k) {
			return false
		}
	}
	return true
}
