package web

import (
	"net/http"
	"regexp"
	"strings"
	"testing"
)

// Selettore del tema: icone e pillola da 32px, area cliccabile alta 44px
// (::before trasparente). In larghezza resta 32px: i bottoni sono attaccati e
// aree sovrapposte renderebbero il clic ambiguo.
func TestThemeSwitchHitArea(t *testing.T) {
	css := readWeb(t, "static/css/plancia.css")
	if !strings.Contains(css, ".tema-switch button { position: relative; z-index: 1; width: 32px; height: 32px;") {
		t.Error("plancia.css: i bottoni del tema restano 32x32 (nessun cambio di layout)")
	}
	m := regexp.MustCompile(`\.tema-switch button::before\s*\{([^}]*)\}`).FindStringSubmatch(css)
	if m == nil {
		t.Fatal("plancia.css: manca l'area cliccabile .tema-switch button::before")
	}
	for _, want := range []string{`content: ""`, "position: absolute", "inset: -6px 0"} {
		if !strings.Contains(m[1], want) {
			t.Errorf("plancia.css: .tema-switch button::before senza %q (32 + 2×6 = 44px in altezza)", want)
		}
	}
}

// Passaggio del mouse sui bottoni non scelti: velatura leggera, solo con un
// puntatore che ha l'hover.
func TestThemeSwitchHover(t *testing.T) {
	css := readWeb(t, "static/css/plancia.css")
	if !regexp.MustCompile(`@media \(hover: hover\) \{\s*\.tema-switch button:not\(\[aria-checked="true"\]\):hover \{ background: color-mix\(in srgb, var\(--p-on-fill\) 14%, transparent\); \}\s*\}`).MatchString(css) {
		t.Error("plancia.css: manca l'hover dei bottoni del tema sotto @media (hover: hover)")
	}
	if !strings.Contains(css, "transition: color var(--motion-base) var(--ease-out), background-color var(--motion-fast) var(--ease-out);") {
		t.Error("plancia.css: lo sfondo dei bottoni del tema passa in --motion-fast")
	}
}

// Firefox manda la rotella in righe (deltaMode 1) o pagine (2): si converte in
// pixel prima della resistenza, altrimenti il rimbalzo è quasi invisibile.
func TestRubberBandWheelDeltaMode(t *testing.T) {
	js := readWeb(t, "static/js/motion.js")
	if !strings.Contains(js, "e.deltaMode === 1 ? e.deltaY * 16") || !strings.Contains(js, "e.deltaMode === 2 ? e.deltaY * window.innerHeight") {
		t.Error("motion.js: deltaMode della rotella non normalizzato (righe ×16, pagine ×altezza finestra)")
	}
	if strings.Contains(js, "raw -= e.deltaY") {
		t.Error("motion.js: l'elastico usa deltaY grezzo invece dei pixel normalizzati")
	}
}

// Touch: comportamento nativo (trascina giù per ricaricare su Android, rimbalzo
// iOS). L'elastico di pagina solo per rotella e trackpad; overscroll spento
// solo con un puntatore fine.
func TestPageRubberBandWheelOnly(t *testing.T) {
	js := readWeb(t, "static/js/motion.js")
	if !strings.Contains(js, "if (page) return; // pagina: al touch il comportamento nativo") {
		t.Error("motion.js: l'elastico di pagina non deve gestire il touch")
	}
	css := readWeb(t, "static/css/motion.css")
	if regexp.MustCompile(`(?m)^html, body \{ overscroll-behavior-y: none; \}`).MatchString(css) {
		t.Error("motion.css: overscroll-behavior-y: none per tutti spegne il trascina-per-ricaricare al touch")
	}
	// Scelta per input, non per media query: anche i portatili touch (puntatore
	// principale fine) hanno il nativo al dito e l'elastico alla rotella.
	if strings.Contains(css, "@media (pointer: fine)") {
		t.Error("motion.css: overscroll scelto per input (html.cp-touch), non con @media (pointer: fine)")
	}
	if !strings.Contains(css, "html:not(.cp-touch), html:not(.cp-touch) body { overscroll-behavior-y: none; }") {
		t.Error("motion.css: overscroll-behavior-y: none solo senza html.cp-touch")
	}
	// Al dito i contenitori interni non passano il tiro alla pagina (niente
	// ricarica da dentro la chat); alla rotella sì (pageCanScroll).
	if !strings.Contains(css, "html.cp-touch :is(.chat-msgs-wrap, .search-results, [data-elastico]) { overscroll-behavior-y: contain; }") {
		t.Error("motion.css: contenitori interni con overscroll-behavior-y: contain solo al touch")
	}
	for _, want := range []string{
		`root.classList.toggle("cp-touch", e.pointerType !== "mouse")`,
		`matchMedia("(pointer: coarse)").matches) root.classList.add("cp-touch")`,
		`window.addEventListener("wheel", () => root.classList.remove("cp-touch"), { capture: true, passive: true })`,
	} {
		if !strings.Contains(js, want) {
			t.Errorf("motion.js: manca %s", want)
		}
	}
	// Selettore CSS e JS degli elastici interni allineati.
	if !strings.Contains(js, `const RUBBER = ".chat-msgs-wrap, .search-results, [data-elastico]";`) {
		t.Error("motion.js: RUBBER non allineato al selettore di motion.css")
	}
}

// Pagine della plancia: Cache-Control no-cache (Indietro rivalida contatori,
// pallini e tema; no-store romperebbe la bfcache). Chi ha già il suo lo tiene.
func TestPlanciaCacheControl(t *testing.T) {
	s, _ := newChatServer(t, nil)
	for _, p := range []string{"/", "/avvisi"} {
		rec := do(t, s, "GET", p, nil, nil, nil)
		if rec.Code != http.StatusOK || rec.Header().Get("Cache-Control") != "no-cache" {
			t.Errorf("%s: %d Cache-Control=%q, atteso no-cache", p, rec.Code, rec.Header().Get("Cache-Control"))
		}
	}
	for _, p := range []string{"/chat", "/ticket"} {
		if cc := do(t, s, "GET", p, nil, nil, nil).Header().Get("Cache-Control"); cc != "no-store" {
			t.Errorf("%s: Cache-Control=%q, resta no-store", p, cc)
		}
	}
	if cc := do(t, s, "GET", "/admin/login", nil, nil, nil).Header().Get("Cache-Control"); cc == "no-cache" {
		t.Error("/admin/login: l'admin non cambia")
	}
}

// Spazio tenuto sul bottone armato: come Invio, le ripetizioni non confermano.
func TestArmConfirmHeldSpace(t *testing.T) {
	js := readWeb(t, "static/js/motion.js")
	if !strings.Contains(js, `if ((e.key === "Enter" || e.key === " ") && e.repeat && e.target === btn) e.preventDefault();`) {
		t.Error("motion.js: armConfirm deve ignorare anche lo Spazio tenuto")
	}
}

// Toast d'errore di personalizza scalzato dalla pila: niente ricarica anticipata.
func TestPersonalizzaToastEvicted(t *testing.T) {
	js := readWeb(t, "static/js/motion.js")
	if !strings.Contains(js, `old._cpRemove("evicted")`) || !strings.Contains(js, "o.onClose(why)") {
		t.Error("motion.js: onClose riceve il motivo, \"evicted\" per i toast scalzati dalla pila")
	}
	pers := readWeb(t, "static/js/personalizza.js")
	if !strings.Contains(pers, `onClose: (why) => { if (why !== "evicted") reload(); }`) {
		t.Error("personalizza.js: un toast scalzato non deve ricaricare prima del tempo")
	}
}

func TestStripLineComment(t *testing.T) {
	for in, want := range map[string]string{
		`foo(); // alert(1)`:                     `foo(); `,
		`fetch("https://x/y"); alert(1)`:         `fetch("https://x/y"); alert(1)`,
		`a('//'); b(); // c`:                     `a('//'); b(); `,
		"t(`a//b`); alert(2) // x":               "t(`a//b`); alert(2) ",
		`s("say \"//\" ok"); confirm(1) // fine`: `s("say \"//\" ok"); confirm(1) `,
	} {
		if got := stripLineComment(in); got != want {
			t.Errorf("stripLineComment(%q) = %q, atteso %q", in, got, want)
		}
	}
}
