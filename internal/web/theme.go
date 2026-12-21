package web

import (
	"bytes"
	"net/http"
	"regexp"
)

// themeCookie: tema scelto dall'utente per la plancia (auto, chiaro, scuro).
const themeCookie = "cruscotto_tema"

// themeFromRequest legge il cookie del tema; assente o non in lista = auto.
func themeFromRequest(r *http.Request) string {
	c, err := r.Cookie(themeCookie)
	if err != nil {
		return "auto"
	}
	switch c.Value {
	case "chiaro", "scuro":
		return c.Value
	}
	return "auto"
}

var (
	htmlOpen       = []byte(`<html lang="it">`)
	themeLightMeta = regexp.MustCompile(`<meta name="theme-color" content="#1565c0" media="\(prefers-color-scheme: light\)">`)
	themeDarkMeta  = regexp.MustCompile(`<meta name="theme-color" content="#0f3a78" media="\(prefers-color-scheme: dark\)">`)
)

// withTheme marca la prima <html lang="it"> con data-tema; con un tema fisso
// lascia una sola meta theme-color, senza media. Il valore non in lista
// diventa auto: nell'HTML non finisce mai altro.
func withTheme(page []byte, tema string) []byte {
	switch tema {
	case "chiaro", "scuro":
	default:
		tema = "auto"
	}
	// il selettore (template tema_switch) nasce senza scelta: qui si marca quella attiva
	page = bytes.Replace(page, []byte(`data-tema-scelta="`+tema+`" aria-checked="false" tabindex="-1"`), []byte(`data-tema-scelta="`+tema+`" aria-checked="true" tabindex="0"`), 1)
	page = bytes.Replace(page, htmlOpen, []byte(`<html lang="it" data-tema="`+tema+`">`), 1)
	switch tema {
	case "chiaro":
		page = themeDarkMeta.ReplaceAll(themeLightMeta.ReplaceAll(page, []byte(`<meta name="theme-color" content="#1565c0">`)), nil)
	case "scuro":
		page = themeDarkMeta.ReplaceAll(themeLightMeta.ReplaceAll(page, nil), []byte(`<meta name="theme-color" content="#0f3a78">`))
	}
	return page
}
