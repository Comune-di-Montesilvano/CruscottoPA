#!/usr/bin/env sh
# Verifica, prima del deploy, che l'immagine di un tag sia quella prodotta da release.yml
# di questo repo: firma cosign keyless e, se `gh` e' disponibile, attestazioni GitHub
# (provenance SLSA e SBOM). Stampa il digest verificato.
#
#   scripts/verify-images.sh v0.28.2           # tag da deployare (IMAGE_TAG)
#   CONTAINER_CLI=podman scripts/verify-images.sh latest
#
# Non serve cosign installato: gira nell'immagine ufficiale, fissata per digest.
# Esce con errore se l'immagine non passa: in quel caso NON aggiornare lo stack.
set -eu

TAG="${1:?uso: $0 <tag immagine, es. v0.28.2>}"
CLI="${CONTAINER_CLI:-docker}"
REPO="Comune-di-Montesilvano/CruscottoPA"
IMAGE="ghcr.io/comune-di-montesilvano/cruscottopa"
# Stessa immagine cosign del servizio verify-images di docker-compose.yml (unica fonte,
# aggiornata da Dependabot docker-compose): la variante -dev ha come entrypoint cosign.
# Script usato senza checkout del repo: COSIGN_IMAGE=<immagine@sha256:...> come override.
COMPOSE="$(dirname "$0")/../docker-compose.yml"
COSIGN=${COSIGN_IMAGE:-}
[ -n "$COSIGN" ] || [ ! -f "$COMPOSE" ] || COSIGN=$(sed -nE 's#^[[:space:]]+image: (ghcr\.io/sigstore/cosign/cosign:[^[:space:]]+@sha256:[0-9a-f]{64})[[:space:]]*$#\1#p' "$COMPOSE" | head -n1)
[ -n "$COSIGN" ] || { echo "immagine cosign non trovata in $COMPOSE (oppure COSIGN_IMAGE)" >&2; exit 1; }
# Solo firme fatte da release.yml di questo repo, su un tag v* o sul rebuild di main.
IDENTITY="^https://github.com/${REPO}/\.github/workflows/release\.yml@refs/(tags/v.*|heads/main)$"
ISSUER="https://token.actions.githubusercontent.com"

ref="${IMAGE}:${TAG}"
# La verifica risolve il tag in digest e verifica quello: il digest stampato e' quello firmato.
out=$("$CLI" run --rm "$COSIGN" verify \
  --certificate-identity-regexp "$IDENTITY" \
  --certificate-oidc-issuer "$ISSUER" \
  --output json "$ref" 2>/dev/null) || {
  echo "ERRORE: firma non valida o assente per $ref" >&2
  exit 1
}
digest=$(printf '%s' "$out" | grep -oE '"docker-manifest-digest":"sha256:[0-9a-f]{64}"' | head -n1 | cut -d'"' -f4)
[ -n "$digest" ] || { echo "ERRORE: digest non ricavato per $ref" >&2; exit 1; }

if command -v gh >/dev/null 2>&1; then
  for type in https://slsa.dev/provenance/v1 https://cyclonedx.org/bom; do
    gh attestation verify "oci://${IMAGE}@${digest}" -R "$REPO" \
      --signer-workflow "${REPO}/.github/workflows/release.yml" \
      --predicate-type "$type" >/dev/null || {
      echo "ERRORE: attestazione $type assente o non valida per $ref@$digest" >&2
      exit 1
    }
  done
else
  echo "AVVISO: gh non trovato, verificata solo la firma cosign (niente provenance/SBOM)." >&2
fi
echo "OK  ${ref}@${digest}"
echo "L'immagine $TAG è firmata da release.yml di $REPO."
