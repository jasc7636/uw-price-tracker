package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"

	"uncharted-waters/server/internal/access"
	"uncharted-waters/server/internal/api"
	"uncharted-waters/server/internal/observations"
)

// UpdateObservation corrects, adds and deletes readings of an observation
// and changes its capture time, all or nothing, and returns the observation
// as it is now.
func (s *Server) UpdateObservation(ctx context.Context, req api.UpdateObservationRequestObject) (api.UpdateObservationResponseObject, error) {
	p, ok := principalFrom(ctx)
	if !ok {
		return nil, errors.New("UpdateObservation without a principal")
	}
	change, errs := parsePatch(req.Body)
	if len(errs) > 0 {
		return api.UpdateObservation400ApplicationProblemPlusJSONResponse{
			BadRequestApplicationProblemPlusJSONResponse: api.BadRequestApplicationProblemPlusJSONResponse(
				newProblem(http.StatusBadRequest, problemBadRequest, "The change isn't well-formed.", errs...)),
		}, nil
	}

	editor := observations.EditorAdmin
	if p.Role == access.RoleEdit {
		editor = observations.EditorUploader
	}
	at := s.now().UTC().Truncate(time.Microsecond)
	err := s.observations.Edit(ctx, p.AllianceID, req.Oid, p.EditToken, editor, at, change)
	var o api.Observation
	if err == nil {
		o, err = s.observation(ctx, p.AllianceID, req.Oid) // ErrNotFound when deleted meanwhile
	}
	invalid, isInvalid := errors.AsType[*observations.InvalidError](err)
	edited, isEdited := errors.AsType[*observations.EditedError](err)
	switch {
	case isInvalid:
		errs := fieldErrors(invalid.Problems)
		return api.UpdateObservation422ApplicationProblemPlusJSONResponse{
			UnprocessableApplicationProblemPlusJSONResponse: api.UnprocessableApplicationProblemPlusJSONResponse(
				newProblem(http.StatusUnprocessableEntity, problemValidation, "Some values fail the rules; nothing was changed.", errs...)),
		}, nil
	case isEdited:
		return api.UpdateObservation409ApplicationProblemPlusJSONResponse(newProblem(http.StatusConflict, problemReadingEdited,
			"Somebody has edited a reading meanwhile; nothing was changed.", fieldErrors(edited.Problems)...)), nil
	case errors.Is(err, observations.ErrNotFound):
		return api.UpdateObservation404ApplicationProblemPlusJSONResponse{
			NotFoundApplicationProblemPlusJSONResponse: api.NotFoundApplicationProblemPlusJSONResponse(observationNotFound()),
		}, nil
	case errors.Is(err, observations.ErrForbidden):
		return api.UpdateObservation403ApplicationProblemPlusJSONResponse{
			ForbiddenApplicationProblemPlusJSONResponse: api.ForbiddenApplicationProblemPlusJSONResponse(notCovered()),
		}, nil
	case errors.Is(err, observations.ErrBusy):
		return api.UpdateObservation409ApplicationProblemPlusJSONResponse(newProblem(http.StatusConflict, problemConflict,
			"The observation is still queued or being processed; edit it once it is done.")), nil
	case err != nil:
		return nil, err
	}
	return api.UpdateObservation200JSONResponse(o), nil
}

// fieldErrors are the problems of a change as an answer has them.
func fieldErrors(problems []observations.FieldProblem) []fieldError {
	var errs []fieldError
	for _, p := range problems {
		errs = append(errs, fieldError{Pointer: p.Pointer, Detail: p.Detail})
	}
	return errs
}

// DeleteObservation removes an observation with its readings, its media file
// and its pictures.
func (s *Server) DeleteObservation(ctx context.Context, req api.DeleteObservationRequestObject) (api.DeleteObservationResponseObject, error) {
	p, ok := principalFrom(ctx)
	if !ok {
		return nil, errors.New("DeleteObservation without a principal")
	}
	err := s.deleteObservation(ctx, p.AllianceID, req.Oid, p.EditToken)
	switch {
	case errors.Is(err, observations.ErrNotFound):
		return api.DeleteObservation404ApplicationProblemPlusJSONResponse{
			NotFoundApplicationProblemPlusJSONResponse: api.NotFoundApplicationProblemPlusJSONResponse(observationNotFound()),
		}, nil
	case errors.Is(err, observations.ErrForbidden):
		return api.DeleteObservation403ApplicationProblemPlusJSONResponse{
			ForbiddenApplicationProblemPlusJSONResponse: api.ForbiddenApplicationProblemPlusJSONResponse(notCovered()),
		}, nil
	case err != nil:
		return nil, err
	}
	return api.DeleteObservation204Response{}, nil
}

// deleteObservation removes an observation with its readings, then its media
// file and its pictures. Files that can't be removed are left to the media
// cleanup. editToken and the errors are those of observations.Store.Delete.
func (s *Server) deleteObservation(ctx context.Context, allianceID, id string, editToken int64) error {
	path, err := s.observations.Delete(ctx, allianceID, id, editToken)
	if err != nil {
		return err
	}
	if path != "" {
		if err := s.media.Delete(path); err != nil {
			s.logger.WarnContext(ctx, "deleting a media file failed; the cleanup removes it later",
				"observation", id, "error", err)
		}
	}
	if err := s.media.DeletePictures(allianceID, id); err != nil {
		s.logger.WarnContext(ctx, "deleting pictures failed; the cleanup removes them later",
			"observation", id, "error", err)
	}
	return nil
}

// observationNotFound is the problem for an observation the alliance
// doesn't have.
func observationNotFound() api.Problem {
	return newProblem(http.StatusNotFound, problemNotFound, "The alliance has no such observation.")
}

// notCovered is the problem for an edit token used on an observation of
// another upload.
func notCovered() api.Problem {
	return newProblem(http.StatusForbidden, problemForbidden,
		"This edit token covers only the observations of the upload it came with.")
}

// parsePatch turns a PATCH body into a change. The contract's update,
// delete and add entries have no discriminator, so they are told apart by
// their fields: id with delete deletes, id alone updates, no id adds. A body
// that doesn't match the contract's shapes gives errors pointing at the
// offending part; the values themselves are checked by the rules later.
func parsePatch(body *api.ObservationPatch) (observations.Change, []fieldError) {
	var c observations.Change
	var errs []fieldError
	bad := func(pointer, format string, args ...any) {
		errs = append(errs, fieldError{Pointer: pointer, Detail: fmt.Sprintf(format, args...)})
	}
	if body == nil || (body.CapturedAt == nil && body.Readings == nil) {
		bad("", "Give captured_at, readings or both.")
		return c, errs
	}
	if body.CapturedAt != nil {
		t := body.CapturedAt.UTC().Truncate(time.Microsecond)
		c.CapturedAt = &t
	}
	if body.Readings == nil {
		return c, nil
	}
	if len(*body.Readings) == 0 {
		bad("/readings", "readings may not be empty.")
	}
	for i, item := range *body.Readings {
		pointer := fmt.Sprintf("/readings/%d", i)
		raw, err := item.MarshalJSON()
		if err != nil {
			return c, append(errs, fieldError{Pointer: pointer, Detail: err.Error()})
		}
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(raw, &fields); err != nil || fields == nil {
			bad(pointer, "Each entry of readings must be an object.")
			continue
		}
		rc, entryErrs := parseReadingChange(pointer, fields)
		errs = append(errs, entryErrs...)
		c.Readings = append(c.Readings, rc)
	}
	return c, errs
}

// The fields of each kind of reading change.
var (
	updateFields = []string{"id", "city", "item", "price", "price_pct", "stock", "if_unedited"}
	deleteFields = []string{"id", "delete"}
	addFields    = []string{"city", "item", "price", "price_pct", "stock"}
	addRequired  = []string{"city", "item", "price", "price_pct"}
)

// parseReadingChange turns one entry of readings, at pointer in the body,
// into a reading change, or gives the ways its shape is wrong.
func parseReadingChange(pointer string, fields map[string]json.RawMessage) (observations.ReadingChange, []fieldError) {
	var rc observations.ReadingChange
	var errs []fieldError
	bad := func(field, format string, args ...any) {
		p := pointer
		if field != "" {
			p += "/" + field
		}
		errs = append(errs, fieldError{Pointer: p, Detail: fmt.Sprintf(format, args...)})
	}
	decode := func(field string, v any) bool {
		if err := json.Unmarshal(fields[field], v); err != nil {
			bad(field, "%s has the wrong type.", field)
			return false
		}
		return true
	}

	allowed := addFields
	_, hasID := fields["id"]
	if hasID {
		if decode("id", &rc.ID) && rc.ID == "" {
			bad("id", "id may not be empty.")
		}
		allowed = updateFields
		if _, ok := fields["delete"]; ok {
			var del bool
			if decode("delete", &del) && !del {
				bad("delete", "delete can only be true; leave it out to update the reading.")
			}
			rc.Delete = true
			allowed = deleteFields
		} else if len(fields) < 2 {
			bad("", "Give the fields to change, or delete: true.")
		}
	}
	for name := range fields {
		if !slices.Contains(allowed, name) {
			bad(name, "%s isn't allowed here.", name)
		}
	}
	if !hasID {
		for _, required := range addRequired {
			if _, ok := fields[required]; !ok {
				bad(required, "An added reading needs %s.", strings.Join(addRequired, ", "))
				break
			}
		}
	}
	if rc.Delete {
		return rc, errs
	}

	if _, ok := fields["if_unedited"]; ok {
		if decode("if_unedited", &rc.IfUnedited) && !rc.IfUnedited {
			bad("if_unedited", "if_unedited can only be true; leave it out to update the reading in any case.")
		}
	}
	f := &rc.Fields
	nonNull := func(name string, v any) bool {
		raw, ok := fields[name]
		if !ok {
			return false
		}
		if bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
			bad(name, "%s may not be null.", name)
			return false
		}
		decode(name, v)
		return true
	}
	var city, item string
	var price, pct int
	if nonNull("city", &city) {
		f.City = &city
	}
	if nonNull("item", &item) {
		f.Item = &item
	}
	if nonNull("price", &price) {
		f.Price = &price
	}
	if nonNull("price_pct", &pct) {
		f.PricePct = &pct
	}
	if _, ok := fields["stock"]; ok {
		f.StockSet = true // null too: the stock isn't known
		decode("stock", &f.Stock)
	}
	return rc, errs
}
