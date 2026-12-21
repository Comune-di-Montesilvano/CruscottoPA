package web

import (
	"net/http"
	"os"
	"regexp"
	"strings"
	"testing"
)

func readWeb(t *testing.T, p string) string {
	t.Helper()
	b, err := os.ReadFile("../../web/" + p)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// Indietro del browser (bfcache o HTML dalla cache HTTP): la pagina torna
// com'era, il tema scelto intanto altrove sta nel cookie e va riapplicato
// senza animazione, al caricamento e a ogni pageshow.
func TestThemeJSBfcache(t *testing.T) {
	js := readWeb(t, "static/js/tema.js")
	if !regexp.MustCompile(`addEventListener\(\s*'pageshow',\s*riallinea\s*\)`).MatchString(js) || !regexp.MustCompile(`(?m)^\s*riallinea\(\);`).MatchString(js) {
		t.Error("tema.js: il tema si riallinea al cookie subito e a ogni pageshow")
	}
	// Non solo e.persisted: Chrome su Indietro rimette anche l'HTML della cache HTTP.
	if regexp.MustCompile(`if \(!e(\s*&&\s*e)?\.persisted\) return`).MatchString(js) {
		t.Error("tema.js: il riallineamento non va limitato a e.persisted (cache HTTP su Indietro)")
	}
	if !strings.Contains(js, "document.cookie.split") {
		t.Error("tema.js: al ritorno da bfcache il tema si rilegge da document.cookie")
	}
	if !regexp.MustCompile(`\[\s*'auto'\s*,\s*'chiaro'\s*,\s*'scuro'\s*\]`).MatchString(js) {
		t.Error("tema.js: valore del cookie normalizzato su auto|chiaro|scuro")
	}
	// Il gestore non dipende dal selettore: niente uscita anticipata prima.
	if i, j := strings.Index(js, "if (!group) return;"), strings.Index(js, "'pageshow'"); i >= 0 && i < j {
		t.Error("tema.js: il pageshow va registrato anche senza selettore")
	}
}

// Spille di «I tuoi ultimi 30 giorni»: pop la prima volta che compaiono.
func TestBadgePop(t *testing.T) {
	js := readWeb(t, "static/js/motion.js")
	for _, want := range []string{`"cruscotto:badge-visti"`, `"just-earned"`, "earnBadge"} {
		if !strings.Contains(js, want) {
			t.Errorf("motion.js: manca %s", want)
		}
	}
	if !regexp.MustCompile(`CPMotion\s*=\s*\{[^}]*earnBadge`).MatchString(js) {
		t.Error("motion.js: CPMotion espone earnBadge")
	}
	// Primo accesso senza elenco salvato: tutte viste, nessun pop.
	if !strings.Contains(js, "seen === null") {
		t.Error("motion.js: al primo accesso le spille già prese si segnano viste senza pop")
	}
	if !strings.Contains(js, "wireBadges(document)") || !regexp.MustCompile(`htmx:afterSettle[^\n]*wireBadges\(`).MatchString(js) {
		t.Error("motion.js: spille controllate al caricamento e dopo gli scambi HTMX")
	}
	n := readWeb(t, "static/js/notifiche.js")
	if !strings.Contains(n, "CPMotion.earnBadge(badge)") {
		t.Error("notifiche.js: la spilla presa dal vivo passa da CPMotion.earnBadge")
	}
}

// motion.js bloccante in testa: pagereveal registrato prima del primo render.
func TestMotionJSRenderBlocking(t *testing.T) {
	s, _ := newTestServer(t, nil)
	body := do(t, s, "GET", "/", nil, nil, nil).Body.String()
	tag := `<script src="/static/js/motion.js"></script>`
	i := strings.Index(body, tag)
	if i < 0 || strings.Contains(body, `motion.js" defer`) {
		t.Fatal("plancia_head: motion.js senza defer (pagereveal prima del primo render)")
	}
	for _, other := range []string{"htmx.min.js", "dashboard.js", "notifiche.js", "chat.js", "tema.js"} {
		if j := strings.Index(body, "/static/js/"+other); j < 0 || j < i {
			t.Errorf("plancia_head: motion.js va prima di %s", other)
		}
	}
	js := readWeb(t, "static/js/motion.js")
	// Nel <head> body non esiste ancora: solo dentro funzioni chiamate dopo.
	if !strings.Contains(js, `document.readyState === "loading"`) {
		t.Error("motion.js: wireAll aspetta DOMContentLoaded")
	}
	for _, line := range strings.Split(js, "\n") {
		if strings.HasPrefix(line, "\tconst ") && !strings.Contains(line, "=>") && strings.Contains(line, "document.body") {
			t.Errorf("motion.js: document.body letto al caricamento: %s", strings.TrimSpace(line))
		}
	}
}

// Uscite animate della tendina di ricerca e del popup della chat.
func TestExitAnimationsWired(t *testing.T) {
	js := readWeb(t, "static/js/motion.js")
	if !regexp.MustCompile(`CPMotion\s*=\s*\{[^}]*\bleave\b`).MatchString(js) {
		t.Error("motion.js: CPMotion espone leave")
	}
	dash := readWeb(t, "static/js/dashboard.js")
	if !strings.Contains(dash, "CPMotion.leave(list") {
		t.Error("dashboard.js: la tendina della ricerca esce con CPMotion.leave")
	}
	if !strings.Contains(dash, "CPMotion.stay(list)") {
		t.Error("dashboard.js: la tendina riaperta annulla l'uscita in corso")
	}
	chat := readWeb(t, "static/js/chat.js")
	if !strings.Contains(chat, "CPMotion.leave(toast") {
		t.Error("chat.js: il popup della chat esce con CPMotion.leave")
	}
	if strings.Contains(chat, "toast.hidden = true") {
		t.Error("chat.js: il popup non si nasconde più di colpo")
	}
}

// Riduci movimento: la regola deve battere quella dell'elastico di pagina.
func TestReducedMotionPageRubberSpecificity(t *testing.T) {
	css := readWeb(t, "static/css/motion.css")
	i := strings.Index(css, "@media (prefers-reduced-motion: reduce)")
	if i < 0 {
		t.Fatal("motion.css: manca il blocco reduced-motion")
	}
	block := css[i:]
	for _, want := range []string{
		"body.rb-page-active > :not(dialog, script, [popover], .cp-arm-bubble)",
		"body.rb-page-release > :not(dialog, script, [popover], .cp-arm-bubble)",
	} {
		if !strings.Contains(block, want) {
			t.Errorf("motion.css: nel blocco reduced-motion manca %s (stessa specificità)", want)
		}
	}
	if strings.Contains(block, "body.rb-page-active > *") {
		t.Error("motion.css: body.rb-page-active > * perde in specificità")
	}
}

// Pila dei toast spostata in una finestra: alla chiusura torna nel body.
func TestToastStackBackToBody(t *testing.T) {
	js := readWeb(t, "static/js/motion.js")
	i := strings.Index(js, "function toast(")
	if i < 0 {
		t.Fatal("motion.js: manca toast")
	}
	if !regexp.MustCompile(`addEventListener\("close", [^\n]*\{ once: true \}`).MatchString(js[i:]) {
		t.Error("motion.js: alla chiusura della finestra ospite la pila dei toast torna nel body")
	}
	if !strings.Contains(js[i:], "document.body.append(box)") {
		t.Error("motion.js: la pila torna nel body")
	}
}

// withTheme lavora sulle meta reali di plancia_head: una sola con chiaro/scuro,
// due con auto.
func TestPlanciaThemeMetaCount(t *testing.T) {
	s, _ := newTestServer(t, nil)
	for tema, want := range map[string]int{"chiaro": 1, "scuro": 1, "auto": 2} {
		for _, p := range []string{"/", "/avvisi"} {
			body := do(t, s, "GET", p, nil, &http.Cookie{Name: themeCookie, Value: tema}, nil).Body.String()
			if n := strings.Count(body, `<meta name="theme-color"`); n != want {
				t.Errorf("%s con %s: %d meta theme-color, attese %d", p, tema, n, want)
			}
			if tema != "auto" && regexp.MustCompile(`<meta name="theme-color"[^>]*media=`).MatchString(body) {
				t.Errorf("%s con %s: la meta theme-color non deve avere media", p, tema)
			}
		}
	}
}
