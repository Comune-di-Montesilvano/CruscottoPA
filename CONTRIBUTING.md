# Contribuire a CruscottoPA

Issue e pull request sono benvenute. Le vulnerabilità di sicurezza **non** vanno aperte come issue pubbliche: vedi [SECURITY.md](SECURITY.md).

## Segnalare un bug o proporre una funzionalità

Apri una [issue](https://github.com/Comune-di-Montesilvano/CruscottoPA/issues) indicando versione (footer della plancia, `GET /health` o tag immagine), passi per riprodurre, comportamento atteso e osservato. Mai dati reali (nomi, utenti, nomi dei PC, indirizzi IP, host interni) nelle issue o negli allegati: usare dati fittizi (`mrossi`, `PC-PROVA-001`, `192.0.2.x`, `example.it`).

## Pull request

Tutte le modifiche a `main` passano da pull request, con merge tramite merge queue solo a check verdi (build, vet, test, controlli di sicurezza).

Prima di aprire una PR:

1. `go build ./...` e `go vet ./...` passano.
2. La suite test passa in container (`go test ./...`, comando completo in `CLAUDE.md`, sezione Test: su Windows i test di `internal/web` vanno lanciati in container). La CI esegue anche `go test -race`, il build dell'editor e govulncheck/Trivy.
3. Leggi `CLAUDE.md` per i pattern e i vincoli del progetto (deploy su Podman rootless, reverse proxy, identificazione utente).

## Test automatici (policy)

**Ogni nuova funzionalità e ogni bugfix includono test automatici** che ne coprono il comportamento (`go test`, con `httptest` per gli handler). Un bugfix aggiunge un test di regressione che fallisce senza la correzione. Una PR senza test va motivata nella descrizione (es. sola documentazione o configurazione).

Le funzioni che interpretano input non fidato (header HTTP, form, Markdown, nomi di file) hanno anche test di fuzzing nativi di Go (`func Fuzz…`), come `FuzzParseAuthenticate` (`internal/identity`) e `FuzzRender` (`internal/markdown`): una nuova funzione di questo tipo aggiunge il suo.

Gli script della CI (`scripts/ci/`, `scripts/security/`) hanno test con `node --test` sulle loro funzioni pure (`scripts/*/test/`), eseguiti dal job `test`.

## Stile del codice

- `gofmt`, `go vet` senza segnalazioni.
- Commenti e messaggi utente in italiano; commit in formato [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `ci:`…).
- Nessun segreto o dato reale nel codice, nei test o nei commit.

## Licenza

Contribuendo accetti che il tuo contributo sia distribuito sotto [EUPL-1.2](LICENSE), la licenza del progetto.
