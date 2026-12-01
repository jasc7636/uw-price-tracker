package httpapi

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strings"

	"uncharted-waters/server/internal/access"
	"uncharted-waters/server/internal/api"
)

// accessRule is who may call one operation.
type accessRule struct {
	public bool          // `security: []` in the contract: no token needed
	roles  []access.Role // `x-roles` in the contract
}

// accessRules reads the access rule of every operation from the contract,
// keyed by the router pattern the generated code registers, e.g.
// "GET /api/v1/alliances".
func accessRules() (map[string]accessRule, error) {
	doc, err := api.GetSpec()
	if err != nil {
		return nil, err
	}
	rules := map[string]accessRule{}
	for path, item := range doc.Paths.Map() {
		for method, op := range item.Operations() {
			key := method + " " + BasePath + path
			if op.Security != nil && len(*op.Security) == 0 {
				rules[key] = accessRule{public: true}
				continue
			}
			raw, ok := op.Extensions["x-roles"].([]any)
			if !ok || len(raw) == 0 {
				return nil, fmt.Errorf("contract: %s %s needs a token but has no x-roles", method, path)
			}
			var rule accessRule
			for _, r := range raw {
				role, _ := r.(string)
				switch access.Role(role) {
				case access.RoleMember, access.RoleAdmin, access.RoleEdit:
					rule.roles = append(rule.roles, access.Role(role))
				default:
					return nil, fmt.Errorf("contract: %s %s has unknown role %v in x-roles", method, path, r)
				}
			}
			rules[key] = rule
		}
	}
	return rules, nil
}

type principalKey struct{}

// principalFrom returns who the request acts as. Only operations that need a
// token have one.
func principalFrom(ctx context.Context) (access.Principal, bool) {
	p, ok := ctx.Value(principalKey{}).(access.Principal)
	return p, ok
}

var (
	errTokenMismatch = errors.New("the Authorization header and the token query parameter differ")
	errTokenMissing  = errors.New("no token")
)

// authenticate resolves the request's token to an alliance and role and
// checks it against the operation's access rule before the generated
// handler sees the request.
//
//   - 400 when the bearer token and ?token= are both present and differ;
//   - 401, always the same response, when the token is missing or unknown;
//   - 403 when the token is valid but its role isn't allowed.
//
// The token query parameter is removed from the request it passes on.
func authenticate(next *http.ServeMux, store *access.Store, rules map[string]accessRule, logger *slog.Logger) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, pattern := next.Handler(r)
		rule, known := rules[pattern]
		if !known {
			// Not an operation of the contract: the router answers 404 or 405.
			serveRoutingError(next, w, r)
			return
		}
		if rule.public {
			next.ServeHTTP(w, withoutTokenParam(r))
			return
		}

		token, err := tokenOf(r)
		switch {
		case errors.Is(err, errTokenMismatch):
			writeProblem(w, newProblem(http.StatusBadRequest, problemBadRequest, err.Error()))
			return
		case errors.Is(err, errTokenMissing):
			writeUnauthorized(w)
			return
		}
		principal, err := store.Resolve(r.Context(), token)
		if errors.Is(err, access.ErrUnknownToken) {
			writeUnauthorized(w)
			return
		}
		if err != nil {
			logger.ErrorContext(r.Context(), "resolving token failed", "path", r.URL.Path, "error", err)
			writeProblem(w, newProblem(http.StatusInternalServerError, problemInternal, ""))
			return
		}
		if !slices.Contains(rule.roles, principal.Role) {
			writeProblem(w, newProblem(http.StatusForbidden, problemForbidden,
				fmt.Sprintf("A %s token doesn't allow this operation.", principal.Role)))
			return
		}

		ctx := context.WithValue(r.Context(), principalKey{}, principal)
		next.ServeHTTP(w, withoutTokenParam(r.WithContext(ctx)))
	})
}

// tokenOf returns the token from the bearer header or the token query
// parameter. Every token given must be the same.
func tokenOf(r *http.Request) (string, error) {
	var tokens []string
	if h := r.Header.Get("Authorization"); h != "" {
		scheme, value, _ := strings.Cut(h, " ")
		if strings.EqualFold(scheme, "Bearer") {
			if v := strings.TrimSpace(value); v != "" {
				tokens = append(tokens, v)
			}
		}
	}
	tokens = append(tokens, r.URL.Query()["token"]...)
	tokens = slices.DeleteFunc(tokens, func(t string) bool { return t == "" })
	if len(tokens) == 0 {
		return "", errTokenMissing
	}
	for _, t := range tokens[1:] {
		if t != tokens[0] {
			return "", errTokenMismatch
		}
	}
	return tokens[0], nil
}

// writeUnauthorized writes the one 401 response for every missing, unknown
// or rotated token, so that nobody can tell which tokens exist.
func writeUnauthorized(w http.ResponseWriter) {
	w.Header().Set("WWW-Authenticate", `Bearer realm="api"`)
	writeProblem(w, newProblem(http.StatusUnauthorized, problemUnauthorized,
		"The token is missing, unknown or no longer valid."))
}

// withoutTokenParam returns r without the token query parameter.
func withoutTokenParam(r *http.Request) *http.Request {
	if !strings.Contains(r.URL.RawQuery, "token") {
		return r
	}
	r2 := r.Clone(r.Context())
	r2.URL.RawQuery = redactQuery(r.URL.RawQuery)
	r2.RequestURI = r2.URL.RequestURI()
	return r2
}

// redactQuery drops every token parameter from a raw query string. A
// parameter whose name can't be decoded is dropped too, in case it is an
// encoded "token".
func redactQuery(raw string) string {
	if raw == "" {
		return ""
	}
	parts := strings.Split(raw, "&")
	kept := parts[:0]
	for _, part := range parts {
		name, _, _ := strings.Cut(part, "=")
		decoded, err := url.QueryUnescape(name)
		if err != nil || decoded == "token" {
			continue
		}
		kept = append(kept, part)
	}
	return strings.Join(kept, "&")
}

// serveRoutingError lets the router answer a request that matches no
// operation, and turns its plain-text 404 or 405 into a problem.
func serveRoutingError(mux *http.ServeMux, w http.ResponseWriter, r *http.Request) {
	rec := &headerRecorder{header: http.Header{}}
	mux.ServeHTTP(rec, r)
	if allow := rec.header.Get("Allow"); allow != "" {
		w.Header().Set("Allow", allow)
	}
	switch rec.status {
	case http.StatusMethodNotAllowed:
		writeProblem(w, newProblem(http.StatusMethodNotAllowed, problemMethodNotAllowed, ""))
	default:
		writeProblem(w, newProblem(http.StatusNotFound, problemNotFound, ""))
	}
}

// headerRecorder records the status and headers of a response and discards
// its body.
type headerRecorder struct {
	header http.Header
	status int
}

func (h *headerRecorder) Header() http.Header { return h.header }
func (h *headerRecorder) WriteHeader(status int) {
	if h.status == 0 {
		h.status = status
	}
}
func (h *headerRecorder) Write(p []byte) (int, error) {
	h.WriteHeader(http.StatusOK)
	return len(p), nil
}
