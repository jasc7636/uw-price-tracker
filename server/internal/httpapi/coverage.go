package httpapi

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"uncharted-waters/server/internal/api"
	"uncharted-waters/server/internal/coverage"
)

// GetCoverage returns, for every city, the goods that still have no price
// in the current cycle, as JSON or CSV.
func (s *Server) GetCoverage(ctx context.Context, req api.GetCoverageRequestObject) (api.GetCoverageResponseObject, error) {
	p, ok := principalFrom(ctx)
	if !ok {
		return nil, errors.New("GetCoverage without a principal")
	}
	if v := req.Params.Format; v != nil && !v.Valid() {
		return api.GetCoverage400ApplicationProblemPlusJSONResponse{
			BadRequestApplicationProblemPlusJSONResponse: api.BadRequestApplicationProblemPlusJSONResponse(
				newProblem(http.StatusBadRequest, problemBadRequest, fmt.Sprintf("Unknown format %q; use json or csv.", *v))),
		}, nil
	}

	cycle, err := s.currentCycle(ctx, p.AllianceID)
	if err != nil {
		return nil, err
	}
	cov := coverage.Of(s.cities, s.items, cycle.Prices)

	if wantsCSV(ctx, (*string)(req.Params.Format)) {
		body := coverageCSV(cov.Cities)
		return api.GetCoverage200TextcsvResponse{Body: body, ContentLength: int64(body.Len())}, nil
	}
	out := api.GetCoverage200JSONResponse{ValidUntil: cycle.End, Cities: make([]api.CityCoverage, 0, len(cov.Cities))}
	out.Summary.CitiesTotal, out.Summary.WithPrices, out.Summary.WithoutPrices = cov.CitiesTotal, cov.WithPrices, cov.WithoutPrices
	for _, c := range cov.Cities {
		missing := make([]api.Item, 0, len(c.ItemsMissing))
		for _, item := range c.ItemsMissing {
			missing = append(missing, api.Item(item))
		}
		out.Cities = append(out.Cities, api.CityCoverage{
			City:           api.City(c.City),
			Prices:         c.Prices,
			ItemsMissing:   missing,
			Conflicts:      c.Conflicts,
			LastCapturedAt: c.LastCapturedAt,
		})
	}
	return out, nil
}

// coverageCSV renders coverage with the contract's columns; the missing
// goods are joined with semicolons.
func coverageCSV(cities []coverage.City) *bytes.Buffer {
	rows := make([][]string, 0, len(cities)+1)
	rows = append(rows, []string{"city", "prices", "items_missing", "conflicts", "last_captured_at"})
	for _, c := range cities {
		rows = append(rows, []string{
			c.City, strconv.Itoa(c.Prices), strings.Join(c.ItemsMissing, ";"), strconv.Itoa(c.Conflicts),
			optional(c.LastCapturedAt, func(t time.Time) string { return t.Format(time.RFC3339) }),
		})
	}
	return renderCSV(rows)
}
