package app_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"uncharted-waters/server/internal/app"
)

// The operator command for a new admin link runs in-process against the
// server's database, with the server's configuration; its result is then
// checked over HTTP.

func TestTheOperatorCanIssueANewAdminLink(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	other := h.createAlliance("Someone Else")
	id, editToken := h.processEditable(a.memberToken(), resultDoc(ocrReading("Seville", "Tobacco", 440, 88, 120, 0.95)))

	link, err := app.NewAdminLink(context.Background(), h.cfg, a.ID)

	if err != nil {
		t.Fatalf("NewAdminLink: %v", err)
	}
	if !adminLinkPattern.MatchString(link) || link == a.AdminURL {
		t.Fatalf("link = %q, want a new admin link, not the old one %s", link, a.AdminURL)
	}
	recovered := createdAlliance{ID: a.ID, MemberURL: a.MemberURL, AdminURL: link}

	t.Run("the new admin link works with admin rights", func(t *testing.T) {
		h.wantRole(recovered.adminToken(), a.ID, "admin")
		o := h.mustPatch(recovered.adminToken(), id, map[string]any{"readings": []any{map[string]any{"id": "r_01", "stock": 7}}})
		if o.EditedBy == nil || *o.EditedBy != "admin" {
			t.Errorf("edited_by = %v, want admin", o.EditedBy)
		}
	})
	t.Run("the old admin link gets 401", func(t *testing.T) {
		h.wantUnknown(a.adminToken(), request{method: "GET", path: "/alliances"})
	})
	t.Run("the member link still works", func(t *testing.T) {
		got := h.wantRole(a.memberToken(), a.ID, "member")
		if got.MemberURL != a.MemberURL {
			t.Errorf("member_url = %s, want the unchanged %s", got.MemberURL, a.MemberURL)
		}
	})
	t.Run("edit tokens keep working", func(t *testing.T) {
		h.mustPatch(editToken, id, map[string]any{"readings": []any{map[string]any{"id": "r_01", "stock": 5}}})
	})
	t.Run("other alliances keep their links", func(t *testing.T) {
		h.wantRole(other.memberToken(), other.ID, "member")
		h.wantRole(other.adminToken(), other.ID, "admin")
	})
}

func TestANewAdminLinkForAnUnknownAllianceFails(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	const unknown = "01KBZZZZZZZZZZZZZZZZZZZZZZ"

	link, err := app.NewAdminLink(context.Background(), h.cfg, unknown)

	if !errors.Is(err, app.ErrUnknownAlliance) || !strings.Contains(err.Error(), unknown) {
		t.Fatalf("NewAdminLink(%s) = %q, %v; want ErrUnknownAlliance naming the id", unknown, link, err)
	}
	if link != "" {
		t.Errorf("link = %q, want none", link)
	}
	h.wantRole(a.adminToken(), a.ID, "admin")
}
