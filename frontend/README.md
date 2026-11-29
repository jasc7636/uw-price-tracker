# Frontend

Web app for the alliance members. Not started yet.

The built files are served by the Go server from `/`, on the same origin as the API (`/api/v1`). The app reads the capability token from `location.hash`, removes it from the address bar and sends it as `Authorization: Bearer …` on every API call.
