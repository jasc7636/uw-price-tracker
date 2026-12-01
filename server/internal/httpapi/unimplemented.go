package httpapi

import (
	"context"
	"errors"

	"uncharted-waters/server/internal/api"
)

// errNotImplemented is answered with a 501 problem.
var errNotImplemented = errors.New("not implemented yet")

// unimplemented answers every operation of the contract with 501 Not
// Implemented. Server embeds it and overrides the operations that are built;
// remove a method here once Server implements it.
type unimplemented struct{}

func (unimplemented) DeleteAlliance(context.Context, api.DeleteAllianceRequestObject) (api.DeleteAllianceResponseObject, error) {
	return nil, errNotImplemented
}

func (unimplemented) RotateAllianceLinks(context.Context, api.RotateAllianceLinksRequestObject) (api.RotateAllianceLinksResponseObject, error) {
	return nil, errNotImplemented
}

func (unimplemented) GetCoverage(context.Context, api.GetCoverageRequestObject) (api.GetCoverageResponseObject, error) {
	return nil, errNotImplemented
}

func (unimplemented) ListObservations(context.Context, api.ListObservationsRequestObject) (api.ListObservationsResponseObject, error) {
	return nil, errNotImplemented
}

func (unimplemented) DeleteObservation(context.Context, api.DeleteObservationRequestObject) (api.DeleteObservationResponseObject, error) {
	return nil, errNotImplemented
}

func (unimplemented) GetObservation(context.Context, api.GetObservationRequestObject) (api.GetObservationResponseObject, error) {
	return nil, errNotImplemented
}

func (unimplemented) UpdateObservation(context.Context, api.UpdateObservationRequestObject) (api.UpdateObservationResponseObject, error) {
	return nil, errNotImplemented
}

func (unimplemented) GetObservationMedia(context.Context, api.GetObservationMediaRequestObject) (api.GetObservationMediaResponseObject, error) {
	return nil, errNotImplemented
}

func (unimplemented) ListPrices(context.Context, api.ListPricesRequestObject) (api.ListPricesResponseObject, error) {
	return nil, errNotImplemented
}

func (unimplemented) ListRoutes(context.Context, api.ListRoutesRequestObject) (api.ListRoutesResponseObject, error) {
	return nil, errNotImplemented
}

func (unimplemented) CreateUpload(context.Context, api.CreateUploadRequestObject) (api.CreateUploadResponseObject, error) {
	return nil, errNotImplemented
}
