package httpapi

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math"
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
	store             *access.Store
	observations      *observations.Store
	media             *media.Store
	domain            string
	limits            UploadLimits
	queue             QueueLimits
	schedule          prices.Schedule
	cities            []string        // of the game, in the rules file's order
	items             []string        // goods of the game, by name
	weights           map[string]*int // per good, nil while unknown
	allianceCreations *creationLimiter
	now               func() time.Time
	logger            *slog.Logger
	metrics           *metrics
	// completing has room for one: chunked uploads are completed, or
	// discarded, one after another. Two requests can't complete the same one,
	// and the disk needs room for only one more copy of a file.
	completing chan struct{}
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

	r, ok := requestFrom(ctx)
	if !ok {
		return nil, errors.New("CreateAlliance without its HTTP request")
	}
	undo, wait, allowed := s.allianceCreations.reserve(clientOf(r))
	if !allowed {
		retry := int(math.Ceil(wait.Seconds()))
		return api.CreateAlliance429ApplicationProblemPlusJSONResponse{
			TooManyRequestsApplicationProblemPlusJSONResponse: api.TooManyRequestsApplicationProblemPlusJSONResponse{
				Body: newProblem(http.StatusTooManyRequests, problemTooManyRequests,
					"Too many alliances were created from this address within the last hour."),
				Headers: api.TooManyRequestsResponseHeaders{RetryAfter: &retry},
			},
		}, nil
	}

	a, err := s.store.CreateAlliance(ctx, name)
	if err != nil {
		undo()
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

// RotateAllianceLinks replaces the alliance's member and admin links. The
// old ones, including the admin link of this request, stop working at once;
// edit tokens stay.
func (s *Server) RotateAllianceLinks(ctx context.Context, _ api.RotateAllianceLinksRequestObject) (api.RotateAllianceLinksResponseObject, error) {
	p, ok := principalFrom(ctx)
	if !ok {
		return nil, errors.New("RotateAllianceLinks without a principal")
	}
	l, err := s.store.RotateLinks(ctx, p.AllianceID)
	if err != nil {
		return nil, err
	}
	return api.RotateAllianceLinks200JSONResponse{
		MemberUrl: s.link(l.MemberToken),
		AdminUrl:  s.link(l.AdminToken),
	}, nil
}

// DeleteAlliance deletes the alliance's rows, then its media folder, so that
// the folder never misses a file of a stored observation. A folder that
// can't be removed is left to the cleanup.
func (s *Server) DeleteAlliance(ctx context.Context, _ api.DeleteAllianceRequestObject) (api.DeleteAllianceResponseObject, error) {
	p, ok := principalFrom(ctx)
	if !ok {
		return nil, errors.New("DeleteAlliance without a principal")
	}
	if err := s.store.DeleteAlliance(ctx, p.AllianceID); err != nil {
		return nil, err
	}
	if err := s.media.DeleteAlliance(p.AllianceID); err != nil {
		s.logger.WarnContext(ctx, "removing the media folder of a deleted alliance failed; the cleanup removes its files later",
			"alliance", p.AllianceID, "error", err)
	}
	return api.DeleteAlliance204Response{}, nil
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
func (s *Server) link(token string) string { return Link(s.domain, token) }

// Link is the web app URL on domain that carries token in its fragment.
func Link(domain, token string) string {
	return "https://" + domain + "/#" + token
}
