# Plancia — animazioni, rilievo e scelta del tema (design)

## Intento

Portare sulla plancia di CruscottoPA (homepage di tutti i dipendenti) lo stesso linguaggio di interfaccia già adottato nel backoffice e nel portale cittadini di ComunicaPA (v1.36–v1.40): movimento sobrio con rimbalzo, transizioni tra pagine, finestre che si aprono dal punto del clic, conferme a due clic al posto dei `confirm` del browser, rilievo "più in alto = più illuminato" nel tema scuro. In più la **scelta del tema** (Automatico / Chiaro / Scuro), oggi assente: il tema scuro c'è, ma segue solo il sistema.

## Decisioni dell'utente

- Ambito: **la plancia** e le pagine che usano `plancia_head` (dashboard, avvisi, avviso, guida, ticket, elenco ticket, chat). L'admin non è nel perimetro.
- **Scelta del tema** sì, a tre icone affiancate come in ComunicaPA (monitor = Automatico, sole = Chiaro, luna = Scuro).
- **Cambio di tema animato** come nel backoffice di ComunicaPA: il nuovo tema si allarga come una macchia d'inchiostro a partire dall'icona cliccata.
- Approcci scelti (proposti e non contestati): colori con `light-dark()` e preferenza in un **cookie** letto dal server.

## Obiettivi

- Feedback immediato su ogni elemento cliccabile della plancia; ingressi e uscite animati di finestre, popover, tendine, avvisi; transizioni tra le pagine della plancia.
- Scelta del tema persistente, applicata dal server già nel primo paint (niente lampo).
- Tema chiaro **visivamente invariato** salvo le animazioni (confronto pixel con `main`, come per il tema scuro della 0.2x).

## Non-obiettivi

- Admin (resta col tema automatico; vedi "Cookie e admin" sotto).
- Nuove dipendenze JS/CSS o un passo di build per il CSS.
- Ridisegno di layout e contenuti.

## Anti-obiettivi

- Animazioni che ritardano azioni frequenti (aprire un'app, cercare, scrivere in chat).
- Un doppio clic involontario che conferma un'azione distruttiva (blocco in chat, ripristino di Personalizza).
- Movimento con "Riduci movimento" attivo (oggi rispettato: deve restarlo).
- Lampo del tema sbagliato al caricamento.

## Approcci

- **Movimento — solo CSS + View Transitions (scelto, unico sensato).** Le pagine della plancia sono documenti separati: `@view-transition { navigation: auto; }` dà la transizione tra pagine senza JS. Gli scambi HTMX (carosello avvisi, calendario) usano `transition:true` di `hx-swap` (View Transitions dentro la pagina). Una libreria di animazione richiederebbe un bundle che il progetto non ha.
- **Tema — A. `light-dark()` (scelto).** Ogni token colore scritto una volta come `--x: light-dark(<chiaro>, <scuro>)`; il tema lo decide `color-scheme` sulla radice (`light dark` = automatico, `light`, `dark`). Una sola fonte per colore. Supporto: Chrome/Edge 123+, Firefox 120+, Safari 17.5+. Tutti i PC degli uffici sono aggiornati (conferma dell'utente): **nessuna riserva** per browser senza `light-dark()`. B (blocchi `@media` duplicati per `[data-theme=dark]`) scartato: ogni colore da tenere uguale in due punti per sempre.
- **Preferenza — cookie (scelto)** contro localStorage: il server la scrive nell'HTML, nessuno script sincrono in testa.

## Design

### Tema

- Cookie `cruscotto_tema` ∈ {`auto`, `chiaro`, `scuro`}, assente = `auto`; `Path=/`, `SameSite=Lax`, 1 anno, non `HttpOnly` (lo scrive il JS del selettore). Valore non valido = `auto`.
- Il server rende `<html lang="it" data-tema="auto|chiaro|scuro">` su tutte le pagine `plancia_head`. CSS: `:root { color-scheme: light dark }`, `:root[data-tema=chiaro] { color-scheme: light }`, `:root[data-tema=scuro] { color-scheme: dark }`.
- Token di `app.css` e `plancia.css` riscritti con `light-dark()`; i loro blocchi `@media (prefers-color-scheme: dark)` dei token spariscono. `app.css` è condiviso con l'admin: l'admin cambia meccanismo ma resta identico al pixel e automatico (nessun `data-tema` sul suo `<html>` = `color-scheme: light dark`). `web/editor/src/editor.css` è solo admin: **non si tocca** (resta con il suo `@media`), nessuna ricostruzione del bundle dell'editor. [scelta del builder-check]
- `meta theme-color`: con `auto` le due righe con `media` di oggi; con `chiaro`/`scuro` una sola riga col colore del tema.
- Logo (`logo_light_dark`): oggi `<picture>` con `media`, che non segue la scelta. Diventano due `<img>` (chiaro e scuro) mostrati/nascosti da CSS in base al tema effettivo (stessa regola di `color-scheme`, incluso `auto` via `@media`).
- **Selettore**: nella testata della plancia (`hero-plancia`), in alto a destra, gruppo `role="radiogroup"` `aria-label="Tema"` con tre `role="radio"` (`aria-checked`), icone Material `desktop_windows`, `light_mode`, `dark_mode`; `title`/`aria-label` "Automatico (come il computer)", "Chiaro", "Scuro". Frecce/Home/End spostano la scelta. La pillola della voce attiva scivola sulla nuova (`transform`, `--ease-spring`): come nel backoffice. Al clic: aggiorna `data-tema` e il cookie subito, nessuna ricarica. Il cambio passa da una View Transition: la nuova vista si rivela con un `clip-path: circle()` che cresce dal centro dell'icona cliccata fino a coprire la finestra (`--motion-enter`… durata come in ComunicaPA, `ThemeSwitch`/`theme.ts` del backoffice come riferimento), la vecchia resta ferma sotto. Senza View Transitions o con riduci movimento: cambio diretto. Il tema `auto` che cambia perché cambia il sistema non si anima.
- Presente in tutte le pagine `plancia_head`: nella testata dove c'è, altrimenti nel punto equivalente in alto (scelta del builder). Non nel login dell'admin.
- **Admin**: nessun selettore, resta automatico e ignora il cookie. [scelta]

### Rilievo (decisione utente in ComunicaPA)

Principio: **più un elemento è in alto, più è illuminato.** In scuro l'altezza si vede con superfici via via più chiare; in chiaro restano bianche con le ombre di oggi.

Livelli (token nuovi in `plancia.css`; in chiaro sono alias delle superfici e ombre di oggi, quindi nessun cambiamento visibile; valori scuri come ComunicaPA, da adattare alla palette blu della plancia se stonano). Il controllo AA vale per testi e bordi su ogni livello, il bordo superiore più chiaro è decorativo:
0 sfondo pagina `#0e1621` · 1 riquadri, tile, widget `#16212e` · 2 tendina della ricerca, popover del calendario, tile aperta `#1d2a39` · 3 dialog (urgenti, notifiche, ticket, conferme) `#233245` · 4 toast e suggerimenti `#2a3b50`. Livelli 2–4 con bordo superiore appena più chiaro. Testi e bordi AA su ogni livello in cui compaiono.

### Movimento — base

- Token in `app.css`: `--motion-fast: 120ms` (hover, pressione), `--motion-base: 220ms` (dissolvenze, menu), `--motion-enter: 320ms` (ingressi), `--ease-out: cubic-bezier(.2,.7,.3,1)`, `--ease-spring: cubic-bezier(.34,1.56,.64,1)`, `--arm-delay: 600ms`, `--arm-timeout: 5s`.
- Un solo file nuovo `web/static/css/motion.css` (incluso **solo** in `plancia_head` dopo `plancia.css`, così `@view-transition` e il resto non toccano l'admin) con keyframes e regole di movimento, e un unico blocco `@media (prefers-reduced-motion: reduce)` che porta durate/animazioni a ~1 ms (le 5 regole `reduced-motion` già in `plancia.css` vi confluiscono o restano, a scelta del builder, purché nessun movimento sopravviva).
- Solo `transform` e `opacity` nelle animazioni (niente layout shift).

### Movimento — regole sulla plancia

- **Bottoni e link-bottone**: `scale(.94)` alla pressione, rilascio a molla (`--ease-spring`, `--motion-enter`).
- **Tile delle app**: al passaggio sale di 2px e passa al livello di rilievo superiore; l'apertura (`.tile.open`) entra a molla. La rotazione/wiggle di Personalizza resta; al rilascio dopo il trascinamento la tile si assesta a molla.
- **Dialog** (`dialog.urgent`, `notify-ask`, `notify-blocked`, dialog dei ticket, dialog della chat, dialog di conferma): **un solo modulo JS condiviso** ricorda l'ultimo punto di clic/elemento attivo e gestisce apertura e chiusura animate per tutti i `dialog` della plancia (i chiamanti di `showModal()`/`close()` passano da lì o il modulo li intercetta: decide il builder); si aprono **dal punto del clic** (origine della trasformazione = punto del clic, o centro dell'elemento che l'ha aperto se da tastiera; centro della finestra se aperti senza clic, es. avviso urgente al caricamento), scala + opacità a molla; uscita più breve in `--ease-out` prima di `close()`. `::backdrop` in dissolvenza con leggera sfocatura.
- **Popover del calendario** e **tendina della ricerca**: entrano scendendo di 4px con dissolvenza (`--motion-base`), escono più brevi.
- **Carosello avvisi**: avanti/indietro (frecce o rotazione) fa scorrere l'avviso nella direzione giusta invece della dissolvenza `news-in`; il refresh HTMX ogni 5 min sostituisce senza scorrimento.
- **Calendario**: mese precedente/successivo scorre a sinistra/destra (`hx-swap … transition:true` + classi di direzione).
- **Transizioni tra pagine** (dashboard ↔ avvisi, avviso, guida, ticket, chat): vecchia pagina sfuma e sale di 6px, la nuova entra salendo di 10px; tornando indietro (Indietro del browser o link alla plancia) la direzione si inverte. La testata resta ferma (`view-transition-name` proprio) dove c'è; nelle pagine senza testata scorre tutta la pagina. Direzione: piccolo gestore `pageswap`/`pagereveal` che mette una classe di direzione (indietro = navigazione di tipo `traverse` verso una voce precedente, oppure destinazione = plancia); dove gli eventi mancano, direzione avanti fissa. Se l'API manca: navigazione normale.
- **Toast** (popup della chat, messaggi): entrano a molla da destra, escono in dissolvenza; quelli informativi spariscono da soli come oggi, gli errori restano finché chiusi.
- **Elastico** in fondo agli scorrimenti interni (elenco messaggi della chat, tendina della ricerca, elenco avvisi del widget se scrollabile): rimbalzo di pochi pixel al limite, come `use-rubber-band` di ComunicaPA, scritto in JS semplice (in `dashboard.js` o modulo condiviso).
- **Badge di «Noi del Comune»** guadagnato: piccolo "pop" a molla la prima volta che compare.
- Controlli nei form della plancia (checkbox della chat, textarea dei ticket): stile coerente coi token (bordi, focus, spunta animata), come nel backoffice.

### Conferma a due clic e avvisi (sostituiscono `confirm`/`alert`)

- `chat.js` «Bloccare …?» e `personalizza.js` «Togliere i preferiti…»: il bottone si **arma** al primo clic (il testo diventa la domanda/avvertimento, la conferma si espande sopra il bottone senza spostare gli altri), il secondo clic vale solo dopo `--arm-delay`; senza secondo clic si disarma dopo `--arm-timeout` (barra che si svuota). Esc o clic altrove disarma. Il testo di avvertimento di oggi non si perde (es. «Non riceverai più i suoi messaggi e non lo saprà»).
- `personalizza.js` `alert` sul salvataggio fallito: toast d'errore (resta finché chiuso), poi la ricarica come oggi.

## Verifica

- Test Go (come per il tema scuro, che legge CSS/JS/template): `TestThemeCSS`/`TestThemeTokensHaveDark` aggiornati a `light-dark()` (ogni token colore ha due valori; nessun colore fuori dai token); cookie → `data-tema` e `theme-color` nel template; valore di cookie non valido = `auto`; `motion.css` incluso e con il blocco `reduced-motion`; niente `confirm(`/`alert(` nei JS della plancia; JS controllati con `new Function(...)`.
- Contrasto AA calcolato dai token su tutti i livelli di rilievo (se il test esistente non lo fa, si aggiunge).
- Playwright manuale su dev (mock): chiaro, scuro, automatico; riduci movimento; confronto pixel del tema chiaro con `main` (stesso DB) a parte le animazioni.
- Suite `go test ./...` nel container, CI verde. Rilascio **minor** (0.28.0), `publiccode.yml` allineato.

## Lasciato al builder

- Struttura interna di `motion.css` e del JS (modulo condiviso o funzioni in `dashboard.js`).
- Adattamento dei valori scuri dei livelli alla palette della plancia, purché crescenti in luminosità e AA.
- Se l'admin rispetta il cookie del tema.
- Dove mettere il selettore nelle pagine senza testata.
