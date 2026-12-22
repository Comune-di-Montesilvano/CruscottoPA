# Security Policy

## Segnalazione di una vulnerabilità

Se scopri una vulnerabilità di sicurezza in CruscottoPA, **non aprire una issue pubblica**.

Segnala privatamente via [GitHub Security Advisories](https://github.com/Comune-di-Montesilvano/CruscottoPA/security/advisories/new) — visibile solo ai maintainer finché non viene risolta e pubblicata.

## Versioni supportate

Solo l'ultima versione taggata riceve fix di sicurezza.

## Cosa aspettarsi

- Nessun bug bounty.
- Dipendenze monitorate in automatico: Dependabot (moduli Go, editor npm, immagini, Actions), govulncheck e Trivy (sorgenti e immagine) su ogni PR in merge queue, ogni giorno su main e a ogni rilascio; le vulnerabilità con versione corretta vengono corrette da `security-autofix.yml`. Risultati nella tab [Security](https://github.com/Comune-di-Montesilvano/CruscottoPA/security).

## Verifica dell'immagine prima del deploy

L'immagine `ghcr.io/comune-di-montesilvano/cruscottopa` è firmata (cosign keyless) e ha provenance SLSA e SBOM attestati, tutti prodotti da `release.yml` di questo repository:

- `scripts/verify-images.sh <tag>` verifica firma e attestazioni prima di aggiornare lo stack (`CONTAINER_CLI=podman` con Podman);
- con `VERIFY_IMAGES=true` nelle variabili dello stack la firma viene verificata a ogni deploy dal servizio `verify-images` del compose, e il container non parte se la verifica fallisce.

## Rollback

`IMAGE_TAG` nelle variabili dello stack sceglie l'immagine: `vX.Y.Z` per una versione, `latest-YYYYMMDD` per il rebuild notturno di un giorno preciso (ne restano gli ultimi 30). Redeploy dello stack e si torna indietro senza ricostruire nulla. Le immagini precedenti a v0.28.1 non sono firmate: per tornare a una di quelle serve `VERIFY_IMAGES=false`.
