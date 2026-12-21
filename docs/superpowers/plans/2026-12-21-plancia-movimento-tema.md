# Plancia — movimento, rilievo e scelta del tema Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** scelta del tema (Automatico/Chiaro/Scuro) con cambio a macchia d'inchiostro, rilievo "più in alto = più illuminato" al buio e animazioni della plancia come nel backoffice di ComunicaPA.

**Architecture:** il server legge il cookie `cruscotto_tema` e lo scrive come `data-tema` su `<html>` delle pagine della plancia; i colori passano a `light-dark()` e il tema lo decide `color-scheme`. Movimento in un file `motion.css` + un modulo `motion.js` condiviso (dialog, elastico, transizioni, conferme, toast), caricati solo da `plancia_head`.

**Tech Stack:** Go 1.27 + `html/template`, HTMX, CSS e JS semplici (nessun bundler, CSP `script-src 'self'`: niente script inline), test Go in `internal/web` che leggono CSS/JS/template.

**Spec:** `docs/superpowers/specs/2026-12-21-plancia-movimento-tema-design.md`

## Global Constraints

- Ambito: pagine con `plancia_head` (dashboard, avvisi, avviso, guida, ticket, ticket_list, chat). L'admin resta identico al pixel e automatico; `web/editor/src/editor.css` non si tocca.
- Nessuna dipendenza nuova, nessun passo di build CSS/JS. Nessuno script o handler inline.
- Cookie `cruscotto_tema` ∈ {`auto`,`chiaro`,`scuro`}; assente o non valido = `auto`; `Path=/`, `SameSite=Lax`, `Max-Age` 1 anno, non `HttpOnly`.
- `<html lang="it" data-tema="auto|chiaro|scuro">`; `:root { color-scheme: light dark }`, `:root[data-tema=chiaro] { color-scheme: light }`, `:root[data-tema=scuro] { color-scheme: dark }`.
- Nessuna riserva per browser senza `light-dark()` (decisione utente).
- Token movimento: `--motion-fast: 120ms`, `--motion-base: 220ms`, `--motion-enter: 320ms`, `--ease-out: cubic-bezier(.2,.7,.3,1)`, `--ease-spring: cubic-bezier(.34,1.56,.64,1)`, `--arm-delay: 600ms`, `--arm-timeout: 5s`.
- Animazioni solo con `transform`/`opacity` (più `clip-path` per l'inchiostro); con `prefers-reduced-motion: reduce` nessun movimento.
- Tema chiaro visivamente invariato (salvo le animazioni): confronto pixel con `main`.
- Colori solo nei token; eccezioni con `/* fisso: motivo */`. Testi e bordi AA (4.5:1 testo, 3:1 bordi/componenti) in entrambi i temi.
- Test: `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)":/src -v "$(pwd -W)/.devcache":/cache -e GOPATH=/cache/gopath -e GOCACHE=/cache/build -e CGO_ENABLED=0 -w /src golang:1.27-alpine go test ./...` (mai `go test ./internal/web/` su Windows host). JS: `node -e "new Function(require('fs').readFileSync('<file>','utf8'))"`.
- Messaggi di commit come nel repo (italiano, es. `Plancia: …`), con riga `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Versione 0.28.0, `publiccode.yml` `softwareVersion`/`releaseDate` allineati.

## Review Focus

1. Cookie manomesso (`cruscotto_tema=<script>`, valore lungo, maiuscole): deve dare `auto`, mai finire nell'HTML. → test in Task 1.
2. Utente con tema `auto` che cambia il tema di Windows a pagina aperta: la pagina segue subito, senza animazione e senza ricarica. → test CSS in Task 2 (`auto` = `color-scheme: light dark`, nessun `@media` di colore residuo) + verifica manuale Task 4.
3. Doppio clic rapido sul bottone di blocco in chat: non deve bloccare il collega. → test in Task 7 (secondo clic ignorato prima di `--arm-delay`).
4. Avviso urgente aperto al caricamento (nessun clic): la finestra si apre dal centro, il focus va al bottone e Esc/«Ho letto» chiudono come oggi. → test in Task 6.
5. Riduci movimento attivo: nessuna transizione di pagina, nessun inchiostro, nessun rimbalzo, ma tutte le funzioni restano. → test in Task 5 (blocco unico in `motion.css`) e Task 4 (`tema.js` salta la View Transition).

---

### Task 1: Tema dal cookie nelle pagine della plancia

**Files:**
- Create: `internal/web/theme.go`
- Modify: `internal/web/render.go` (nuovo `renderPlancia`), le 11 chiamate `s.render(w, …, "<pagina>.html", …)` in `avviso.go:41`, `chat_page.go:87`, `dashboard.go:121,197`, `guides_public.go:116,139`, `ticket_page.go:27,40,55`, `ticket_ui.go:112,117`
- Test: `internal/web/theme_cookie_test.go`

**Interfaces:**
- Produces: `const themeCookie = "cruscotto_tema"`; `func themeFromRequest(r *http.Request) string` (ritorna `"auto"|"chiaro"|"scuro"`); `func withTheme(page []byte, tema string) []byte`; `func (s *Server) renderPlancia(w http.ResponseWriter, r *http.Request, status int, name string, data any)`.

- [ ] **Step 1: test che falliscono** in `theme_cookie_test.go`:
  - `TestThemeFromRequest`: nessun cookie → `auto`; `chiaro`/`scuro`/`auto` → se stessi; `Scuro`, `dark`, `<script>`, stringa di 300 caratteri → `auto`.
  - `TestWithTheme`: su `"<!doctype html>\n<html lang=\"it\">\n<head><meta name=\"theme-color\" content=\"#1565c0\" media=\"(prefers-color-scheme: light)\">\n\t<meta name=\"theme-color\" content=\"#0f3a78\" media=\"(prefers-color-scheme: dark)\">"`: con `auto` → `<html lang="it" data-tema="auto">` e le due meta intatte; con `chiaro` → una sola `<meta name="theme-color" content="#1565c0">`; con `scuro` → una sola `<meta name="theme-color" content="#0f3a78">`. Sostituisce solo la prima `<html lang="it">`.
  - `TestPlanciaPagesCarryTheme`: con `newTestServer` e cookie `cruscotto_tema=scuro`, `GET /`, `/avvisi`, `/guida` (o la route reale della guida generale), `/ticket`, `/chat` (se attiva nel test server) contengono `data-tema="scuro"`; `GET /admin/login` **non** contiene `data-tema`.
- [ ] **Step 2: eseguire** il comando test del progetto con `-run 'ThemeFromRequest|WithTheme|PlanciaPagesCarryTheme' ./internal/web/` → FAIL (simboli mancanti).
- [ ] **Step 3: implementare** `theme.go` e `renderPlancia` (render in buffer come `render`, poi `withTheme`, stesso trattamento errori con `callerPC()` del chiamante); sostituire le 11 chiamate.
- [ ] **Step 4: eseguire** gli stessi test → PASS; poi `go test ./...` nel container → tutto verde (aggiornare `TestThemeTemplates`/`push_test.go:137` solo se la meta della plancia di default cambia: con `auto` non deve cambiare).
- [ ] **Step 5: commit** `Plancia: tema scelto dal cookie cruscotto_tema`.

### Task 2: Colori con `light-dark()` e logo che segue il tema

**Files:**
- Modify: `web/static/css/app.css`, `web/static/css/plancia.css`, `web/templates/partials_brand.html` (`logo_light_dark`), `internal/web/theme_test.go`

**Interfaces:**
- Consumes: `data-tema` sull'`<html>` (Task 1).
- Produces: token colore in `app.css`/`plancia.css` nella forma `--x: light-dark(<chiaro>, <scuro>)`; classi logo `logo-light`/`logo-dark`.

- [ ] **Step 1: test che falliscono** in `theme_test.go`:
  - nuovo helper `cssTokensWithoutLightDark(css string) []string`: token con un colore scritto a mano che non sia dentro `light-dark(`; `TestCSSTokensWithoutLightDarkHelper` con: `":root{--a:light-dark(#fff,#111)}"`→0, `":root{--a:#fff}"`→1, `":root{--s:0 1px light-dark(rgba(0,0,0,.1),rgba(0,0,0,.5))}"`→0, `":root{--gutter:2rem;--a:var(--b)}"`→0.
  - `TestThemeTokensHaveDark`: `app.css` e `plancia.css` con `cssTokensWithoutLightDark` vuoto **e** senza `@media (prefers-color-scheme: dark)`; `editor.css` resta col vecchio controllo `cssTokensWithoutDark`.
  - `TestThemeCSS`: `darkBlock` resta solo per `editor.css`; `app.css` contiene `:root[data-tema=chiaro] { color-scheme: light; }` e `:root[data-tema=scuro] { color-scheme: dark; }`.
  - `TestThemeTemplates`: il logo non usa più `<source … media=`; contiene `<img class="… logo-light"` e `<img class="… logo-dark"`; `app.css` nasconde `.logo-dark` di default, lo mostra con `data-tema=scuro` e in `@media (prefers-color-scheme: dark)` sotto `:root:not([data-tema=chiaro])` (unica `@media` dark ammessa: non è un colore).
  - `TestThemeFocusAndBackdrop`: `::backdrop { --p-backdrop:` compare **una** volta, con `light-dark(`.
- [ ] **Step 2: eseguire** `-run 'Theme|CSSTokens' ./internal/web/` → FAIL.
- [ ] **Step 3: riscrivere** i token: ogni coppia chiaro/scuro di oggi diventa un `light-dark()` nello stesso punto del blocco chiaro, poi eliminare i blocchi `@media (prefers-color-scheme: dark)` dei token. Le regole **non-token** oggi dentro `@media … dark` (es. `img.app-icon:not([style*="background"])` in `app.css`, regole `.st-*` in fondo a `plancia.css`): se cambiano solo colori → dichiarazione con `light-dark()` fuori dalla `@media`; se cambiano altro (padding, display) → selettore `:root[data-tema=scuro] X` più `@media (prefers-color-scheme: dark) { :root:not([data-tema=chiaro]) X }`. Il blocco scuro di `plancia.css` su `body.plancia` confluisce nei token di `body.plancia`.
- [ ] **Step 4: eseguire** gli stessi test → PASS; `go test ./...` nel container → verde.
- [ ] **Step 5: confronto pixel** del tema chiaro e scuro automatico contro `main` sullo stesso DB (Playwright, dev mock `docker compose` di cruscottoPA, viewport 1440×900, pagine `/` e `/avvisi`): differenze 0 (a parte orologio/saluto). Annotare l'esito nel report.
- [ ] **Step 6: commit** `Plancia: colori con light-dark() e logo che segue il tema`.

### Task 3: Livelli di rilievo e contrasto

**Files:**
- Modify: `web/static/css/plancia.css`, `internal/web/theme_test.go` (o nuovo `contrast_test.go`)

**Interfaces:**
- Produces: token `--p-elev-0` … `--p-elev-4` e `--p-elev-edge` su `body.plancia`.

- [ ] **Step 1: test che falliscono** `TestPlanciaElevation`: i cinque token esistono con `light-dark(`; i valori scuri, convertiti in luminanza relativa, sono strettamente crescenti da 0 a 4; i valori chiari dei livelli 1–4 sono uguali al bianco attuale delle superfici; `TestPlanciaContrast`: per `--p-elev-1..4` scuri, il testo principale e quello attenuato della plancia (token che usa oggi il testo `--ink`/`--muted` o i loro alias `--p-*`) hanno ≥ 4.5:1, la linea dei campi ≥ 3:1; idem in chiaro. Il test legge i valori dal CSS (parser minimale dei `light-dark(a, b)` esadecimali).
- [ ] **Step 2: eseguire** `-run 'PlanciaElevation|PlanciaContrast'` → FAIL.
- [ ] **Step 3: aggiungere** i token (scuri di partenza `#0e1621`, `#16212e`, `#1d2a39`, `#233245`, `#2a3b50`; adattabili alla palette purché crescenti e AA) e usarli: 0 sfondo pagina; 1 tile, widget, riquadri; 2 tendina della ricerca, popover del calendario, tile aperta; 3 tutti i `dialog`; 4 toast e suggerimenti. Livelli 2–4 con `border-top-color: var(--p-elev-edge)` al buio (in chiaro trasparente: niente cambiamenti visibili).
- [ ] **Step 4: eseguire** → PASS; suite verde; confronto pixel del chiaro ancora a 0.
- [ ] **Step 5: commit** `Plancia: livelli di rilievo al buio`.

### Task 4: Selettore del tema con macchia d'inchiostro

**Files:**
- Create: `web/static/js/tema.js`, template `{{define "tema_switch"}}` in `web/templates/partials_brand.html`
- Modify: `web/templates/dashboard.html` (`plancia_head` include `tema.js` con `defer`; selettore in alto a destra di `hero-plancia`), `avvisi.html`, `avviso.html`, `guida.html`, `ticket.html`, `ticket_list.html`, `chat.html` (selettore nella `hero-bar` o punto equivalente in alto), `web/static/css/plancia.css` (stile del selettore)
- Test: `internal/web/theme_switch_test.go`

**Interfaces:**
- Consumes: `themeCookie`, `data-tema` (Task 1); `--ease-spring`, `--motion-enter` (definiti qui in `app.css` se Task 5 non è ancora fatto: stessi nomi e valori dei Global Constraints).
- Produces: markup `<div class="tema-switch" role="radiogroup" aria-label="Tema">` con tre `<button type="button" role="radio" data-tema-scelta="auto|chiaro|scuro" aria-checked>`.

- [ ] **Step 1: test che falliscono**: `TestThemeSwitchOnPlanciaPages` — con cookie `scuro`, ogni pagina della plancia contiene `role="radiogroup" aria-label="Tema"`, i tre `data-tema-scelta`, `aria-checked="true"` solo su `scuro`, le etichette `Automatico (come il computer)`, `Chiaro`, `Scuro` e le icone `desktop_windows`, `light_mode`, `dark_mode`; `/admin/login` non lo contiene. `TestThemeJS` — `tema.js` ha sintassi valida (`new Function` non disponibile in Go: controllare solo le stringhe), contiene `cruscotto_tema=`, `SameSite=Lax`, `max-age=31536000`, `startViewTransition`, `prefers-reduced-motion`, `clip-path`/`circle(`, gestisce `ArrowLeft`/`ArrowRight`/`Home`/`End`.
- [ ] **Step 2: eseguire** → FAIL.
- [ ] **Step 3: implementare** il template e `tema.js`: al clic/tasto imposta `document.documentElement.dataset.tema`, scrive il cookie, aggiorna `aria-checked` e `tabindex` (roving), sposta la pillola (`transform`, `--ease-spring`). Inchiostro: se `document.startViewTransition` esiste e non c'è riduci movimento, `startViewTransition(() => applica)` e poi `document.documentElement.animate({ clipPath: ["circle(0 at Xpx Ypx)", "circle(<raggio fino all'angolo più lontano> at Xpx Ypx)"] }, { duration: 500, easing: "cubic-bezier(.2,.7,.3,1)", pseudoElement: "::view-transition-new(root)" })` con X/Y = centro dell'icona; in `plancia.css` `::view-transition-old(root), ::view-transition-new(root) { animation: none; mix-blend-mode: normal; }` limitato alla transizione del tema (classe `tema-in-cambio` su `<html>` durante il cambio, così non interferisce con le transizioni di pagina del Task 6). Il cambio del tema di sistema con `auto` non passa da qui: nessuna animazione.
- [ ] **Step 4: eseguire** → PASS; suite verde; `node -e "new Function(...)"` su `tema.js` ok.
- [ ] **Step 5: prova manuale** (Playwright sul dev): clic su Scuro → inchiostro dall'icona, cookie scritto, ricarica resta scura senza lampo; Automatico + `emulateMedia colorScheme dark/light` → la pagina segue senza animazione; riduci movimento → cambio secco.
- [ ] **Step 6: commit** `Plancia: scelta del tema con cambio a macchia d'inchiostro`.

### Task 5: Base del movimento e micro-interazioni CSS

**Files:**
- Create: `web/static/css/motion.css`
- Modify: `web/static/css/app.css` (token movimento in `:root`, se non già aggiunti nel Task 4), `web/templates/dashboard.html` (`plancia_head`: `<link rel="stylesheet" href="/static/css/motion.css">` dopo `plancia.css`), `web/static/css/plancia.css` (rimuovere `news-in` e le regole di movimento che passano a `motion.css`)
- Test: `internal/web/motion_test.go`

**Interfaces:**
- Produces: token movimento (Global Constraints); classi di stato usate dal Task 6/7: `.is-entering`, `.is-leaving` (dialog, popover, toast), `.cp-dir-next`/`.cp-dir-prev` (scorrimenti), `.badge.just-earned`.

- [ ] **Step 1: test che falliscono** `TestMotionCSS`: `plancia_head` include `motion.css` e `admin_base.html`/`admin_login.html` no; `app.css` contiene i sette token con i valori esatti; `motion.css` contiene **un solo** `@media (prefers-reduced-motion: reduce)` e, dentro, `animation-duration` e `transition-duration` a valori ≤ `1ms` con `!important`; nessuna regola di `motion.css` anima proprietà di layout (`transition`/`@keyframes` che citano `width`, `height`, `top`, `left`, `margin`, `padding` → errore); `motion.css` passa `cssStrayColors`.
- [ ] **Step 2: eseguire** → FAIL.
- [ ] **Step 3: scrivere** `motion.css`: pressione `scale(.94)` su `button`, `.pill`, `.link-btn`, `.tile-main` con rilascio `--ease-spring`/`--motion-enter`; tile al passaggio `translateY(-2px)` e livello 2 (Task 3), `.tile.open` entra a molla; popover calendario e tendina ricerca: entrata `translateY(-4px)`→0 + opacità in `--motion-base`, uscita più breve; toast (`[data-chat-toast]` e toast del Task 7) da destra a molla; `.badge.just-earned` pop a molla una volta; Personalizza: il wiggle resta, al rilascio dopo il trascinamento la tile si assesta a molla (classe impostata da `personalizza.js` per un `--motion-enter`); stile dei controlli dei form della plancia (checkbox della chat con spunta animata, textarea dei ticket con focus `--p-focus*`). Portare qui le 5 regole `prefers-reduced-motion` di `plancia.css` (o lasciarle, purché il blocco di `motion.css` copra tutto).
- [ ] **Step 4: eseguire** → PASS; suite verde; confronto pixel del chiaro statico ancora a 0.
- [ ] **Step 5: commit** `Plancia: base del movimento e micro-interazioni`.

### Task 6: `motion.js` — dialog dal punto del clic, elastico, transizioni, carosello e calendario

**Files:**
- Create: `web/static/js/motion.js` (incluso in `plancia_head` **prima** degli altri script della plancia, con `defer`)
- Modify: `web/static/js/dashboard.js` (carosello, calendario, popover, urgenti), `notifiche.js`, `ticket.js`, `chat.js` (aperture/chiusure dialog), `web/static/css/motion.css` (keyframes relativi), `web/templates/partials_dashboard.html` (bottoni mese del calendario: `hx-swap="… transition:true"`)
- Test: `internal/web/motion_test.go`

**Interfaces:**
- Consumes: classi e token del Task 5.
- Produces: `window.CPMotion = { openDialog(dlg, origin?), closeDialog(dlg, returnValue?), rubberBand(el), slide(el, dir) }`; `origin` = `{x, y}` o elemento; senza origine usa l'ultimo `pointerdown` della pagina se recente (≤ 1 s), altrimenti il centro dell'elemento attivo se è dentro la pagina, altrimenti il centro della finestra.

- [ ] **Step 1: test che falliscono** `TestMotionJS`: `motion.js` esiste, definisce `CPMotion` con le quattro funzioni, usa `pagereveal`/`pageswap` e `navigation.activation`; `@view-transition { navigation: auto; }` sta in `motion.css` (non in `app.css`); nei JS della plancia (`dashboard.js`, `notifiche.js`, `ticket.js`, `chat.js`) nessuna chiamata diretta `.showModal()`/`.close()` su dialog fuori da `motion.js` (eccezione: `EventSource.close()` in `notifiche.js` — il test la distingue cercando `es.close()`); `partials_dashboard.html` ha `transition:true` sui bottoni del mese; `dialog.urgent` aperto al caricamento passa da `CPMotion.openDialog(dlg)` senza origine.
- [ ] **Step 2: eseguire** → FAIL.
- [ ] **Step 3: implementare** `motion.js`:
  - dialog: `transform-origin` dal punto (coordinate relative al box del dialog), classe `.is-entering` (scala .9→1 + opacità, `--ease-spring`), chiusura con `.is-leaving` (`--ease-out`, `--motion-base`) e `close()` a fine animazione (o subito con riduci movimento / animazione assente); Esc (`cancel`) passa dalla stessa chiusura; focus e `returnValue` come oggi.
  - elastico: al limite dello scroll (wheel/touch) `translateY` di max 12px che torna a molla; applicato a elenco messaggi della chat, tendina della ricerca, elenco avvisi del widget se scrollabile.
  - transizioni di pagina: `pageswap`/`pagereveal` impostano `data-dir="indietro|avanti"` su `<html>` (indietro = `navigation.activation.navigationType === "traverse"` verso un indice minore, oppure destinazione `/`); `motion.css`: vecchia pagina sfuma e sale 6px, nuova entra salendo 10px, invertito con `data-dir=indietro`; la testata (`header.hero`) ha `view-transition-name: testata`; disattivato durante il cambio tema (classe `tema-in-cambio` del Task 4).
  - carosello: frecce e rotazione chiamano `slide(el, "next"|"prev")` (scorrimento nella direzione); refresh HTMX ogni 5 min sostituisce senza scorrimento.
  - calendario: `htmx:beforeTransition` o classi `cp-dir-*` sul contenitore secondo il bottone premuto.
- [ ] **Step 4: eseguire** → PASS; suite verde; `node -e "new Function(...)"` su tutti i JS toccati.
- [ ] **Step 5: prova manuale** (Playwright): urgente al caricamento (centro, focus, Esc), dialog dei ticket dal bottone, popover calendario, frecce del carosello, mese avanti/indietro, dashboard → avvisi → Indietro (direzione invertita, testata ferma), riduci movimento (tutto funziona, niente movimento).
- [ ] **Step 6: commit** `Plancia: finestre dal punto del clic, elastico e transizioni tra pagine`.

### Task 7: Conferma a due clic e toast al posto di `confirm`/`alert`

**Files:**
- Modify: `web/static/js/motion.js` (aggiunge `armConfirm`, `toast`), `web/static/js/chat.js:445`, `web/static/js/personalizza.js:58,189`, `web/static/css/motion.css`, template dei bottoni coinvolti se serve un contenitore
- Test: `internal/web/motion_test.go`

**Interfaces:**
- Consumes: `CPMotion` (Task 6), token `--arm-delay`/`--arm-timeout`.
- Produces: `CPMotion.armConfirm(button, { question, warning?, onConfirm })` — primo clic arma (bolla sopra il bottone con domanda e avvertimento, barra che si svuota in `--arm-timeout`), secondo clic vale solo dopo `--arm-delay`, Esc/clic altrove/timeout disarma; `CPMotion.toast(text, { kind: "error"|"info", sticky? })` — errori restano fino alla × (`role="alert"`), info spariscono dopo ~5 s (`role="status"`), pila in basso a destra max 4.

- [ ] **Step 1: test che falliscono** `TestNoNativeDialogsInPlancia`: nessun `confirm(`, `window.confirm(`, `alert(`, `window.alert(` in `dashboard.js`, `notifiche.js`, `ticket.js`, `chat.js`, `personalizza.js`, `tema.js`, `motion.js`; `chat.js` passa a `armConfirm` il testo `Non riceverai più i suoi messaggi e non lo saprà.`; `personalizza.js` passa a `armConfirm` `Togliere i preferiti fissati e tornare all'ordine iniziale degli applicativi?` e a `toast` (kind `error`) `Non è stato possibile salvare la modifica. La pagina si ricarica con l'ultimo ordine salvato.`; `motion.js` legge `--arm-delay` dal CSS (stringa `--arm-delay`) e confronta il tempo del secondo clic (stringa `performance.now()` o `Date.now()`).
- [ ] **Step 2: eseguire** → FAIL.
- [ ] **Step 3: implementare** `armConfirm`/`toast` e sostituire le tre chiamate; la bolla si espande sopra il bottone senza spostare gli altri (posizionata in assoluto); nel caso di Personalizza la ricarica parte dopo che il toast è stato mostrato (come oggi dopo l'`alert`, ma senza bloccare: ricarica dopo ~3 s o alla chiusura del toast, la prima delle due).
- [ ] **Step 4: eseguire** → PASS; suite verde; sintassi JS ok.
- [ ] **Step 5: prova manuale**: doppio clic rapido su «Blocca» non blocca; clic, pausa, clic blocca; timeout disarma; Esc disarma.
- [ ] **Step 6: commit** `Plancia: conferma a due clic e messaggi al posto dei popup del browser`.

### Task 8: Documentazione e versione

**Files:**
- Modify: `CLAUDE.md` (punto "Tema scuro automatico" → tema con scelta, `light-dark()`, cookie, `renderPlancia`, `motion.css`/`motion.js`, nessun `confirm`/`alert`), `publiccode.yml` (`softwareVersion: 0.28.0`, `releaseDate: 2026-12-21` o data del rilascio), `README.md` se descrive il tema scuro, guida della plancia in `web/static/img/guida`/docs se cita il tema
- Test: suite completa

- [ ] **Step 1:** aggiornare i file; `grep -rn "nessun interruttore" CLAUDE.md README.md docs web` → nessuna occorrenza residua che descriva il tema come solo automatico.
- [ ] **Step 2:** `go test ./...` nel container → verde; `go vet ./...` ok.
- [ ] **Step 3: commit** `Plancia: documentazione e versione 0.28.0`.
