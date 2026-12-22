#!/usr/bin/env bash
# Note di rilascio: docs/releases/<versione>.md, scritte a mano nella PR che alza la versione
# in publiccode.yml. release.yml le richiede prima di buildare un tag e le pubblica come
# release GitHub (OpenSSF Baseline OSPS-BR-04.01). Preso da ComunicaPA, un'immagine sola.
#
#   scripts/release-notes.sh check vX.Y.Z      file presente e con le sezioni obbligatorie
#   scripts/release-notes.sh check-publiccode  come sopra, per la softwareVersion di publiccode.yml
#   scripts/release-notes.sh body vX.Y.Z <digest>  testo della release GitHub (note + digest)
set -euo pipefail

IMAGE=ghcr.io/comune-di-montesilvano/cruscottopa
DIR=${RELEASE_NOTES_DIR:-docs/releases}

check() {
  local version=$1 file="$DIR/$1.md" errors=0
  if [[ ! "$version" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    echo "::error::Versione non valida: $version (atteso vX.Y.Z)"
    return 1
  fi
  if [[ ! -f "$file" ]]; then
    echo "::error file=$file::Note di rilascio mancanti: crea $file (modello in $DIR/README.md)"
    return 1
  fi
  # Righe intere, CR finale tollerato (file salvati con CRLF).
  for heading in '## Changelog' '### Sicurezza'; do
    if ! grep -qx "$heading" < <(tr -d '\r' < "$file"); then
      echo "::error file=$file::Manca il titolo «$heading»"
      errors=1
    fi
  done
  # Sezione Sicurezza mai vuota: o le modifiche o una riga che dice che non ce ne sono.
  if [[ $errors -eq 0 ]] && ! tr -d '\r' < "$file" \
      | awk '/^### Sicurezza$/{s=1; next} /^#/{s=0} s && NF {found=1} END{exit !found}'; then
    echo "::error file=$file::«### Sicurezza» vuota: elencare le modifiche o scrivere «Nessuna modifica di sicurezza.»"
    errors=1
  fi
  [[ $errors -eq 0 ]] && echo "Note di rilascio $version: ok ($file)"
  return $errors
}

body() {
  local version=$1 digest=$2
  check "$version" >&2
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "::error::digest non valido: $digest" >&2; return 1; }
  tr -d '\r' < "$DIR/$version.md"
  printf '\n## Immagine\n\n- `%s:%s@%s`\n' "$IMAGE" "$version" "$digest"
  printf '\nFirmata con cosign (keyless), con provenance SLSA e SBOM. Verifica:\n\n'
  printf '```sh\ngh attestation verify oci://%s@%s -R Comune-di-Montesilvano/CruscottoPA\n' "$IMAGE" "$digest"
  printf 'cosign verify %s@%s \\\n' "$IMAGE" "$digest"
  printf '  --certificate-identity-regexp '\''^https://github.com/Comune-di-Montesilvano/CruscottoPA/\\.github/workflows/release\\.yml@refs/(tags/v.*|heads/main)$'\'' \\\n'
  printf '  --certificate-oidc-issuer https://token.actions.githubusercontent.com\n```\n'
  printf '\nOppure `scripts/verify-images.sh %s` (firma e attestazioni), o `VERIFY_IMAGES=true` nelle variabili dello stack: il container parte solo con la firma valida.\n' "$version"
}

case "${1:-}" in
  check)
    check "${2:?versione mancante}"
    ;;
  body)
    body "${2:?versione mancante}" "${3:?digest mancante}"
    ;;
  check-publiccode)
    version=$(tr -d '\r' < publiccode.yml | sed -n 's/^softwareVersion: *"\{0,1\}\([^"]*\)"\{0,1\} *$/\1/p')
    # publiccode.yml usa la versione senza "v" (0.28.1), i tag e le note il prefisso.
    check "v${version#v}"
    ;;
  *)
    echo "Uso: $0 check vX.Y.Z | check-publiccode | body vX.Y.Z <digest>" >&2
    exit 2
    ;;
esac
