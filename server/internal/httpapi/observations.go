package httpapi

import (
	"context"
	"errors"
	"strconv"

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
		Version:      o.Version,
		Kind:         api.ObservationKind(summary.Kind),
		Status:       summary.Status,
		FileName:     summary.FileName,
		MediaUrl:     summary.MediaUrl,
		PreviewUrl:   summary.PreviewUrl,
		UploadedAt:   summary.UploadedAt,
		CapturedAt:   summary.CapturedAt,
		CurrentCycle: summary.CurrentCycle,
		Language:     summary.Language,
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
	if o.FirstFrameMs != nil {
		url := frameURL(o.ID, *o.FirstFrameMs)
		out.PreviewUrl = &url
	}
	if o.Language != nil {
		language := api.Language(*o.Language)
		out.Language = &language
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

// frameURL is where the picture of a recording's frame is served, if there is
// one. Clients add the token, as for mediaURL.
func frameURL(observationID string, frameMs int) string {
	return BasePath + "/observations/" + observationID + "/frames/" + strconv.Itoa(frameMs)
}

func apiReading(r observations.Reading) api.Reading {
	out := api.Reading{
		Id:        r.ID,
		Status:    api.ReadingStatus(r.Status),
		Partial:   &r.Partial,
		Locations: make([]api.Location, 0, len(r.Locations)),
		Warnings:  r.Warnings,
		EditedAt:  r.EditedAt,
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
	for _, l := range r.Locations {
		out.Locations = append(out.Locations, api.Location{FrameMs: l.FrameMs, Bbox: l.Bbox, Matches: l.Matches})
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
