package httpapi

import (
	"context"
	"errors"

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
	o, err := s.observation(ctx, p.AllianceID, req.Oid)
	if errors.Is(err, observations.ErrNotFound) {
		return api.GetObservation404ApplicationProblemPlusJSONResponse{
			NotFoundApplicationProblemPlusJSONResponse: api.NotFoundApplicationProblemPlusJSONResponse(observationNotFound()),
		}, nil
	}
	if err != nil {
		return nil, err
	}
	return api.GetObservation200JSONResponse(o), nil
}

// observation returns the alliance's observation id with its readings, or
// observations.ErrNotFound. Reading statuses are calculated now, against
// the current prices.
func (s *Server) observation(ctx context.Context, allianceID, id string) (api.Observation, error) {
	cycle, err := s.currentCycle(ctx, allianceID)
	if err != nil {
		return api.Observation{}, err
	}
	o, err := s.observations.Get(ctx, allianceID, id, cycle)
	if err != nil {
		return api.Observation{}, err
	}

	summary := apiSummary(o.Summary)
	out := api.Observation{
		Id:           summary.Id,
		Kind:         api.ObservationKind(summary.Kind),
		Status:       summary.Status,
		FileName:     summary.FileName,
		MediaUrl:     summary.MediaUrl,
		UploadedAt:   summary.UploadedAt,
		CapturedAt:   summary.CapturedAt,
		CurrentCycle: summary.CurrentCycle,
		Screens:      summary.Screens,
		Cities:       summary.Cities,
		Summary:      summary.Summary,
		EditedBy:     summary.EditedBy,
		Error:        o.Error,
		ProcessingMs: o.ProcessingMs,
		Readings:     make([]api.Reading, 0, len(o.Readings)),
	}
	for _, r := range o.Readings {
		out.Readings = append(out.Readings, apiReading(r))
	}
	return out, nil
}

// currentCycle is the current price cycle with the alliance's prices in it.
func (s *Server) currentCycle(ctx context.Context, allianceID string) (observations.Cycle, error) {
	start, end := s.schedule.Cycle(s.now())
	readings, err := s.observations.CycleReadings(ctx, allianceID, start, end)
	if err != nil {
		return observations.Cycle{}, err
	}
	return observations.Cycle{Start: start, End: end, Prices: prices.Consensus(readings)}, nil
}

// apiSummary is an observation as the list shows it.
func apiSummary(o observations.Summary) api.ObservationSummary {
	out := api.ObservationSummary{
		Id:           o.ID,
		Kind:         api.ObservationSummaryKind(o.Kind),
		Status:       api.ObservationStatus(o.Status),
		FileName:     o.FileName,
		UploadedAt:   o.UploadedAt,
		CapturedAt:   o.CapturedAt,
		CurrentCycle: o.CurrentCycle,
		Screens:      make([]api.Screen, 0, len(o.Screens)),
		Cities:       make([]api.City, 0, len(o.Cities)),
		Summary: api.ObservationCounts{
			Readings: o.Counts.Readings,
			Current:  o.Counts.Current,
			Conflict: o.Counts.Conflict,
			Rejected: o.Counts.Rejected,
			Expired:  o.Counts.Expired,
			Warnings: o.Counts.Warnings,
		},
	}
	if o.MediaAvailable {
		url := mediaURL(o.ID)
		out.MediaUrl = &url
	}
	for _, sc := range o.Screens {
		out.Screens = append(out.Screens, api.Screen(sc))
	}
	for _, c := range o.Cities {
		out.Cities = append(out.Cities, api.City(c))
	}
	if o.EditedBy != nil {
		editor := api.Editor(*o.EditedBy)
		out.EditedBy = &editor
	}
	return out
}

// mediaURL is where the observation's media file is served. Clients add the
// token, as ?token= in <img> and <video> tags.
func mediaURL(observationID string) string {
	return BasePath + "/observations/" + observationID + "/media"
}

func apiReading(r observations.Reading) api.Reading {
	out := api.Reading{
		Id:       r.ID,
		Status:   api.ReadingStatus(r.Status),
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
	cycle, err := s.currentCycle(ctx, p.AllianceID)
	if err != nil {
		return nil, err
	}
	out := api.ListPrices200JSONResponse{ValidUntil: cycle.End, Prices: []api.Price{}}
	for _, c := range cycle.Prices {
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
