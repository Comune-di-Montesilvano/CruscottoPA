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
