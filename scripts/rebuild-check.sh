#!/usr/bin/env bash
# Rebuild giornaliero di `latest` (release.yml, schedule e dry_run): cerca una causa reale
# per ricostruire l'immagine `latest` attuale. Preso da ComunicaPA, ridotto a un'immagine.
#   a. commit su main successivi alla label org.opencontainers.image.revision (codice e
#      merge Dependabot: gomod, npm dell'editor, immagini base per digest, Actions);
#   b. patch di sistema disponibili: `apk list -u` dentro l'immagine;
#   c. Trivy (DB aggiornato): vulnerabilita' HIGH/CRITICAL con fix.
# Nessuna causa → skip=true. Un controllo che non riesce a verificare conta come causa (si
# ricostruisce): mai uno skip per un errore.
#
# Output (GITHUB_OUTPUT): skip, reason (cause, per la label cruscottopa.rebuild.reason).
# Esito di ogni controllo in GITHUB_STEP_SUMMARY e nel log.
#
#   MAIN_REF=origin/main scripts/rebuild-check.sh    # richiede docker, git, jq, trivy
set -euo pipefail

REPO="ghcr.io/comune-di-montesilvano/cruscottopa"
MAIN_REF="${MAIN_REF:-origin/main}"
OUT="${GITHUB_OUTPUT:-/dev/null}"
SUMMARY="${GITHUB_STEP_SUMMARY:-/dev/null}"
# Stesse regole della scansione bloccante di release.yml (solo fix disponibili, stesse eccezioni).
TRIVY_ARGS=(image --quiet --skip-db-update --scanners vuln --ignore-unfixed --format json
  --ignorefile .trivyignore)

# Primi 5 elementi (uno per riga) separati da virgola, poi "+N": la label resta corta.
short() { awk 'NF && ++n <= 5 { printf "%s%s", (n > 1 ? ", " : ""), $0 } END { if (n > 5) printf ", +%d", n - 5 }'; }
count() { awk 'NF { n++ } END { print n + 0 }'; }

db_ok=true
trivy image --download-db-only --quiet || db_ok=false

a=no b=no c=no
ref="$REPO:latest"
if ! docker pull -q "$REPO:latest" >/dev/null; then
  a="latest assente o non leggibile"
else
  # Per digest: Trivy e i container lavorano sull'immagine esatta di latest.
  digests=$(docker inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$REPO:latest")
  ref=$(grep -m1 "^$REPO@" <<<"$digests")
  rev=$(docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$REPO:latest")

  # a. Commit su main dopo la revision di latest.
  if [[ -z "$rev" ]]; then
    a="label revision assente"
  elif git cat-file -e "$rev^{commit}" 2>/dev/null; then
    n=$(git rev-list --count "$rev..$MAIN_REF")
    if ((n > 0)); then a="$n commit dopo ${rev:0:7}"; fi
  else
    a="revision ${rev:0:7} non trovata nel repo"
  fi

  # b. Patch di sistema (Alpine). Root solo nel container usa e getta: l'indice va scritto.
  if list=$(docker run --rm --user 0 --entrypoint sh "$ref" -c 'apk update -q >/dev/null && apk list -u 2>/dev/null'); then
    pkgs=$(grep -F 'upgradable from' <<<"$list" | awk '{ print $1 }' || true)
    n=$(count <<<"$pkgs")
    if ((n > 0)); then b="$n pacchetti alpine aggiornabili ($(short <<<"$pkgs"))"; fi
  else
    b="errore aggiornamento indice apk"
  fi

  # c. Vulnerabilita' HIGH/CRITICAL con fix.
  if ! $db_ok; then
    c="errore download DB Trivy"
  elif ids=$(trivy "${TRIVY_ARGS[@]}" --severity HIGH,CRITICAL "$ref" \
      | jq -r '[.Results[]?.Vulnerabilities[]?.VulnerabilityID] | unique | .[]'); then
    n=$(count <<<"$ids")
    if ((n > 0)); then c="$n HIGH/CRITICAL con fix ($(short <<<"$ids"))"; fi
  else
    c="errore Trivy"
  fi
fi

causes=()
cells=()
for k in a b c; do
  case $k in a) v=$a ;; b) v=$b ;; c) v=$c ;; esac
  if [[ "$v" == no ]]; then
    cells+=("✅ no")
  else
    causes+=("$k: $v")
    [[ "$v" == errore* || "$v" == *revision* || "$v" == *assente* ]] && cells+=("⚠️ $v") || cells+=("🔁 $v")
  fi
done

skip=true
reason=
if ((${#causes[@]})); then
  skip=false
  joined=$(printf '%s; ' "${causes[@]}")
  reason=${joined%; }
fi

{
  echo "skip=$skip"
  echo "reason=$reason"
} >>"$OUT"

{
  echo "## Rebuild di latest: controllo cause"
  echo
  echo "main: \`$(git rev-parse --short "$MAIN_REF")\`"
  echo
  echo "| Immagine (latest) | a. commit su main | b. patch di sistema | c. Trivy HIGH/CRITICAL con fix |"
  echo "|---|---|---|---|"
  echo "| \`${ref##*@}\` | ${cells[0]} | ${cells[1]} | ${cells[2]} |"
  echo
  if $skip; then
    echo "**Esito: skip** — nessuna causa, \`latest\` resta invariato."
  else
    echo "**Esito: rebuild** — $reason"
  fi
} | tee -a "$SUMMARY"
