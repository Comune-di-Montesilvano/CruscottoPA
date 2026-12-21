# ── Stage 0: Editor dell'admin (Node solo qui) ───────────────────────────────
# Immagini base fissate per digest: Dependabot (docker) aggiorna il digest dello stesso tag;
# il cambio di tag (es. alpine 3.24 → 3.25) resta una PR manuale.
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS editor
WORKDIR /w
COPY web/editor/package.json web/editor/pnpm-lock.yaml web/editor/pnpm-workspace.yaml web/editor/install-pnpm.sh ./
# pnpm alla versione di packageManager, sha512 verificato (install-pnpm.sh): da Node 25
# corepack non è più incluso.
RUN sh install-pnpm.sh \
 && CI=true pnpm install --frozen-lockfile
COPY web/editor/ ./
RUN OUT_DIR=/out pnpm build

# ── Stage 1: Builder ────────────────────────────────────────────────────────
FROM golang:1.27-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS builder

WORKDIR /build

# Cache dependencies layer
COPY go.mod go.sum ./
RUN go mod download

# Copy source
COPY . .

# modernc.org/sqlite è pure-Go: CGO disabilitato → binario statico, niente gcc.
# VERSION arriva dal tag git (release.yml); VERSION_SUFFIX="-DEV" per build locali
# (docker-compose.override.yml), così in UI si distingue un'immagine non ufficiale.
ARG VERSION=dev
ARG VERSION_SUFFIX=""
RUN CGO_ENABLED=0 GOOS=linux \
  go build \
  -ldflags="-s -w -X main.AppVersion=${VERSION}${VERSION_SUFFIX}" \
  -trimpath \
  -o cruscottopa \
  ./cmd/server

# ── Stage 2: Runtime ─────────────────────────────────────────────────────────
FROM alpine:3.24@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf

ARG VERSION=dev
LABEL org.opencontainers.image.version="${VERSION}"

# PKG_REFRESH (data del giorno, passata da release.yml) invalida la cache del layer una
# volta al giorno: `apk upgrade` prende le patch di sicurezza Alpine anche prima che
# l'immagine base venga ripubblicata (come ComunicaPA).
# UID/GID fissi non root: compatibile con Podman rootless (nessuna porta < 1024,
# nessun privilegio richiesto) e con volumi nominati.
ARG PKG_REFRESH=none
RUN apk upgrade --no-cache && apk add --no-cache ca-certificates tzdata \
  && addgroup -g 1001 cruscottopa \
  && adduser -D -u 1001 -G cruscottopa cruscottopa \
  && mkdir -p /data \
  && chown cruscottopa:cruscottopa /data

WORKDIR /app

ENV DB_PATH=/data/cruscotto.db \
  UPLOAD_DIR=/data/uploads \
  PORT=8080 \
  TZ=Europe/Rome

COPY --from=builder /build/cruscottopa .
COPY web/ ./web/
COPY --from=editor /out/ ./web/static/vendor/

# /data va montato come volume NOMINATO (non bind mount, vedi docker-compose.yml)
VOLUME ["/data"]

USER cruscottopa

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["/app/cruscottopa", "-healthcheck"]

ENTRYPOINT ["/app/cruscottopa"]
