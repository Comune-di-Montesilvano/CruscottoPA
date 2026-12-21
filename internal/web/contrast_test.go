package web

import (
	"math"
	"os"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

var cssLightDarkHex = regexp.MustCompile(`light-dark\(\s*(#[0-9a-fA-F]{3,6})\s*,\s*(#[0-9a-fA-F]{3,6})\s*\)`)

// planciaTokens legge i token di body.plancia con valore light-dark(#chiaro, #scuro)
// (o alias var(--altro) risolti); i valori con color-mix() o rgba() sono saltati.
func planciaTokens(t *testing.T) map[string][2]string {
	t.Helper()
	b, err := os.ReadFile("../../web/static/css/plancia.css")
	if err != nil {
		t.Fatal(err)
	}
	css := cssComment.ReplaceAllString(string(b), "")
	end := strings.Index(css, "\n}")
	if end < 0 {
		t.Fatal("body.plancia non chiuso")
	}
	raw := map[string]string{}
	for _, m := range cssTokenDef.FindAllStringSubmatch(css[:end], -1) {
		raw[m[1]] = strings.TrimSpace(m[2])
	}
	out := map[string][2]string{}
	var resolve func(n string, depth int) (v [2]string, ok bool)
	resolve = func(n string, depth int) ([2]string, bool) {
		v, has := raw[n]
		if !has || depth > 5 {
			return [2]string{}, false
		}
		if m := cssLightDarkHex.FindStringSubmatch(v); m != nil && cssLightDarkHex.FindString(v) == v {
			return [2]string{m[1], m[2]}, true
		}
		if strings.HasPrefix(v, "var(--") && strings.HasSuffix(v, ")") {
			return resolve(v[4:len(v)-1], depth+1)
		}
		return [2]string{}, false
	}
	for n := range raw {
		if v, ok := resolve(n, 0); ok {
			out[n] = v
		}
	}
	return out
}

func hexLuminance(t *testing.T, h string) float64 {
	t.Helper()
	h = strings.TrimPrefix(h, "#")
	if len(h) == 3 {
		h = string([]byte{h[0], h[0], h[1], h[1], h[2], h[2]})
	}
	if len(h) != 6 {
		t.Fatalf("colore non valido: #%s", h)
	}
	var ch [3]float64
	for i := range ch {
		n, err := strconv.ParseUint(h[i*2:i*2+2], 16, 8)
		if err != nil {
			t.Fatal(err)
		}
		c := float64(n) / 255
		if c <= 0.03928 {
			ch[i] = c / 12.92
		} else {
			ch[i] = math.Pow((c+0.055)/1.055, 2.4)
		}
	}
	return 0.2126*ch[0] + 0.7152*ch[1] + 0.0722*ch[2]
}

func contrast(t *testing.T, a, b string) float64 {
	la, lb := hexLuminance(t, a), hexLuminance(t, b)
	if la < lb {
		la, lb = lb, la
	}
	return (la + 0.05) / (lb + 0.05)
}

func TestPlanciaElevation(t *testing.T) {
	tok := planciaTokens(t)
	var prev float64 = -1
	for i := 0; i <= 4; i++ {
		n := "--p-elev-" + strconv.Itoa(i)
		v, ok := tok[n]
		if !ok {
			t.Fatalf("manca %s con light-dark(#chiaro, #scuro)", n)
		}
		l := hexLuminance(t, v[1])
		if l <= prev {
			t.Errorf("%s scuro %s non è più luminoso del livello precedente", n, v[1])
		}
		prev = l
		if i >= 1 {
			if !strings.EqualFold(v[0], "#fff") && !strings.EqualFold(v[0], "#ffffff") {
				t.Errorf("%s chiaro = %s, atteso il bianco delle superfici", n, v[0])
			}
		}
	}
	b, _ := os.ReadFile("../../web/static/css/plancia.css")
	if !regexp.MustCompile(`--p-elev-edge:\s*light-dark\(transparent,\s*[^)]+\)`).Match(b) {
		t.Error("--p-elev-edge deve essere light-dark(transparent, <bordo chiaro>)")
	}
}

func TestPlanciaFieldLineOnPage(t *testing.T) {
	// anche sullo sfondo pagina chiaro (#f4f6fa) la linea dei campi regge 3:1
	if c := contrast(t, planciaTokens(t)["--p-field-line"][0], "#f4f6fa"); c < 3 {
		t.Errorf("--p-field-line chiaro su pagina = %.2f:1", c)
	}
}

func TestPlanciaContrast(t *testing.T) {
	tok := planciaTokens(t)
	for theme, idx := range map[string]int{"chiaro": 0, "scuro": 1} {
		for lvl := 1; lvl <= 4; lvl++ {
			bg, ok := tok["--p-elev-"+strconv.Itoa(lvl)]
			if !ok {
				t.Fatalf("manca --p-elev-%d", lvl)
			}
			for _, n := range []string{"--p-text", "--p-text-2", "--p-text-3"} {
				if c := contrast(t, tok[n][idx], bg[idx]); c < 4.5 {
					t.Errorf("%s: %s su --p-elev-%d = %.2f:1, servono 4.5:1", theme, n, lvl, c)
				}
			}
			if c := contrast(t, tok["--p-field-line"][idx], bg[idx]); c < 3 {
				t.Errorf("%s: --p-field-line su --p-elev-%d = %.2f:1, servono 3:1", theme, lvl, c)
			}
		}
	}
}

// --p-text-4 è testo in .foot (pagina), .chat-logout (dialog chat = livello 3), .badge (--p-badge-bg); il toast (livello 4) non lo usa.
func TestPlanciaText4Contrast(t *testing.T) {
	tok := planciaTokens(t)
	for theme, idx := range map[string]int{"chiaro": 0, "scuro": 1} {
		for _, bg := range []string{"--p-page", "--p-elev-1", "--p-elev-2", "--p-elev-3", "--p-badge-bg"} {
			if c := contrast(t, tok["--p-text-4"][idx], tok[bg][idx]); c < 4.5 {
				t.Errorf("%s: --p-text-4 su %s = %.2f:1, servono 4.5:1", theme, bg, c)
			}
		}
	}
}

// Selettore del tema sulla banda: icone non attive (bianco) sulla pillola (--p-band-1 al 35% sopra la
// banda, caso peggiore = parte più chiara --p-band-3) e icona attiva sul pomello: componenti, 3:1.
func TestThemeSwitchContrast(t *testing.T) {
	mix := func(fg, bg string, p float64) string {
		ch := func(h string, i int) float64 {
			n, _ := strconv.ParseUint(strings.TrimPrefix(h, "#")[i*2:i*2+2], 16, 8)
			return float64(n)
		}
		out := "#"
		for i := 0; i < 3; i++ {
			h := "0" + strconv.FormatUint(uint64(math.Round(ch(fg, i)*p+ch(bg, i)*(1-p))), 16)
			out += h[len(h)-2:]
		}
		return out
	}
	tok := planciaTokens(t)
	for theme, idx := range map[string]int{"chiaro": 0, "scuro": 1} {
		pill := mix(tok["--p-band-1"][idx], tok["--p-band-3"][idx], 0.35)
		if c := contrast(t, tok["--p-on-fill"][idx], pill); c < 3 {
			t.Errorf("%s: icona non attiva su pillola = %.2f:1", theme, c)
		}
		if c := contrast(t, tok["--p-band-cta-text-2"][idx], tok["--p-band-cta-bg"][idx]); c < 3 {
			t.Errorf("%s: icona attiva su pomello = %.2f:1", theme, c)
		}
	}
}
