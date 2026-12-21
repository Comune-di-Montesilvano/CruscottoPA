#!/usr/bin/env bash
# Smoke test dell'immagine prima di pubblicarne i tag (release.yml, job smoke). Avvia il
# container con le stesse restrizioni di docker-compose.yml (filesystem in sola lettura,
# tmpfs /tmp, cap_drop ALL, no-new-privileges, /data su volume nominato), LDAP_HOST=mock e
# SESSION_SECRET casuale; attende l'healthcheck e controlla:
#   - GET /health = {"status":"ok","version":"<attesa, senza v>"};
#   - GET / = 200;
#   - il processo scrive in /data (DB SQLite) e in /tmp;
#   - nessuna riga level=ERROR nel log.
# Container e volume rimossi in ogni caso.
#
#   scripts/smoke-image.sh <immagine[@digest]> <versione attesa>
#   CONTAINER_CLI=podman scripts/smoke-image.sh ...
set -euo pipefail

IMG="${1:?uso: $0 <immagine> <versione attesa>}"
WANT="${2:?versione attesa mancante}"
# /health risponde senza la "v" del tag (la aggiungono i template).
WANT="${WANT#v}"
CLI="${CONTAINER_CLI:-docker}"
NAME="cruscottopa-smoke-$$"
VOL="$NAME-data"
PORT="${SMOKE_PORT:-18080}"

cleanup() {
  "$CLI" rm -f "$NAME" >/dev/null 2>&1 || true
  "$CLI" volume rm "$VOL" >/dev/null 2>&1 || true
}
trap cleanup EXIT

"$CLI" volume create "$VOL" >/dev/null
"$CLI" run -d --name "$NAME" \
  --read-only --tmpfs /tmp:mode=1777 \
  --cap-drop ALL --security-opt no-new-privileges:true \
  -v "$VOL:/data" -p "127.0.0.1:$PORT:8080" \
  -e LDAP_HOST=mock -e SECURE_COOKIES=false -e SENTRY_DSN= \
  -e SESSION_SECRET="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')" \
  "$IMG" >/dev/null

status=
for _ in $(seq 1 30); do
  status=$("$CLI" inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$NAME")
  [[ "$status" == healthy ]] && break
  if [[ "$("$CLI" inspect --format '{{.State.Running}}' "$NAME")" != true ]]; then break; fi
  sleep 2
done
if [[ "$status" != healthy ]]; then
  echo "::error::container non healthy (stato: $status)"
  "$CLI" logs "$NAME" 2>&1 | tail -n 50
  exit 1
fi

fail=0
health=$(curl -fsS "http://127.0.0.1:$PORT/health")
echo "GET /health → $health"
if [[ "$(jq -r '.status' <<<"$health")" != ok || "$(jq -r '.version' <<<"$health")" != "$WANT" ]]; then
  echo "::error::/health inatteso: $health (atteso status ok, version $WANT)"
  fail=1
fi

code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/" || true)
echo "GET / → $code"
[[ "$code" == 200 ]] || { echo "::error::GET / = $code (atteso 200)"; fail=1; }

# /data (volume) e /tmp (tmpfs) scrivibili dall'utente del container, il resto no.
if ! "$CLI" exec "$NAME" sh -c 'test -s /data/cruscotto.db && touch /data/.smoke /tmp/.smoke && rm /data/.smoke /tmp/.smoke'; then
  echo "::error::/data o /tmp non scrivibili"
  fail=1
fi
if "$CLI" exec "$NAME" sh -c 'touch /app/.smoke' 2>/dev/null; then
  echo "::error::filesystem del container scrivibile (atteso read_only)"
  fail=1
fi

logs=$("$CLI" logs "$NAME" 2>&1)
if grep -q 'level=ERROR' <<<"$logs"; then
  echo "::error::errori nel log del container"
  grep 'level=ERROR' <<<"$logs" | head -n 20
  fail=1
fi

[[ $fail -eq 0 ]] && echo "Smoke test ok: $IMG ($WANT)"
exit $fail
