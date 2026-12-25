// Package health answers GET /healthz: whether the database and the workers
// are up. It is public, so the answer says nothing else; the reason of a
// failed check is only logged.
package health

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Path is where the check is served.
const Path = "/healthz"

const (
	// databaseTimeout is how long the database may take to answer.
	databaseTimeout = 2 * time.Second
	// workerTimeout is how long after its last contact a worker counts as up.
	// An idle worker claims every 10 to 30 seconds, and a working one extends
	// its lease every 40 seconds.
	workerTimeout = 2 * time.Minute
)

type state string

const (
	ok      state = "ok"
	down    state = "down"
	unknown state = "unknown"
)

type report struct {
	Database state `json:"database"`
	Workers  state `json:"workers"`
}

type handler struct {
	pool   *pgxpool.Pool
	now    func() time.Time
	logger *slog.Logger
}

// NewHandler returns the handler of Path.
func NewHandler(pool *pgxpool.Pool, now func() time.Time, logger *slog.Logger) http.Handler {
	return &handler{pool: pool, now: now, logger: logger}
}

func (h *handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, http.StatusText(http.StatusMethodNotAllowed), http.StatusMethodNotAllowed)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), databaseTimeout)
	defer cancel()
	status, result := http.StatusOK, report{Database: ok, Workers: down}
	seen, err := h.workerSeen(ctx)
	switch {
	case err != nil:
		status, result = http.StatusServiceUnavailable, report{Database: down, Workers: unknown}
		// Nobody waits for the answer when the client has gone away, and the
		// database isn't the reason then.
		if r.Context().Err() == nil {
			h.logger.WarnContext(ctx, "health check failed", "error", err)
		}
	case seen:
		result.Workers = ok
	}
	header := w.Header()
	header.Set("Content-Type", "application/json")
	header.Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(result)
}

// workerSeen reports whether at least one worker was seen lately. The queue
// functions claim_job and extend_job record that.
func (h *handler) workerSeen(ctx context.Context) (bool, error) {
	var seen bool
	err := h.pool.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM workers WHERE last_seen_at >= $1)",
		h.now().Add(-workerTimeout)).Scan(&seen)
	return seen, err
}
