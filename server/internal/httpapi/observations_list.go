package httpapi

import (
	"bytes"
	"context"
	"encoding/csv"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/oklog/ulid/v2"

	"uncharted-waters/server/internal/api"
	"uncharted-waters/server/internal/observations"
)

const (
	defaultPageSize = 50
	maxPageSize     = 200
	maxIDFilter     = 200
)

// ListObservations returns a page of the alliance's observations, newest
// upload first, with reading statuses calculated now against the current
// prices. CSV output isn't paged: it holds every observation that passes
// the filters, from the cursor on, and limit doesn't apply.
func (s *Server) ListObservations(ctx context.Context, req api.ListObservationsRequestObject) (api.ListObservationsResponseObject, error) {
	p, ok := principalFrom(ctx)
	if !ok {
		return nil, errors.New("ListObservations without a principal")
	}
	params := req.Params
	badRequest := func(detail string) (api.ListObservationsResponseObject, error) {
		return api.ListObservations400ApplicationProblemPlusJSONResponse{
			BadRequestApplicationProblemPlusJSONResponse: api.BadRequestApplicationProblemPlusJSONResponse(
				newProblem(http.StatusBadRequest, problemBadRequest, detail)),
		}, nil
	}

	var filter observations.Filter
	if params.Id != nil {
		if len(*params.Id) > maxIDFilter {
			return badRequest(fmt.Sprintf("At most %d id parameters are allowed.", maxIDFilter))
		}
		for _, id := range *params.Id {
			if _, err := ulid.ParseStrict(id); err != nil {
				return badRequest(fmt.Sprintf("The id %q is not a ULID.", id))
			}
		}
		filter.IDs = *params.Id
	}
	if v := params.Status; v != nil {
		if !v.Valid() {
			return badRequest(fmt.Sprintf("Unknown status %q.", *v))
		}
		filter.Status = string(*v)
	}
	if v := params.City; v != nil {
		if !v.Valid() {
			return badRequest(fmt.Sprintf("Unknown city %q.", *v))
		}
		filter.City = string(*v)
	}
	if v := params.Item; v != nil {
		if !v.Valid() {
			return badRequest(fmt.Sprintf("Unknown item %q.", *v))
		}
		filter.Item = string(*v)
	}
	if v := params.Cycle; v != nil {
		if !v.Valid() {
			return badRequest(fmt.Sprintf("Unknown cycle %q; use current or all.", *v))
		}
		filter.CurrentCycle = *v == api.ListObservationsParamsCycleCurrent
	}
	if v := params.EditedBy; v != nil {
		if !v.Valid() {
			return badRequest(fmt.Sprintf("Unknown edited_by %q; use none, uploader or admin.", *v))
		}
		filter.EditedBy = string(*v)
	}
	filter.NeedsReview = params.NeedsReview
	if v := params.Format; v != nil && !v.Valid() {
		return badRequest(fmt.Sprintf("Unknown format %q; use json or csv.", *v))
	}
	var after *observations.Cursor
	if params.Cursor != nil {
		c, err := observations.ParseCursor(*params.Cursor)
		if err != nil {
			return badRequest("The cursor is invalid; use a next_cursor from an earlier page.")
		}
		after = &c
	}
	asCSV := wantsCSV(ctx, (*string)(params.Format))
	limit := defaultPageSize
	switch {
	case asCSV:
		limit = 0 // all
	case params.Limit != nil:
		if *params.Limit < 1 || *params.Limit > maxPageSize {
			return badRequest(fmt.Sprintf("limit must be between 1 and %d.", maxPageSize))
		}
		limit = *params.Limit
	}

	cycle, err := s.currentCycle(ctx, p.AllianceID)
	if err != nil {
		return nil, err
	}
	list, next, err := s.observations.List(ctx, p.AllianceID, cycle, filter, after, limit)
	if err != nil {
		return nil, err
	}

	if asCSV {
		body := observationsCSV(list)
		return api.ListObservations200TextcsvResponse{Body: body, ContentLength: int64(body.Len())}, nil
	}
	out := api.ListObservations200JSONResponse{Observations: make([]api.ObservationSummary, 0, len(list))}
	for _, o := range list {
		out.Observations = append(out.Observations, apiSummary(o))
	}
	if next != nil {
		cursor := next.String()
		out.NextCursor = &cursor
	}
	return out, nil
}

// observationsCSV renders observations with the contract's columns.
func observationsCSV(list []observations.Summary) *bytes.Buffer {
	rows := make([][]string, 0, len(list)+1)
	rows = append(rows, []string{"id", "kind", "status", "file_name", "uploaded_at", "captured_at", "current_cycle",
		"cities", "readings", "current", "conflict", "rejected", "warnings", "edited_by"})
	for _, o := range list {
		editedBy := ""
		if o.EditedBy != nil {
			editedBy = *o.EditedBy
		}
		rows = append(rows, []string{
			o.ID, o.Kind, o.Status, o.FileName,
			o.UploadedAt.Format(time.RFC3339), o.CapturedAt.Format(time.RFC3339),
			strconv.FormatBool(o.CurrentCycle), strings.Join(o.Cities, ";"),
			strconv.Itoa(o.Counts.Readings), strconv.Itoa(o.Counts.Current), strconv.Itoa(o.Counts.Conflict),
			strconv.Itoa(o.Counts.Rejected), strconv.Itoa(o.Counts.Warnings), editedBy,
		})
	}
	return renderCSV(rows)
}

// renderCSV writes rows as CSV. A cell that a spreadsheet would take for a
// formula (starting with =, +, -, @, tab or carriage return) is prefixed
// with a single quote, so that an uploaded file name can't run one.
func renderCSV(rows [][]string) *bytes.Buffer {
	var buf bytes.Buffer
	w := csv.NewWriter(&buf)
	for _, row := range rows {
		safe := make([]string, len(row))
		for i, cell := range row {
			safe[i] = cell
			if cell != "" && strings.ContainsRune("=+-@\t\r", rune(cell[0])) {
				safe[i] = "'" + cell
			}
		}
		_ = w.Write(safe) // writing to a bytes.Buffer doesn't fail
	}
	w.Flush()
	return &buf
}
