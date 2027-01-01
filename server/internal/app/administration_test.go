package app_test

import (
	"errors"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"
)

// allianceLinks is the response of POST /alliances/links:rotate.
type allianceLinks struct {
	MemberURL string `json:"member_url"`
	AdminURL  string `json:"admin_url"`
}

func (h *harness) rotate(adminToken string) response {
	h.t.Helper()
	return h.do(request{method: "POST", path: "/alliances/links:rotate", bearer: adminToken})
}

// wantRole checks that token opens the alliance with role.
func (h *harness) wantRole(token, allianceID, role string) alliance {
	h.t.Helper()
	r := h.do(request{method: "GET", path: "/alliances", bearer: token})
	if r.status != http.StatusOK {
		h.t.Fatalf("GET /alliances with the %s token: status %d, body %s", role, r.status, r.body)
	}
	var a alliance
	r.json(h.t, &a)
	if a.ID != allianceID || a.Role != role {
		h.t.Fatalf("GET /alliances = id %s, role %s; want %s, %s", a.ID, a.Role, allianceID, role)
	}
	return a
}

// wantUnknown checks that token gets the same 401 as a made-up token.
func (h *harness) wantUnknown(token string, req request) {
	h.t.Helper()
	req.bearer = token
	got := wantProblem(h.t, h.do(req), http.StatusUnauthorized)
	req.bearer = token[:4] + "made-up"
	madeUp := wantProblem(h.t, h.do(req), http.StatusUnauthorized)
	if !reflect.DeepEqual(got, madeUp) {
		h.t.Errorf("%s %s with an old token: %+v, want the same 401 as a made-up token: %+v",
			req.method, req.path, got, madeUp)
	}
}

func TestRotatingReplacesBothLinks(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	other := h.createAlliance("Someone Else")
	id, editToken := h.processEditable(a.memberToken(), resultDoc(ocrReading("Seville", "Tobacco", 440, 88, 120, 0.95)))
	pricesBefore := h.prices(a.memberToken(), "")

	r := h.rotate(a.adminToken())

	if r.status != http.StatusOK {
		t.Fatalf("status = %d, want 200; body %s", r.status, r.body)
	}
	var links allianceLinks
	r.json(t, &links)
	if !memberLinkPattern.MatchString(links.MemberURL) || !adminLinkPattern.MatchString(links.AdminURL) {
		t.Fatalf("links = %+v, want a member and an admin link", links)
	}
	if links.MemberURL == a.MemberURL || links.AdminURL == a.AdminURL {
		t.Fatalf("links = %+v, want new links, not the old ones %s, %s", links, a.MemberURL, a.AdminURL)
	}
	rotated := createdAlliance{ID: a.ID, MemberURL: links.MemberURL, AdminURL: links.AdminURL}

	t.Run("the old links stop working", func(t *testing.T) {
		h.wantUnknown(a.memberToken(), request{method: "GET", path: "/alliances"})
		h.wantUnknown(a.adminToken(), request{method: "GET", path: "/alliances"})
		h.wantUnknown(a.adminToken(), request{method: "POST", path: "/alliances/links:rotate"})
	})
	t.Run("the new links work", func(t *testing.T) {
		got := h.wantRole(rotated.memberToken(), a.ID, "member")
		if got.MemberURL != links.MemberURL {
			t.Errorf("member_url = %s, want the new link %s", got.MemberURL, links.MemberURL)
		}
		h.wantRole(rotated.adminToken(), a.ID, "admin")
	})
	t.Run("edit tokens, observations and prices stay", func(t *testing.T) {
		o := h.mustPatch(editToken, id, map[string]any{"readings": []any{map[string]any{"id": "r_01", "stock": 5}}})
		if o.ID != id {
			t.Errorf("PATCH answered observation %s, want %s", o.ID, id)
		}
		h.getObservation(rotated.memberToken(), id)
		if after := h.prices(rotated.memberToken(), ""); !reflect.DeepEqual(after.Prices[0].Price, pricesBefore.Prices[0].Price) ||
			len(after.Prices) != len(pricesBefore.Prices) {
			t.Errorf("prices after rotation = %+v, want those before: %+v", after.Prices, pricesBefore.Prices)
		}
	})
	t.Run("other alliances keep their links", func(t *testing.T) {
		h.wantRole(other.memberToken(), other.ID, "member")
		h.wantRole(other.adminToken(), other.ID, "admin")
	})
	t.Run("the new admin link can rotate again", func(t *testing.T) {
		if r := h.rotate(rotated.adminToken()); r.status != http.StatusOK {
			t.Fatalf("second rotation: status %d, body %s", r.status, r.body)
		}
		h.wantUnknown(rotated.memberToken(), request{method: "GET", path: "/alliances"})
	})
}

func TestDeletingAnAllianceRemovesAllItsData(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	other := h.createAlliance("Someone Else")
	done, editToken := h.processEditable(a.memberToken(), resultDoc(ocrReading("Seville", "Tobacco", 440, 88, 120, 0.95)))
	queued := h.uploadOne(a.memberToken(), pngFile("waiting.png")) // still has its job
	kept, _ := h.processEditable(other.memberToken(), resultDoc(ocrReading("Lisbon", "Tobacco", 450, 90, 80, 0.95)))
	keptQueued := h.uploadOne(other.memberToken(), pngFile("waiting.png"))
	unfinished := h.sendInChunks(a.memberToken(), pngFile("unfinished.png"))
	recording := h.uploadOne(a.memberToken(), recordingFile("rec.mp4"))
	h.putPicture(a, recording, 4200)
	keptRecording := h.uploadOne(other.memberToken(), recordingFile("rec.mp4"))
	h.putPicture(other, keptRecording, 4200)
	if _, err := os.Stat(filepath.Join(h.mediaDir, a.ID)); err != nil {
		t.Fatalf("the alliance has no media folder before the deletion: %v", err)
	}

	r := h.do(request{method: "DELETE", path: "/alliances", bearer: a.adminToken()})

	if r.status != http.StatusNoContent || len(r.body) != 0 {
		t.Fatalf("DELETE /alliances: status %d, body %s; want 204 without a body", r.status, r.body)
	}
	t.Run("its tokens are unknown", func(t *testing.T) {
		h.wantUnknown(a.adminToken(), request{method: "GET", path: "/alliances"})
		h.wantUnknown(a.memberToken(), request{method: "GET", path: "/alliances"})
		h.wantUnknown(editToken, request{method: "DELETE", path: "/observations/" + done})
	})
	t.Run("the database holds nothing of it", func(t *testing.T) {
		dump := h.dumpDatabase()
		for _, s := range []string{a.ID, done, queued, recording, unfinished.ID} {
			if strings.Contains(dump, s) {
				t.Errorf("the database still mentions %s:\n%s", s, dump)
			}
		}
	})
	t.Run("its media folder is gone", func(t *testing.T) {
		if _, err := os.Stat(filepath.Join(h.mediaDir, a.ID)); !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("media folder of the alliance: %v, want it gone", err)
		}
		for _, f := range h.mediaFiles() {
			if strings.HasPrefix(f, a.ID) {
				t.Errorf("media file %s is still there", f)
			}
		}
	})
	t.Run("other alliances are untouched", func(t *testing.T) {
		h.wantRole(other.adminToken(), other.ID, "admin")
		if l := h.prices(other.memberToken(), ""); len(l.Prices) != 1 || l.Prices[0].City != "Lisbon" {
			t.Errorf("prices of the other alliance = %+v, want Lisbon's", l.Prices)
		}
		for _, id := range []string{kept, keptQueued} {
			o := h.getObservation(other.memberToken(), id)
			r := h.media(other.memberToken(), id, nil)
			if r.status != http.StatusOK {
				t.Errorf("media of %s (%s): status %d, want 200", id, o.Status, r.status)
			}
		}
		if r := h.frame(other.memberToken(), keptRecording, "4200", nil); r.status != http.StatusOK {
			t.Errorf("picture of the other alliance: status %d, want 200", r.status)
		}
		job := h.worker().mustClaim()
		if job.ObservationID != keptQueued {
			t.Errorf("the worker claimed %s, want the other alliance's %s", job.ObservationID, keptQueued)
		}
	})
}

// createFrom sends POST /alliances from the client at remoteAddr, through a
// proxy when forwardedFor is set.
func (h *harness) createFrom(remoteAddr, forwardedFor string) response {
	h.t.Helper()
	req := request{method: "POST", path: "/alliances", body: map[string]string{"name": "Northern Traders"}, remoteAddr: remoteAddr}
	if forwardedFor != "" {
		req.header = http.Header{"X-Forwarded-For": {forwardedFor}}
	}
	return h.do(req)
}

// wantRateLimited checks for a 429 problem and returns its Retry-After.
func wantRateLimited(t *testing.T, r response) int {
	t.Helper()
	wantProblem(t, r, http.StatusTooManyRequests)
	retry, err := strconv.Atoi(r.header.Get("Retry-After"))
	if err != nil {
		t.Fatalf("Retry-After = %q, want whole seconds", r.header.Get("Retry-After"))
	}
	return retry
}

func TestCreatingAlliancesIsRateLimitedPerIP(t *testing.T) {
	h := newHarness(t, "ALLIANCE_CREATE_MAX_PER_HOUR", "3")
	const client = "203.0.113.7:40000"

	for i, d := range []time.Duration{0, 10 * time.Minute, 20 * time.Minute} {
		h.clock.Set(startTime.Add(d))
		if r := h.createFrom(client, ""); r.status != http.StatusCreated {
			t.Fatalf("alliance %d: status %d, want 201; body %s", i+1, r.status, r.body)
		}
	}
	h.clock.Set(startTime.Add(30 * time.Minute))

	if retry := wantRateLimited(t, h.createFrom(client, "")); retry != 30*60 {
		t.Errorf("Retry-After = %d, want 1800: the first creation leaves the hour in 30 minutes", retry)
	}
	if r := h.createFrom("203.0.113.7:50000", ""); r.status != http.StatusTooManyRequests {
		t.Errorf("another port of the same IP: status %d, want 429", r.status)
	}
	if r := h.createFrom("198.51.100.4:40000", ""); r.status != http.StatusCreated {
		t.Errorf("another IP: status %d, want 201; body %s", r.status, r.body)
	}

	h.clock.Set(startTime.Add(time.Hour))
	if r := h.createFrom(client, ""); r.status != http.StatusCreated {
		t.Errorf("an hour after the first creation: status %d, want 201; body %s", r.status, r.body)
	}
	if retry := wantRateLimited(t, h.createFrom(client, "")); retry != 10*60 {
		t.Errorf("Retry-After = %d, want 600", retry)
	}
}

func TestOnlyCreatedAlliancesCountTowardsTheRateLimit(t *testing.T) {
	h := newHarness(t, "ALLIANCE_CREATE_MAX_PER_HOUR", "1")
	const client = "203.0.113.7:40000"

	for range 3 {
		r := h.do(request{method: "POST", path: "/alliances", body: map[string]string{"name": " "}, remoteAddr: client})
		wantProblem(t, r, http.StatusUnprocessableEntity)
	}
	if r := h.createFrom(client, ""); r.status != http.StatusCreated {
		t.Fatalf("status %d after invalid requests, want 201; body %s", r.status, r.body)
	}
}

// IPv6 clients usually have a whole /64 to themselves, so the limit applies
// per /64.
func TestTheRateLimitCountsAnIPv6NetworkAsOneClient(t *testing.T) {
	h := newHarness(t, "ALLIANCE_CREATE_MAX_PER_HOUR", "1")

	if r := h.createFrom("[2001:db8:1:2::1]:40000", ""); r.status != http.StatusCreated {
		t.Fatalf("status %d, want 201; body %s", r.status, r.body)
	}
	wantRateLimited(t, h.createFrom("[2001:db8:1:2:ffff::9]:40000", ""))
	if r := h.createFrom("[2001:db8:1:3::1]:40000", ""); r.status != http.StatusCreated {
		t.Errorf("another /64: status %d, want 201; body %s", r.status, r.body)
	}
}

// Caddy's network has IPv6 too, so Caddy may reach the server from an address
// that Docker chose for it.
func TestTheRateLimitUsesTheForwardedClientFromAProxyOverIPv6(t *testing.T) {
	h := newHarness(t, "ALLIANCE_CREATE_MAX_PER_HOUR", "1")
	const proxy = "[fdb5:cdc7:7c0d::3]:51234"

	if r := h.createFrom(proxy, "2001:db8:1:2::1"); r.status != http.StatusCreated {
		t.Fatalf("first client through the proxy: status %d, want 201; body %s", r.status, r.body)
	}
	wantRateLimited(t, h.createFrom(proxy, "2001:db8:1:2:ffff::9"))
	for _, other := range []string{"2001:db8:1:3::1", "203.0.113.7"} {
		if r := h.createFrom(proxy, other); r.status != http.StatusCreated {
			t.Errorf("%s through the proxy: status %d, want 201; body %s", other, r.status, r.body)
		}
	}
}

// Behind Caddy, the client is the address Caddy forwards. A client talking
// to the server directly can't choose its address with the header.
func TestTheRateLimitUsesTheForwardedClientOnlyFromAProxy(t *testing.T) {
	h := newHarness(t, "ALLIANCE_CREATE_MAX_PER_HOUR", "1")
	const proxy = "172.18.0.5:51234" // Caddy on the Compose network

	if r := h.createFrom(proxy, "203.0.113.7"); r.status != http.StatusCreated {
		t.Fatalf("first client through the proxy: status %d, want 201; body %s", r.status, r.body)
	}
	wantRateLimited(t, h.createFrom(proxy, "203.0.113.7"))
	wantRateLimited(t, h.createFrom(proxy, "198.51.100.4, 203.0.113.7")) // a client-sent header comes first
	if r := h.createFrom(proxy, "198.51.100.4"); r.status != http.StatusCreated {
		t.Errorf("second client through the proxy: status %d, want 201; body %s", r.status, r.body)
	}

	const direct = "192.0.2.50:40000"
	if r := h.createFrom(direct, "192.0.2.51"); r.status != http.StatusCreated {
		t.Fatalf("direct client: status %d, want 201; body %s", r.status, r.body)
	}
	wantRateLimited(t, h.createFrom(direct, "192.0.2.52"))
}
