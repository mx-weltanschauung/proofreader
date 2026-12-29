# syntax=docker/dockerfile:1

FROM golang:1.26.12 AS build
ARG COMMIT=unknown
WORKDIR /src
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags "-X main.Commit=$COMMIT" -o /out/server ./cmd/server
RUN CGO_ENABLED=0 GOOS=linux go build -o /out/migrate ./cmd/migrate

RUN CGO_ENABLED=0 GOOS=linux go build -o /out/import-release-notes ./cmd/import-release-notes

FROM debian:bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends poppler-utils djvulibre-bin webp ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /out/server /app/server
COPY --from=build /out/migrate /app/migrate
COPY --from=build /out/import-release-notes /app/import-release-notes
COPY internal/database/migrations /app/internal/database/migrations
EXPOSE 8080
CMD ["/app/server"]
