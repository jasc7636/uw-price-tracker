package httpapi

import (
	"context"
	"errors"
	"fmt"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"uncharted-waters/server/internal/api"
	"uncharted-waters/server/internal/routes"
)

// Limits of the routes request, from the contract.
const (
	defaultLegs       = 1
	maxLegs           = 10
	defaultRouteLimit = 10
	maxRouteLimit     = 50
	// routeTimeLimit is how long routes in Current mode may sail on: after
	// it, the routes found so far are the answer.
	routeTimeLimit = 1500 * time.Millisecond
)

// stockModes maps the stock parameter to the route engine's modes.
var stockModes = map[api.ListRoutesParamsStock]routes.Mode{
	api.ListRoutesParamsStockIgnore:  routes.Ignore,
	api.ListRoutesParamsStockCurrent: routes.Current,
	api.ListRoutesParamsStockRestock: routes.Restock,
}

// ListRoutes returns the most profitable routes from the current cycle's
// prices.
func (s *Server) ListRoutes(ctx context.Context, req api.ListRoutesRequestObject) (api.ListRoutesResponseObject, error) {
	p, ok := principalFrom(ctx)
	if !ok {
		return nil, errors.New("ListRoutes without a principal")
	}
	badRequest := func(detail string) (api.ListRoutesResponseObject, error) {
		return api.ListRoutes400ApplicationProblemPlusJSONResponse{
			BadRequestApplicationProblemPlusJSONResponse: api.BadRequestApplicationProblemPlusJSONResponse(
				newProblem(http.StatusBadRequest, problemBadRequest, detail)),
		}, nil
	}
	unprocessable := func(detail string) (api.ListRoutesResponseObject, error) {
		return api.ListRoutes422ApplicationProblemPlusJSONResponse{
			UnprocessableApplicationProblemPlusJSONResponse: api.UnprocessableApplicationProblemPlusJSONResponse(
				newProblem(http.StatusUnprocessableEntity, problemValidation, detail)),
		}, nil
	}

	params := req.Params
	r := routes.Request{Capacity: params.Capacity, Legs: defaultLegs, Limit: defaultRouteLimit,
		Clock: s.now, TimeLimit: routeTimeLimit}
	if r.Capacity < 1 {
		return badRequest("capacity must be at least 1.")
	}
	if params.From != nil {
		if !params.From.Valid() {
			return badRequest(fmt.Sprintf("Unknown city %q.", *params.From))
		}
		r.From = string(*params.From)
	}
	if params.Legs != nil {
		if *params.Legs < 1 || *params.Legs > maxLegs {
			return badRequest(fmt.Sprintf("legs must be between 1 and %d.", maxLegs))
		}
		r.Legs = *params.Legs
	}
	if params.Limit != nil {
		if *params.Limit < 1 || *params.Limit > maxRouteLimit {
			return badRequest(fmt.Sprintf("limit must be between 1 and %d.", maxRouteLimit))
		}
		r.Limit = *params.Limit
	}
	if params.Stock != nil {
		mode, ok := stockModes[*params.Stock]
		if !ok {
			return badRequest(fmt.Sprintf("Unknown stock %q: use ignore, current or restock.", *params.Stock))
		}
		r.Stock = mode
	}
	if params.Items != nil {
		r.OnBoard = map[string]int{}
		for _, entry := range *params.Items {
			item, quantity, err := s.parseCargo(entry)
			if err != nil {
				return badRequest(err.Error())
			}
			r.OnBoard[item] = min(r.OnBoard[item]+quantity, math.MaxInt/2)
		}
	}

	cycle, err := s.currentCycle(ctx, p.AllianceID)
	if err != nil {
		return nil, err
	}
	found, err := routes.Find(cycle.Prices, s.weights, r)
	switch {
	case errors.Is(err, routes.ErrOverCapacity):
		return unprocessable("The goods on board weigh more than the capacity.")
	case errors.Is(err, routes.ErrTooManyGoods):
		return unprocessable(fmt.Sprintf("Routes take at most %d different goods on board.", routes.MaxGoodsOnBoard))
	case err != nil:
		return nil, err
	}

	out := api.ListRoutes200JSONResponse{ValidUntil: cycle.End, SearchedLegs: found.Legs, Routes: make([]api.Route, 0, len(found.Routes))}
	for i, route := range found.Routes {
		perCapacity := float32(math.Round(float64(route.NetGain)/float64(r.Capacity)*100) / 100)
		stops := make([]api.RouteStop, 0, len(route.Stops))
		for _, stop := range route.Stops {
			stops = append(stops, api.RouteStop{City: api.City(stop.City), Sell: apiTrades(stop.Sell), Buy: apiTrades(stop.Buy)})
		}
		out.Routes = append(out.Routes, api.Route{
			Rank:            i + 1,
			NetGain:         route.NetGain,
			GainPerCapacity: &perCapacity,
			Stops:           stops,
			Warnings:        route.Warnings,
		})
	}
	return out, nil
}

// parseCargo parses a good on board, "<item>:<quantity>".
func (s *Server) parseCargo(entry string) (string, int, error) {
	i := strings.LastIndexByte(entry, ':')
	if i < 0 {
		return "", 0, fmt.Errorf("items: %q isn't <item>:<quantity>.", entry)
	}
	item, digits := entry[:i], entry[i+1:]
	if _, ok := s.weights[item]; !ok {
		return "", 0, fmt.Errorf("items: unknown good %q.", item)
	}
	quantity, err := strconv.Atoi(digits)
	if errors.Is(err, strconv.ErrRange) {
		quantity, err = math.MaxInt/2, nil // more than any capacity
	}
	if err != nil || quantity < 0 || strings.ContainsAny(digits, "+-") {
		return "", 0, fmt.Errorf("items: %q isn't <item>:<quantity>.", entry)
	}
	return item, quantity, nil
}

func apiTrades(trades []routes.Trade) []api.Trade {
	out := make([]api.Trade, 0, len(trades))
	for _, t := range trades {
		out = append(out, api.Trade{Item: api.Item(t.Item), Quantity: t.Quantity, Price: t.Price, Amount: t.Amount()})
	}
	return out
}
