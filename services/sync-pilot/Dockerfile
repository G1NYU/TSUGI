# The tested release, pinned to its immutable multi-platform manifest.
FROM golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS gateway
WORKDIR /src
COPY go.mod main.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /tsugi-sync-pilot .

FROM ghcr.io/syncyomi/syncyomi:v1.9.1@sha256:8feed040f809ca14c9805f21d44fc1d8a04dd04e3c250c03c61233f7e540179f
COPY --from=gateway /tsugi-sync-pilot /usr/local/bin/tsugi-sync-pilot
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/tsugi-sync-pilot"]
