package httpapi

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"time"

	"uncharted-waters/server/internal/api"
	"uncharted-waters/server/internal/prices"
)

// ListPrices returns one price per (city, good) of the current cycle,
// calculated now from its readings, as JSON or CSV.
func (s *Server) ListPrices(ctx context.Context, req api.ListPricesRequestObject) (api.ListPricesResponseObject, error) {
	p, ok := principalFrom(ctx)
	if !ok {
		return nil, errors.New("ListPrices without a principal")
	}
	params := req.Params
	badRequest := func(detail string) (api.ListPricesResponseObject, error) {
		return api.ListPrices400ApplicationProblemPlusJSONResponse{
			BadRequestApplicationProblemPlusJSONResponse: api.BadRequestApplicationProblemPlusJSONResponse(
				newProblem(http.StatusBadRequest, problemBadRequest, detail)),
		}, nil
	}
	if v := params.City; v != nil && !v.Valid() {
		return badRequest(fmt.Sprintf("Unknown city %q.", *v))
	}
	if v := params.Item; v != nil && !v.Valid() {
		return badRequest(fmt.Sprintf("Unknown item %q.", *v))
	}
	if v := params.Format; v != nil && !v.Valid() {
		return badRequest(fmt.Sprintf("Unknown format %q; use json or csv.", *v))
	}

	cycle, err := s.currentCycle(ctx, p.AllianceID)
	if err != nil {
		return nil, err
	}
	var list []prices.Price
	for _, c := range cycle.Prices {
		if (params.City == nil || string(*params.City) == c.City) &&
			(params.Item == nil || string(*params.Item) == c.Item) {
			list = append(list, c)
		}
	}

	if wantsCSV(ctx, (*string)(params.Format)) {
		body := pricesCSV(list)
		return api.ListPrices200TextcsvResponse{Body: body, ContentLength: int64(body.Len())}, nil
	}
	out := api.ListPrices200JSONResponse{ValidUntil: cycle.End, Prices: make([]api.Price, 0, len(list))}
	for _, c := range list {
		out.Prices = append(out.Prices, api.Price{
			City:               api.City(c.City),
			Item:               api.Item(c.Item),
			Price:              c.Price,
			PricePct:           c.PricePct,
			CurrentStock:       c.CurrentStock,
			MaxStock:           c.MaxStock,
			CapturedAt:         c.CapturedAt,
			Readings:           c.Readings,
			Conflict:           c.Conflict,
			EditedBy:           (*api.Editor)(c.EditedBy),
			PriceSource:        apiRef(&c.PriceSource),
			CurrentStockSource: apiRef(c.CurrentStockSource),
			MaxStockSource:     apiRef(c.MaxStockSource),
		})
	}
	return out, nil
}

// pricesCSV renders prices with the contract's columns: the Price fields,
// with each source as the id of its observation, empty when it is null.
func pricesCSV(list []prices.Price) *bytes.Buffer {
	rows := make([][]string, 0, len(list)+1)
	rows = append(rows, []string{"city", "item", "price", "price_pct", "max_stock", "current_stock", "captured_at",
		"readings", "conflict", "edited_by", "price_source_observation_id", "current_stock_source_observation_id",
		"max_stock_source_observation_id"})
	for _, c := range list {
		rows = append(rows, []string{
			c.City, c.Item, strconv.Itoa(c.Price), strconv.Itoa(c.PricePct),
			optional(c.MaxStock, strconv.Itoa), optional(c.CurrentStock, strconv.Itoa),
			c.CapturedAt.Format(time.RFC3339), strconv.Itoa(c.Readings), strconv.FormatBool(c.Conflict),
			optional(c.EditedBy, func(s string) string { return s }),
			c.PriceSource.ObservationID,
			optional(c.CurrentStockSource, func(r prices.Ref) string { return r.ObservationID }),
			optional(c.MaxStockSource, func(r prices.Ref) string { return r.ObservationID }),
		})
	}
	return renderCSV(rows)
}

// optional formats *v, or is empty when v is nil.
func optional[T any](v *T, format func(T) string) string {
	if v == nil {
		return ""
	}
	return format(*v)
}

func apiRef(r *prices.Ref) *api.ReadingRef {
	if r == nil {
		return nil
	}
	return &api.ReadingRef{ObservationId: r.ObservationID, ReadingId: r.ReadingID}
}
