<p align="center">
  <img src="web/static/img/logo.svg" alt="" width="112" height="112">
</p>

<h1 align="center">CruscottoPA</h1>

<p align="center">La homepage dei dipendenti dell'ente: avvisi, applicativi, guide e assistenza in un'unica plancia.</p>

<p align="center">
  <a href="https://github.com/Comune-di-Montesilvano/CruscottoPA/actions/workflows/test.yml"><img src="https://github.com/Comune-di-Montesilvano/CruscottoPA/actions/workflows/test.yml/badge.svg?event=merge_group" alt="Test"></a>
  <a href="https://github.com/Comune-di-Montesilvano/CruscottoPA/actions/workflows/publiccode-validate.yml"><img src="https://github.com/Comune-di-Montesilvano/CruscottoPA/actions/workflows/publiccode-validate.yml/badge.svg" alt="publiccode.yml validation"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/Comune-di-Montesilvano/CruscottoPA"><img src="https://api.scorecard.dev/projects/github.com/Comune-di-Montesilvano/CruscottoPA/badge" alt="OpenSSF Scorecard"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licenza-EUPL--1.2-blue.svg" alt="Licenza EUPL-1.2"></a>
</p>

---

CruscottoPA è il portale Intranet che i dipendenti trovano all'apertura del browser. La **plancia** riunisce:

- gli **avvisi** del giorno in un carosello (gli urgenti si aprono a tutto schermo), con notifiche nel browser;
- gli **applicativi** per categoria, ciascuno con le sue guide e i canali di assistenza;
- una **ricerca a tendina** su applicativi e guide, con ricerca web e sul sito dell'ente;
- il **calendario** con festività, chiusure dell'ente e scadenze;
- le **guide generali** e il widget **Assistenza** per aprire un ticket e seguire «I miei ticket».

Ogni contenuto si gestisce dal pannello `/admin`.

- Backend: Go (`net/http`, `html/template`)
- Database: SQLite embedded (`modernc.org/sqlite`, pure-Go, nessun CGO)
- Frontend: HTMX, installabile come PWA

## Avvio rapido (container)

```bash
cp .env.example .env
docker compose up -d          # oppure: podman compose up -d
```

L'immagine `ghcr.io/comune-di-montesilvano/cruscottopa:latest` viene scaricata da GitHub Container Registry. Per compilare dal sorgente: `docker compose up -d --build` (la versione mostrata sarà `dev-DEV`).

I dati (database SQLite e file caricati) vivono nel volume nominato `cruscottopa-data`, montato su `/data`.

### Portainer (git-stack)

Puntare lo stack a questo repository, file `docker-compose.yml`, e impostare le variabili di `.env.example` nella sezione *Environment variables* dello stack. Ogni variabile è commentata in `.env.example`.

- `IMAGE_TAG` (default `latest`) sceglie l'immagine: `vX.Y.Z` per fissare una versione, `latest-YYYYMMDD` per tornare al rebuild di un giorno preciso (rollback).
- `VERIFY_IMAGES=true` fa partire il container solo se la firma dell'immagine è valida (vedi [SECURITY.md](SECURITY.md)); a mano: `scripts/verify-images.sh <tag>`.

## Riconoscimento dell'utente

Sui PC del dominio il browser si presenta da solo (NTLM, `NTLM_DOMAIN`): la plancia saluta per nome, mostra i contatti da Active Directory, il nome e l'indirizzo IP del PC e i contenuti destinati all'ufficio. Senza riconoscimento la plancia funziona lo stesso, con i soli contenuti pubblici.

L'identità così ottenuta è **dichiarata, non verificata**: serve a personalizzare la pagina, mai ad autorizzare. Il pannello `/admin` richiede sempre il login con le credenziali di dominio.

## Amministrazione

`/admin` richiede il login LDAP/Active Directory. Sono amministratori gli utenti del gruppo `LDAP_ADMIN_GROUP` o elencati in `ADMIN_USERS`. Da lì si gestiscono:

- **Avvisi**: urgente, manutenzione o novità, con periodo di visibilità, fonte e notifica facoltativa; il testo si scrive con un editor visuale (grassetto, elenchi, link, tabelle, immagini incollate). Per ogni avviso: chi l'ha letto e a chi è arrivata la notifica;
- **Applicativi**: titolo, indirizzo, categoria e icona (catalogo Material Icons, file caricato o URL);
- **Guide**: generali oppure agganciate a un applicativo; link esterno, testo scritto con l'editor, PDF caricato o file Markdown di un repository GitHub pubblico (riscaricato ogni `GUIDE_REFRESH_HOURS` ore, default 6, o con «Aggiorna ora»);
- **Categorie** e **Calendario** (chiusure dell'ente, anche ricorrenti, ed eventi; le festività nazionali sono già incluse);
- **Assistenza**: i canali di supporto («Problemi con …?») collegati agli applicativi;
- **Gruppi**: destinatari dei contenuti per attributi o gruppi di Active Directory, con anteprima dei membri;
- **Utenti** e **Ticket**: ultimi accessi alla plancia e ticket aperti da lì;
- **Ente**: nome, logo e indirizzi di ricerca.

Al primo avvio esistono solo la categoria «Applicativi» con Rubrica e Webmail **senza indirizzo**: compaiono in plancia dopo averlo inserito.

`LDAP_HOST` è obbligatorio. Solo in sviluppo si può usare `LDAP_HOST=mock`, che accetta qualsiasi credenziale come amministratore: mai in produzione.

## Notifiche

Gli avvisi con «Invia notifica» arrivano ai browser con la plancia aperta (eventi in tempo reale) e, con `VAPID_SUBJECT` impostata, anche a quelli chiusi tramite Web Push. Lo stesso canale avvisa delle risposte ai ticket.

## Ticket (OTRS)

Con `OTRS_URL` e le altre variabili `OTRS_*` la plancia apre i ticket nella coda configurata di OTRS, con allegati e i dati del PC, e mostra «I miei ticket» con la conversazione e la possibilità di rispondere. Senza `OTRS_URL` il modulo è spento e il resto funziona normalmente.

## Noi del Comune

Piccoli numeri per sentirsi parte di un gruppo, mai una gara: nella testata «Oggi siamo in N» (e, il giorno in cui succede, «Abbiamo superato 10.000 accessi»), sotto gli avvisi pubblici «Letto dal X% dei colleghi», una fiammella sui tre applicativi più aperti della settimana. Chi è riconosciuto vede anche il widget «I tuoi ultimi 30 giorni»: giorni di cruscotto, le sue richieste di assistenza, alcune spille (notifiche attive, app installata, avvisi recenti letti, prima richiesta) e i numeri dell'assistenza nello stesso periodo, calcolati da OTRS ogni ora.

Nessuna classifica tra persone e nessun orario: dei giorni di accesso si salva solo il giorno, i clic sugli applicativi senza l'utente. `STATS_ENABLED=false` spegne tutto (raccolta compresa); `STATS_RETENTION_MONTHS` (default 13) fissa per quanto restano i giorni di accesso.

## Preferiti

Chi è riconosciuto ha in cima agli applicativi la sezione «Preferiti» (6 posti): prima quelli che fissa con la puntina, poi, da soli, quelli che apre di più (da 10 aperture in su; due aperture dello stesso applicativo a meno di 30 secondi contano una). Con «Personalizza» si trascinano (mouse, touch con pressione lunga, frecce da tastiera) i preferiti fissati, gli applicativi dentro ogni categoria e le categorie; «Ripristina» torna all'ordine dell'amministrazione. Tutto è salvato per utente nel database, quindi uguale su ogni PC; degli utilizzi si tiene solo il numero di aperture per applicativo, senza date.

## Backup e ripristino

Da `/admin/backup`:

- backup automatici ogni `BACKUP_INTERVAL_HOURS` ore (default 24, `0` = disattivati), conservati a scalare: tutti gli ultimi 7 giorni, poi uno a settimana fino a 35 giorni, uno al mese fino a un anno;
- backup manuali con «Crea backup ora» (restano finché non li elimini);
- download di ogni backup (`.tar.gz` con database e file caricati);
- ripristino da un backup in elenco o da un file caricato, con conferma `RIPRISTINA`: prima viene salvato lo stato attuale come backup «pre-ripristino», poi il servizio si riavvia con i dati ripristinati.

Le copie stanno nel volume `/data`, cioè sullo stesso server: scaricane una periodicamente e conservala altrove.

## Sviluppo

```bash
LDAP_HOST=mock go run ./cmd/server   # http://localhost:8080
go test ./...
go vet ./...
```

Non serve un compilatore C: il driver SQLite è pure-Go. Con `OTRS_URL=mock` (solo insieme a `LDAP_HOST=mock`) la plancia mostra ticket di esempio.

L'editor visuale dell'admin (TipTap) si costruisce con Node **in container**: `sh scripts/editor.sh` (da Git Bash anteporre `MSYS_NO_PATHCONV=1`) scrive `web/static/vendor/`. Senza, l'admin usa una semplice casella di testo. L'immagine Docker lo costruisce da sola (stage `editor`).

## Versioni e release

Il tag git è la versione: `git tag -a v0.13.0 -m … && git push origin v0.13.0` avvia `release.yml`, che compila l'immagine iniettando il tag in `main.AppVersion` (visibile nel footer e in `GET /health`) e la pubblica su GHCR come `:<tag>` e `:latest`, solo dopo scansione Trivy, smoke test e firma cosign (con provenance SLSA e SBOM). Ogni notte `latest` viene ricostruita se servono patch, con un tag datato `:latest-YYYYMMDD`. Note di rilascio in `docs/releases/<tag>.md`, obbligatorie.

## Licenza

[EUPL-1.2](LICENSE) — © Comune di Montesilvano
