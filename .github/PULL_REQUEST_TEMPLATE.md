## Cosa cambia

<!-- Descrizione breve del cambiamento e perché serve -->

## Come è stato testato

<!-- Comandi eseguiti, ambiente (locale/container/CI), esito -->

## Checklist

- [ ] `go build ./...` e `go vet ./...` passano
- [ ] `go test ./...` passa **in container** (su Windows `go test ./internal/web/` si interrompe a metà e stampa comunque `ok`: comando in CLAUDE.md, sezione Test); la CI lo rilancia con `-race`
- [ ] Nuova funzionalità o bugfix coperti da test automatici (bugfix: test di regressione che fallisce senza la correzione), oppure motivato sopra perché no
- [ ] Nuova funzione che interpreta input non fidato (header, form, Markdown, nomi file): test di fuzzing (`func Fuzz…`) come `internal/identity` e `internal/markdown`
- [ ] Se ho toccato `go.mod`, ho aggiornato `go.sum` (`go mod tidy`)
- [ ] Se ho toccato `web/editor/`, il build dell'editor passa (`sh scripts/editor.sh` oppure `docker build --target editor .`) e `pnpm-lock.yaml` è aggiornato
- [ ] Nuova variabile d'ambiente: aggiunta in `docker-compose.yml`, `.env.example` e codice; compose compatibile con Podman rootless (CLAUDE.md, Vincoli di deploy)
- [ ] Nessun dato reale (nomi, PC, IP, host) nel codice, nei test o nella PR
- [ ] PR di versione: `publiccode.yml` (`softwareVersion`/`releaseDate`) e `docs/releases/vX.Y.Z.md`
