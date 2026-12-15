# syntax=docker/dockerfile:1
# Image of the Go price server, with the built web app it serves at /. Built
# by compose.yaml, or by hand:
#
#   docker build -f server/Dockerfile -t uw-server .   # from the repository root
#
# The build context is the repository root so that the image can build the
# web app (frontend/) and copy the shared result-document schema (api/) and
# the shared rules file (rules/); server/Dockerfile.dockerignore limits what
# is sent.

# The web app, built as in CI (`npm run build`: typecheck, then Vite) into
# /src/frontend/dist.
FROM node:22.24.0-alpine@sha256:2dcba0c1231f6aeb65339ab6c76a46f4c1e5f697de5a48243abdcbf50edbc498 AS web

WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY frontend/ ./
# The game data the app imports from ../rules.
COPY rules/rules.json /src/rules/
RUN npm run build

FROM golang:1.27.2-alpine@sha256:f92b6ef800e499660581efdabdf25d9d817a9d124eaf900924f0504e7e27e12d AS build

WORKDIR /src
COPY server/go.mod server/go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY server/ ./
# The shared result-document schema, which complete_job validates against,
# over the server's copy.
COPY api/result-document.schema.json internal/db/
# The shared rules file and its schema, as the server's built-in game data,
# over the server's copies.
COPY rules/rules.json rules/rules.schema.json internal/rules/
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/server ./cmd/server

FROM gcr.io/distroless/static-debian13:nonroot@sha256:8ce6dd87e9823c5b48dcfb2c8604714ccb351ce59607327bcc4957448da279b5
COPY --from=build /out/server /server
COPY --from=web /src/frontend/dist /web
ENV WEB_DIR=/web
USER nonroot:nonroot
EXPOSE 8080
ENTRYPOINT ["/server"]
