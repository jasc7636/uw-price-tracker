package httpapi

import (
	"encoding/json"
	"net/http"

	"uncharted-waters/server/internal/api"
)

// problemContentType is the media type of every problem.
const problemContentType = "application/problem+json"

// Problem types (RFC 9457). The type is a relative URI, like the contract's
// examples. A new one belongs in problemTypes too.
const (
	problemBadRequest          = "/problems/bad-request"
	problemUnauthorized        = "/problems/unauthorized"
	problemForbidden           = "/problems/forbidden"
	problemNotFound            = "/problems/not-found"
	problemMethodNotAllowed    = "/problems/method-not-allowed"
	problemValidation          = "/problems/validation"
	problemConflict            = "/problems/conflict"
	problemOutdatedVersion     = "/problems/outdated-version"
	problemUnsupportedMedia    = "/problems/unsupported-media-type"
	problemTooLarge            = "/problems/payload-too-large"
	problemQueueFull           = "/problems/queue-full"
	problemRangeNotSatisfiable = "/problems/range-not-satisfiable"
	problemPreconditionFailed  = "/problems/precondition-failed"
	problemTooManyRequests     = "/problems/too-many-requests"
	problemInternal            = "/problems/internal"
)

// problemTypes are all of them, for the counter of problems.
var problemTypes = []string{
	problemBadRequest, problemUnauthorized, problemForbidden, problemNotFound, problemMethodNotAllowed,
	problemValidation, problemConflict, problemOutdatedVersion, problemUnsupportedMedia, problemTooLarge, problemQueueFull,
	problemRangeNotSatisfiable, problemPreconditionFailed, problemTooManyRequests, problemInternal,
}

// fieldError points at one invalid field of a request.
type fieldError = struct {
	Detail  string `json:"detail"`
	Pointer string `json:"pointer"`
}

func newProblem(status int, typ, detail string, errs ...fieldError) api.Problem {
	p := api.Problem{Type: typ, Title: http.StatusText(status), Status: status}
	if detail != "" {
		p.Detail = &detail
	}
	if len(errs) > 0 {
		p.Errors = &errs
	}
	return p
}

// writeBadRequest answers a request the generated code couldn't decode.
func writeBadRequest(w http.ResponseWriter, _ *http.Request, err error) {
	writeProblem(w, newProblem(http.StatusBadRequest, problemBadRequest, err.Error()))
}

// writeProblem writes p as an application/problem+json response.
func writeProblem(w http.ResponseWriter, p api.Problem) {
	body, err := json.Marshal(p)
	if err != nil {
		http.Error(w, http.StatusText(http.StatusInternalServerError), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", problemContentType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(p.Status)
	_, _ = w.Write(body)
}
