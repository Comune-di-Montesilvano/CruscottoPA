package web

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestThemeFromRequest(t *testing.T) {
	cases := []struct{ name, value, want string }{
		{"assente", "", "auto"},
		{"auto", "auto", "auto"},
		{"chiaro", "chiaro", "chiaro"},
		{"scuro", "scuro", "scuro"},
		{"maiuscole", "Scuro", "auto"},
		{"inglese", "dark", "auto"},
		{"script", "<script>", "auto"},
		{"lungo", strings.Repeat("a", 300), "auto"},
	}
	for _, c := range cases {
		r := httptest.NewRequest("GET", "/", nil)
		if c.value != "" {
			r.AddCookie(&http.Cookie{Name: themeCookie, Value: c.value})
		}
		if got := themeFromRequest(r); got != c.want {
			t.Errorf("%s: %q, voglio %q", c.name, got, c.want)
		}
	}
}

func TestWithTheme(t *testing.T) {
	const page = "<!doctype html>\n<html lang=\"it\">\n<head><meta name=\"theme-color\" content=\"#1565c0\" media=\"(prefers-color-scheme: light)\">\n\t<meta name=\"theme-color\" content=\"#0f3a78\" media=\"(prefers-color-scheme: dark)\"><html lang=\"it\">"
	light := `<meta name="theme-color" content="#1565c0" media="(prefers-color-scheme: light)">`
	dark := `<meta name="theme-color" content="#0f3a78" media="(prefers-color-scheme: dark)">`

	got := string(withTheme([]byte(page), "auto"))
	if !strings.Contains(got, `<html lang="it" data-tema="auto">`) || !strings.Contains(got, light) || !strings.Contains(got, dark) {
		t.Errorf("auto: %s", got)
	}
	if strings.Count(got, "data-tema") != 1 {
		t.Errorf("solo la prima <html> va marcata: %s", got)
	}

	got = string(withTheme([]byte(page), "chiaro"))
	if !strings.Contains(got, `data-tema="chiaro"`) || !strings.Contains(got, `<meta name="theme-color" content="#1565c0">`) ||
		strings.Count(got, "theme-color") != 1 || strings.Contains(got, "#0f3a78") {
		t.Errorf("chiaro: %s", got)
	}

	got = string(withTheme([]byte(page), "scuro"))
	if !strings.Contains(got, `data-tema="scuro"`) || !strings.Contains(got, `<meta name="theme-color" content="#0f3a78">`) ||
		strings.Count(got, "theme-color") != 1 || strings.Contains(got, "#1565c0") {
		t.Errorf("scuro: %s", got)
	}

	// valore non in lista: mai nell'HTML
	got = string(withTheme([]byte(page), `"><script>`))
	if !strings.Contains(got, `data-tema="auto"`) || strings.Contains(got, "<script>") {
		t.Errorf("valore non valido: %s", got)
	}
}

func TestPlanciaPagesCarryTheme(t *testing.T) {
	s, _ := newChatServer(t, nil)
	c := &http.Cookie{Name: themeCookie, Value: "scuro"}
	for _, p := range []string{"/", "/avvisi", "/guide/999", "/ticket", "/chat"} {
		rec := do(t, s, "GET", p, nil, c, nil)
		if rec.Code != 200 || !strings.Contains(rec.Body.String(), `<html lang="it" data-tema="scuro">`) {
			t.Errorf("%s: %d, manca data-tema=scuro", p, rec.Code)
		}
	}
	if body := do(t, s, "GET", "/admin/login", nil, c, nil).Body.String(); strings.Contains(body, "data-tema") {
		t.Error("/admin/login non deve avere data-tema")
	}
	if body := do(t, s, "GET", "/", nil, nil, nil).Body.String(); !strings.Contains(body, `data-tema="auto"`) {
		t.Error("senza cookie: auto")
	}
}
