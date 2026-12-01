package httpapi

import (
	"context"
	"errors"
	"net/http"
	"time"

	"uncharted-waters/server/internal/api"
	"uncharted-waters/server/internal/observations"
	"uncharted-waters/server/internal/prices"
)

// GetObservation returns one observation of the alliance with its readings.
// Reading statuses are calculated now, against the current prices.
func (s *Server) GetObservation(ctx context.Context, req api.GetObservationRequestObject) (api.GetObservationResponseObject, error) {
	p, ok := principalFrom(ctx)
	if !ok {
		return nil, errors.New("GetObservation without a principal")
	}
	o, err := s.observations.Get(ctx, p.AllianceID, req.Oid)
	if errors.Is(err, observations.ErrNotFound) {
		return api.GetObservation404ApplicationProblemPlusJSONResponse{
			NotFoundApplicationProblemPlusJSONResponse: api.NotFoundApplicationProblemPlusJSONResponse(
				newProblem(http.StatusNotFound, problemNotFound, "The alliance has no such observation.")),
		}, nil
	}
	if err != nil {
		return nil, err
	}

	start, end := s.schedule.Cycle(s.now())
	current := !o.CapturedAt.Before(start) && o.CapturedAt.Before(end)
	consensus := map[prices.Key]prices.Price{}
	if current && len(o.Readings) > 0 {
		list, err := s.currentPrices(ctx, p.AllianceID, start, end)
		if err != nil {
			return nil, err
		}
		for _, c := range list {
			consensus[prices.Key{City: c.City, Item: c.Item}] = c
		}
	}

	out := api.GetObservation200JSONResponse{
		Id:           o.ID,
		Kind:         api.ObservationKind(o.Kind),
		Status:       api.ObservationStatus(o.Status),
		FileName:     o.FileName,
		UploadedAt:   o.UploadedAt,
		CapturedAt:   o.CapturedAt,
		CurrentCycle: current,
		Screens:      make([]api.Screen, 0, len(o.Screens)),
		Cities:       make([]api.City, 0, len(o.Cities)),
		Error:        o.Error,
		ProcessingMs: o.ProcessingMs,
		// The media endpoint comes with a later ticket; until then the file
		// isn't available through the API.
		MediaUrl: nil,
		Readings: make([]api.Reading, 0, len(o.Readings)),
	}
	for _, sc := range o.Screens {
		out.Screens = append(out.Screens, api.Screen(sc))
	}
	for _, c := range o.Cities {
		out.Cities = append(out.Cities, api.City(c))
	}
	for _, r := range o.Readings {
		reading := apiReading(r, readingStatus(r, current, consensus))
		out.Readings = append(out.Readings, reading)
		count(&out.Summary, reading)
		out.EditedBy = moreAuthoritative(out.EditedBy, reading.EditedBy)
	}
	return out, nil
}

// currentPrices is the consensus of the alliance's readings in the cycle
// [start, end).
func (s *Server) currentPrices(ctx context.Context, allianceID string, start, end time.Time) ([]prices.Price, error) {
	readings, err := s.observations.CycleReadings(ctx, allianceID, start, end)
	if err != nil {
		return nil, err
	}
	return prices.Consensus(readings), nil
}

// readingStatus is rejected as stored, expired outside the current cycle,
// else current when the reading agrees with its price and conflict when not.
func readingStatus(r observations.Reading, currentCycle bool, consensus map[prices.Key]prices.Price) api.ReadingStatus {
	switch {
	case r.Rejected:
		return api.ReadingStatusRejected
	case !currentCycle:
		return api.ReadingStatusExpired
	}
	if r.City == nil || r.City.Value == nil || r.Item == nil || r.Item.Value == nil ||
		r.Price == nil || r.Price.Value == nil || r.PricePct == nil || r.PricePct.Value == nil {
		return api.ReadingStatusConflict
	}
	p, ok := consensus[prices.Key{City: *r.City.Value, Item: *r.Item.Value}]
	if ok && p.Price == *r.Price.Value && p.PricePct == *r.PricePct.Value {
		return api.ReadingStatusCurrent
	}
	return api.ReadingStatusConflict
}

func count(c *api.ObservationCounts, r api.Reading) {
	c.Readings++
	switch r.Status {
	case api.ReadingStatusCurrent:
		c.Current++
	case api.ReadingStatusConflict:
		c.Conflict++
	case api.ReadingStatusRejected:
		c.Rejected++
	case api.ReadingStatusExpired:
		c.Expired++
	}
	if len(r.Warnings) > 0 {
		c.Warnings++
	}
}

// moreAuthoritative returns admin over uploader over nil.
func moreAuthoritative(a, b *api.Editor) *api.Editor {
	if a == nil || (b != nil && *b == api.EditorAdmin) {
		return b
	}
	return a
}

func apiReading(r observations.Reading, status api.ReadingStatus) api.Reading {
	out := api.Reading{
		Id:       r.ID,
		Status:   status,
		Partial:  &r.Partial,
		Warnings: r.Warnings,
		EditedAt: r.EditedAt,
	}
	if out.Warnings == nil {
		out.Warnings = []string{}
	}
	if r.Reason != nil {
		reason := api.ReadingReason(*r.Reason)
		out.Reason = &reason
	}
	if r.Screen != nil {
		screen := api.Screen(*r.Screen)
		out.Screen = &screen
	}
	if r.EditedBy != nil {
		editor := api.Editor(*r.EditedBy)
		out.EditedBy = &editor
	}
	if r.Bbox != nil {
		bbox := r.Bbox
		out.Location = &struct {
			Bbox    *[]int `json:"bbox,omitempty"`
			FrameMs *int   `json:"frame_ms"`
		}{Bbox: &bbox, FrameMs: r.FrameMs}
	}
	if f := r.City; f != nil {
		out.City = &api.ExtractedCity{Value: (*api.City)(f.Value), Raw: f.Raw, Confidence: f.Confidence, Engine: f.Engine}
	}
	if f := r.Item; f != nil {
		out.Item = &api.ExtractedItem{Value: (*api.Item)(f.Value), Raw: f.Raw, Confidence: f.Confidence, Engine: f.Engine}
	}
	if f := r.Price; f != nil {
		out.Price = &api.ExtractedNumber{Value: f.Value, Raw: f.Raw, Confidence: f.Confidence, Engine: f.Engine}
	}
	if f := r.PricePct; f != nil {
		out.PricePct = &api.ExtractedNumber{Value: f.Value, Raw: f.Raw, Confidence: f.Confidence, Engine: f.Engine}
	}
	if f := r.Stock; f != nil {
		out.Stock = &api.ExtractedStock{Value: f.Value, Raw: f.Raw, Confidence: f.Confidence, Engine: f.Engine}
	}
	return out
}

// ListPrices returns one price per (city, good) of the current cycle,
// calculated now from its readings.
func (s *Server) ListPrices(ctx context.Context, req api.ListPricesRequestObject) (api.ListPricesResponseObject, error) {
	p, ok := principalFrom(ctx)
	if !ok {
		return nil, errors.New("ListPrices without a principal")
	}
	if req.Params.Format != nil && *req.Params.Format == api.ListPricesParamsFormatCsv {
		return nil, errNotImplemented // CSV output comes with a later ticket
	}
	start, end := s.schedule.Cycle(s.now())
	consensus, err := s.currentPrices(ctx, p.AllianceID, start, end)
	if err != nil {
		return nil, err
	}
	out := api.ListPrices200JSONResponse{ValidUntil: end, Prices: []api.Price{}}
	for _, c := range consensus {
		if (req.Params.City != nil && string(*req.Params.City) != c.City) ||
			(req.Params.Item != nil && string(*req.Params.Item) != c.Item) {
			continue
		}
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
			EditedBy:           nil, // edits come with a later ticket
			PriceSource:        apiRef(&c.PriceSource),
			CurrentStockSource: apiRef(c.CurrentStockSource),
			MaxStockSource:     apiRef(c.MaxStockSource),
		})
	}
	return out, nil
}

func apiRef(r *prices.Ref) *api.ReadingRef {
	if r == nil {
		return nil
	}
	return &api.ReadingRef{ObservationId: r.ObservationID, ReadingId: r.ReadingID}
}
