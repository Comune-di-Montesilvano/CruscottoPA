package web

import (
	"os"
	"regexp"
	"strings"
	"testing"
)

func TestMotionCSS(t *testing.T) {
	s, _ := newTestServer(t, nil)
	if body := do(t, s, "GET", "/", nil, nil, nil).Body.String(); !strings.Contains(body, `<link rel="stylesheet" href="/static/css/motion.css">`) {
		t.Error("plancia_head: manca motion.css")
	}
	if body := do(t, s, "GET", "/admin/login", nil, nil, nil).Body.String(); strings.Contains(body, "motion.css") {
		t.Error("admin_login: motion.css è solo della plancia")
	}
	base, _ := os.ReadFile("../../web/templates/admin_base.html")
	if strings.Contains(string(base), "motion.css") {
		t.Error("admin_base: motion.css è solo della plancia")
	}

	app, _ := os.ReadFile("../../web/static/css/app.css")
	for _, want := range []string{
		"--motion-fast: 120ms;", "--motion-base: 220ms;", "--motion-enter: 320ms;",
		"--ease-out: cubic-bezier(.2,.7,.3,1);", "--ease-spring: cubic-bezier(.34,1.56,.64,1);",
		"--arm-delay: 600ms;", "--arm-timeout: 5s;",
	} {
		if !strings.Contains(string(app), want) {
			t.Errorf("app.css: manca il token %s", want)
		}
	}

	b, err := os.ReadFile("../../web/static/css/motion.css")
	if err != nil {
		t.Fatal(err)
	}
	css := string(b)
	if n := strings.Count(css, "@media (prefers-reduced-motion: reduce)"); n != 1 {
		t.Fatalf("motion.css: %d blocchi prefers-reduced-motion, ne serve uno", n)
	}
	i := strings.Index(css, "@media (prefers-reduced-motion: reduce)")
	block := css[i:]
	for _, p := range []string{"animation-duration", "transition-duration"} {
		if !regexp.MustCompile(p+`:\s*(0?\.0*1|1)ms\s*!important`).MatchString(block) {
			t.Errorf("motion.css: nel blocco reduced-motion manca %s <= 1ms !important", p)
		}
	}
	// plancia.css non ha più blocchi propri di reduced-motion per le animazioni spostate
	pl, _ := os.ReadFile("../../web/static/css/plancia.css")
	if regexp.MustCompile(`\b(news-in|chat-toast-in)\b`).Match(pl) {
		t.Error("plancia.css: news-in/chat-toast-in vanno rimossi (movimento in motion.css)")
	}
	if n := strings.Count(string(pl), "prefers-reduced-motion"); n != 0 {
		t.Errorf("plancia.css: %d blocchi reduced-motion, il blocco è solo in motion.css", n)
	}

	// niente proprietà di layout animate
	layout := regexp.MustCompile(`\b(width|height|top|left|right|bottom|margin[a-z-]*|padding[a-z-]*)\b`)
	for _, m := range regexp.MustCompile(`transition\s*:\s*([^;}]*)`).FindAllStringSubmatch(css, -1) {
		if layout.MatchString(m[1]) {
			t.Errorf("motion.css: transition su proprietà di layout: %s", m[0])
		}
	}
	for _, m := range regexp.MustCompile(`transition-property\s*:\s*([^;}]*)`).FindAllStringSubmatch(css, -1) {
		if layout.MatchString(m[1]) {
			t.Errorf("motion.css: transition-property di layout: %s", m[0])
		}
	}
	for _, kf := range regexp.MustCompile(`(?s)@keyframes\s+[\w-]+\s*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}`).FindAllStringSubmatch(css, -1) {
		for _, d := range regexp.MustCompile(`([\w-]+)\s*:`).FindAllStringSubmatch(kf[1], -1) {
			if layout.MatchString(d[1]) {
				t.Errorf("motion.css: @keyframes anima %s", d[1])
			}
		}
	}
	if stray := cssStrayColors(css); len(stray) > 0 {
		t.Errorf("motion.css: colori fuori dai token:\n%s", strings.Join(stray, "\n"))
	}
	for _, want := range []string{".is-entering", ".is-leaving", ".cp-dir-next", ".cp-dir-prev", ".badge.just-earned"} {
		if !strings.Contains(css, want) {
			t.Errorf("motion.css: manca la classe %s", want)
		}
	}
}

func TestMotionDurationRegexRejectsLong(t *testing.T) {
	re := regexp.MustCompile(`animation-duration:\s*(0?\.0*1|1)ms\s*!important`)
	for _, ok := range []string{"animation-duration: .01ms !important", "animation-duration: 1ms !important"} {
		if !re.MatchString(ok) {
			t.Errorf("%q deve passare", ok)
		}
	}
	for _, bad := range []string{"animation-duration: 101ms !important", "animation-duration: 11ms !important", "animation-duration: 1001ms !important"} {
		if re.MatchString(bad) {
			t.Errorf("%q deve fallire", bad)
		}
	}
}

func TestMotionJS(t *testing.T) {
	read := func(p string) string {
		t.Helper()
		b, err := os.ReadFile("../../web/" + p)
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}

	// motion.js nella plancia, prima degli altri script, mai nell'admin.
	s, _ := newTestServer(t, nil)
	body := do(t, s, "GET", "/", nil, nil, nil).Body.String()
	tag := `<script src="/static/js/motion.js"></script>`
	i, j := strings.Index(body, tag), strings.Index(body, `/static/js/dashboard.js`)
	if i < 0 || j < 0 || i > j {
		t.Errorf("plancia_head: motion.js (bloccante) va incluso prima di dashboard.js (%d, %d)", i, j)
	}
	if b := do(t, s, "GET", "/admin/login", nil, nil, nil).Body.String(); strings.Contains(b, "motion.js") {
		t.Error("admin_login: motion.js è solo della plancia")
	}
	if strings.Contains(read("templates/admin_base.html"), "motion.js") {
		t.Error("admin_base: motion.js è solo della plancia")
	}

	js := read("static/js/motion.js")
	if !regexp.MustCompile(`window\.CPMotion\s*=`).MatchString(js) {
		t.Error("motion.js: manca window.CPMotion")
	}
	for _, f := range []string{"openDialog", "closeDialog", "rubberBand", "slide"} {
		if !regexp.MustCompile(`\b` + f + `\s*[:(,]`).MatchString(js) {
			t.Errorf("motion.js: CPMotion.%s mancante", f)
		}
	}
	for _, want := range []string{`"pagereveal"`, `"pageswap"`, "navigation.activation", "tema-in-cambio", "transformOrigin", `"cancel"`, "prefers-reduced-motion"} {
		if !strings.Contains(js, want) {
			t.Errorf("motion.js: manca %s", want)
		}
	}

	// Transizioni tra documenti: solo in motion.css (l'admin non lo carica).
	css := read("static/css/motion.css")
	if !regexp.MustCompile(`@view-transition\s*\{\s*navigation:\s*auto;\s*\}`).MatchString(css) {
		t.Error("motion.css: manca @view-transition { navigation: auto; }")
	}
	for _, f := range []string{"static/css/app.css", "static/css/plancia.css"} {
		if strings.Contains(read(f), "@view-transition") {
			t.Errorf("%s: @view-transition sta solo in motion.css", f)
		}
	}
	for _, want := range []string{"view-transition-name: testata", "[data-dir=indietro]", "::view-transition-old(root)", "::view-transition-new(root)", ".rb-active", ".rb-release"} {
		if !strings.Contains(css, want) {
			t.Errorf("motion.css: manca %s", want)
		}
	}

	// Nessun showModal()/close() diretto sui dialog fuori da motion.js.
	direct := regexp.MustCompile(`\.(showModal|close)\(`)
	for _, f := range []string{"dashboard.js", "notifiche.js", "ticket.js", "chat.js"} {
		src := strings.ReplaceAll(read("static/js/"+f), "es.close()", "") // EventSource, non un dialog
		for _, m := range direct.FindAllString(src, -1) {
			t.Errorf("%s: %s diretto, passare da CPMotion", f, m)
		}
	}

	dash := read("static/js/dashboard.js")
	if !regexp.MustCompile(`CPMotion\.openDialog\(next, \{ x: window\.innerWidth / 2, y: window\.innerHeight / 2 \}\)`).MatchString(dash) {
		t.Error("dashboard.js: l'urgente si apre sempre dal centro della finestra, mai da un clic precedente")
	}
	// animationend del ::backdrop (220 ms) non chiude l'ingresso a molla (320 ms).
	if !strings.Contains(js, "!e.pseudoElement") {
		t.Error("motion.js: afterAnimation deve ignorare gli animationend dei pseudo-elementi")
	}
	// Esc non annullabile: chiusura nativa, nessuna uscita animata.
	if !strings.Contains(js, "!e.cancelable") {
		t.Error("motion.js: cancel non annullabile va lasciato alla chiusura nativa")
	}
	// Elastico della pagina intera (come use-rubber-band { page: true } del backoffice).
	if !strings.Contains(js, "rubberBand(document.body, { page: true })") || !strings.Contains(js, "pageBlocked") {
		t.Error("motion.js: manca l'elastico della pagina intera")
	}
	if !strings.Contains(css, "body.rb-page-active > :not(dialog, script, [popover], .cp-arm-bubble)") || !strings.Contains(css, "overscroll-behavior-y: none") {
		t.Error("motion.css: elastico della pagina (senza dialog/popover) e rimbalzo nativo spento")
	}
	// Timer di chiusura annullato alla riapertura.
	if !strings.Contains(js, "_cpCancelClose") {
		t.Error("motion.js: openDialog deve annullare una chiusura animata in corso")
	}
	if !strings.Contains(dash, "CPMotion.slide(") {
		t.Error("dashboard.js: carosello e calendario scorrono con CPMotion.slide")
	}

	cal := regexp.MustCompile(`hx-get="/partials/calendario\?mese=[^"]*"[^>]*hx-swap="outerHTML transition:true"`)
	if n := len(cal.FindAllString(read("templates/partials_dashboard.html"), -1)); n != 2 {
		t.Errorf("partials_dashboard: %d bottoni del mese con transition:true, ne servono 2", n)
	}
}

func TestNoNativeDialogsInPlancia(t *testing.T) {
	read := func(p string) string {
		t.Helper()
		b, err := os.ReadFile("../../web/static/" + p)
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	native := regexp.MustCompile(`(^|[^\w.])(window\.)?(confirm|alert)\(`)
	for _, f := range []string{"dashboard.js", "notifiche.js", "ticket.js", "chat.js", "personalizza.js", "tema.js", "motion.js"} {
		for _, line := range strings.Split(read("js/"+f), "\n") {
			line = stripLineComment(line)
			if native.MatchString(line) {
				t.Errorf("%s: popup nativo del browser: %s", f, strings.TrimSpace(line))
			}
		}
	}

	chat := read("js/chat.js")
	if !strings.Contains(chat, "CPMotion.armConfirm(") || !strings.Contains(chat, "Non riceverai più i suoi messaggi e non lo saprà.") {
		t.Error("chat.js: il blocco passa da CPMotion.armConfirm con l'avvertimento")
	}
	pers := read("js/personalizza.js")
	if !strings.Contains(pers, "CPMotion.armConfirm(") || !strings.Contains(pers, "Togliere i preferiti fissati e tornare all'ordine iniziale degli applicativi?") {
		t.Error("personalizza.js: Ripristina passa da CPMotion.armConfirm")
	}
	if !regexp.MustCompile(`CPMotion\.toast\(\s*"Non è stato possibile salvare la modifica\. La pagina si ricarica con l'ultimo ordine salvato\.",\s*\{\s*kind:\s*"error"`).MatchString(pers) {
		t.Error("personalizza.js: l'errore di salvataggio è un toast kind error")
	}

	js := read("js/motion.js")
	for _, want := range []string{"armConfirm", "toast", "--arm-delay", "--arm-timeout", `"Escape"`, `role", "alert"`, `role", "status"`, "aria-live"} {
		if !strings.Contains(js, want) {
			t.Errorf("motion.js: manca %s", want)
		}
	}
	// Il secondo clic vale solo dopo --arm-delay: confronto di tempo.
	if !strings.Contains(js, "performance.now()") {
		t.Error("motion.js: il secondo clic va confrontato con performance.now()")
	}
	if !regexp.MustCompile(`CPMotion\s*=\s*\{[^}]*armConfirm[^}]*toast`).MatchString(js) {
		t.Error("motion.js: CPMotion espone armConfirm e toast")
	}
	css := read("css/motion.css")
	for _, want := range []string{".cp-arm-bubble", ".cp-toasts", "mo-arm-drain", "var(--arm-timeout)"} {
		if !strings.Contains(css, want) {
			t.Errorf("motion.css: manca %s", want)
		}
	}
	// La pila dei toast e popover manuale (top layer, fuori dall elastico di pagina).
	if !strings.Contains(js, `"manual"`) {
		t.Error("motion.js: bolla e toast sono popover manuali (top layer, fuori dall'elastico)")
	}
}

// stripLineComment: la riga senza il commento // finale, ignorando i // dentro
// le stringhe JS ('…', "…", `…` su una riga), così un URL non nasconde codice.
func stripLineComment(line string) string {
	var quote byte
	for i := 0; i < len(line); i++ {
		c := line[i]
		switch {
		case quote != 0:
			if c == '\\' {
				i++
			} else if c == quote {
				quote = 0
			}
		case c == '\'' || c == '"' || c == '`':
			quote = c
		case c == '/' && i+1 < len(line) && line[i+1] == '/':
			return line[:i]
		}
	}
	return line
}
