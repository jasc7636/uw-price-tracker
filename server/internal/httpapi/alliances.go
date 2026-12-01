package httpapi

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"uncharted-waters/server/internal/access"
	"uncharted-waters/server/internal/api"
	"uncharted-waters/server/internal/media"
	"uncharted-waters/server/internal/observations"
	"uncharted-waters/server/internal/prices"
)

// Server implements the generated strict server interface.
type Server struct {
	unimplemented
	store        *access.Store
	observations *observations.Store
	media        *media.Store
	domain       string
	limits       UploadLimits
	queue        QueueLimits
	schedule     prices.Schedule
	cities       []string        // of the game, in the rules file's order
	items        []string        // goods of the game, by name
	weights      map[string]*int // per good, nil while unknown
	now          func() time.Time
	logger       *slog.Logger
}

var _ api.StrictServerInterface = (*Server)(nil)

// maxAllianceName is the contract's maxLength, also checked by the database.
const maxAllianceName = 64

func (s *Server) CreateAlliance(ctx context.Context, req api.CreateAllianceRequestObject) (api.CreateAllianceResponseObject, error) {
	if req.Body == nil {
		return api.CreateAlliance400ApplicationProblemPlusJSONResponse{
			BadRequestApplicationProblemPlusJSONResponse: api.BadRequestApplicationProblemPlusJSONResponse(
				newProblem(http.StatusBadRequest, problemBadRequest, "The request needs a JSON body.")),
		}, nil
	}
	name := req.Body.Name
	if strings.TrimSpace(name) == "" || utf8.RuneCountInString(name) > maxAllianceName {
		return api.CreateAlliance422ApplicationProblemPlusJSONResponse{
			UnprocessableApplicationProblemPlusJSONResponse: api.UnprocessableApplicationProblemPlusJSONResponse(
				newProblem(http.StatusUnprocessableEntity, problemValidation, "The alliance name is invalid.",
					fieldError{Pointer: "/name", Detail: fmt.Sprintf("must be 1 to %d characters and not blank", maxAllianceName)})),
		}, nil
	}

	a, err := s.store.CreateAlliance(ctx, name)
	if err != nil {
		return nil, err
	}
	return api.CreateAlliance201JSONResponse{
		Id:        a.ID,
		Name:      a.Name,
		CreatedAt: a.CreatedAt,
		MemberUrl: s.link(a.MemberToken),
		AdminUrl:  s.link(a.AdminToken),
	}, nil
}

func (s *Server) GetAlliance(ctx context.Context, _ api.GetAllianceRequestObject) (api.GetAllianceResponseObject, error) {
	p, ok := principalFrom(ctx)
	if !ok {
		return nil, errors.New("GetAlliance without a principal")
	}
	a, err := s.store.Alliance(ctx, p.AllianceID)
	if err != nil {
		return nil, err
	}
	stats, err := s.allianceStats(ctx, p.AllianceID)
	if err != nil {
		return nil, err
	}
	return api.GetAlliance200JSONResponse{
		Id:        a.ID,
		Name:      a.Name,
		CreatedAt: a.CreatedAt,
		Role:      api.AllianceRole(p.Role),
		MemberUrl: s.link(a.MemberToken),
		Stats:     stats,
	}, nil
}

// allianceStats are the alliance's prices and observations of the current
// cycle, and its latest upload.
func (s *Server) allianceStats(ctx context.Context, allianceID string) (api.AllianceStats, error) {
	cycle, err := s.currentCycle(ctx, allianceID)
	if err != nil {
		return api.AllianceStats{}, err
	}
	activity, err := s.observations.Activity(ctx, allianceID, cycle.Start, cycle.End)
	if err != nil {
		return api.AllianceStats{}, err
	}
	stats := api.AllianceStats{
		Prices:                 len(cycle.Prices),
		Observations:           activity.Captured,
		ObservationsProcessing: activity.Processing,
		LastUploadAt:           activity.LastUploadAt,
	}
	cities := map[string]bool{}
	for _, c := range cycle.Prices {
		cities[c.City] = true
		if c.Conflict {
			stats.Conflicts++
		}
	}
	stats.CitiesWithPrices = len(cities)
	return stats, nil
}

// link is the web app URL that carries token in its fragment.
func (s *Server) link(token string) string {
	return "https://" + s.domain + "/#" + token
}
