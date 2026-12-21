package web

import (
	"net/http"
	"os"
	"strings"
	"testing"
)

func TestThemeSwitchOnPlanciaPages(t *testing.T) {
	s, _ := newChatServer(t, nil)
	c := &http.Cookie{Name: themeCookie, Value: "scuro"}
	for _, p := range []string{"/", "/avvisi", "/avvisi/9999", "/guide/999", "/ticket", "/chat"} {
		rec := do(t, s, "GET", p, nil, c, nil)
		body := rec.Body.String()
		if rec.Code != 200 {
			t.Errorf("%s: %d", p, rec.Code)
			continue
		}
		for _, want := range []string{
			`role="radiogroup" aria-label="Tema"`,
			`data-tema-scelta="auto"`, `data-tema-scelta="chiaro"`, `data-tema-scelta="scuro"`,
			`Automatico (come il computer)`, `Chiaro`, `Scuro`,
			`desktop_windows`, `light_mode`, `dark_mode`,
			`/static/js/tema.js`,
		} {
			if !strings.Contains(body, want) {
				t.Errorf("%s: manca %q", p, want)
			}
		}
		if n := strings.Count(body, `aria-checked="true"`); n != 1 || !strings.Contains(body, `data-tema-scelta="scuro" aria-checked="true"`) {
			t.Errorf("%s: aria-checked=true deve stare solo su scuro (%d)", p, n)
		}
		if strings.Count(body, `class="tema-switch"`) != 1 {
			t.Errorf("%s: un solo selettore", p)
		}
	}
	if body := do(t, s, "GET", "/admin/login", nil, c, nil).Body.String(); strings.Contains(body, "tema-switch") || strings.Contains(body, "tema.js") {
		t.Error("/admin/login non deve avere il selettore")
	}
	// senza cookie: auto selezionato
	body := do(t, s, "GET", "/avvisi", nil, nil, nil).Body.String()
	if !strings.Contains(body, `data-tema-scelta="auto" aria-checked="true"`) {
		t.Error("senza cookie: auto selezionato")
	}
}

func TestThemeJS(t *testing.T) {
	b, err := os.ReadFile("../../web/static/js/tema.js")
	if err != nil {
		t.Fatal(err)
	}
	js := string(b)
	for _, want := range []string{
		"cruscotto_tema=", "SameSite=Lax", "max-age=31536000", "startViewTransition", "prefers-reduced-motion",
		"clip-path", "circle(", "duration: 550", "ArrowLeft", "ArrowRight", "Home", "End", "tema-in-cambio", "theme-color",
	} {
		if !strings.Contains(strings.ToLower(js), strings.ToLower(want)) {
			t.Errorf("tema.js: manca %q", want)
		}
	}
}

func TestThemeMotionTokensAndInkCSS(t *testing.T) {
	app, _ := os.ReadFile("../../web/static/css/app.css")
	for _, want := range []string{
		"--motion-fast: 120ms", "--motion-base: 220ms", "--motion-enter: 320ms",
		"--ease-out: cubic-bezier(.2,.7,.3,1)", "--ease-spring: cubic-bezier(.34,1.56,.64,1)",
		"--arm-delay: 600ms", "--arm-timeout: 5s",
	} {
		if !strings.Contains(string(app), want) {
			t.Errorf("app.css: manca %q", want)
		}
	}
	pl, _ := os.ReadFile("../../web/static/css/plancia.css")
	if !strings.Contains(string(pl), "html.tema-in-cambio::view-transition-new(root)") {
		t.Error("plancia.css: inchiostro non limitato a html.tema-in-cambio")
	}
}

// Con il pulsante indietro la barra ha tre figli (indietro, marchio, selettore):
// il marchio resta a destra accanto al selettore, come su main prima del selettore.
func TestThemeSwitchKeepsBrandRight(t *testing.T) {
	pl, _ := os.ReadFile("../../web/static/css/plancia.css")
	if !strings.Contains(string(pl), ".hero-bar .back-btn ~ .brand { margin-left: auto; }") {
		t.Error("plancia.css: con il pulsante indietro il marchio non resta a destra")
	}
}
