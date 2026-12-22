package identity

import (
	"testing"

	"github.com/go-ldap/ldap/v3"
)

// Fuzzing dei filtri LDAP costruiti da input dell'utente (nome dal login NTLM, testo di
// ricerca della rubrica): qualunque input deve dare un filtro valido con la stessa
// struttura, mai un filtro diverso (iniezione). Con `go test` girano solo i seed;
// esplorazione: go test ./internal/identity -run '^$' -fuzz FuzzSearchFilter -fuzztime 60s

var filterSeeds = []string{
	"", "rossi", "Mario Rossi", "*", "*)(objectClass=*", ")(|(cn=*", `\2a`, "\x00", "(", ")",
	"mrossi@comune.example", "a)(&(b=c", "é ü 漢字", "\\", "**", "\n\t",
}

// searchFilter: sempre un OR con un solo filtro per attributo, qualunque sia la query.
func FuzzSearchFilter(f *testing.F) {
	for _, s := range filterSeeds {
		f.Add(s)
	}
	attrs := []string{"cn", "mail", "sAMAccountName"}
	f.Fuzz(func(t *testing.T, q string) {
		filter := searchFilter(q, attrs...)
		p, err := ldap.CompileFilter(filter)
		if err != nil {
			t.Fatalf("query %q → filtro non valido %q: %v", q, filter, err)
		}
		if p.Tag != ldap.FilterOr || len(p.Children) != len(attrs) {
			t.Fatalf("query %q → struttura alterata: %q (tag %d, %d figli)", q, filter, p.Tag, len(p.Children))
		}
		for i, c := range p.Children {
			if c.Tag != ldap.FilterSubstrings || len(c.Children) == 0 || c.Children[0].Data.String() != attrs[i] {
				t.Fatalf("query %q → figlio %d non è una sottostringa su %s: %q", q, i, attrs[i], filter)
			}
		}
	})
}

// userFilter: un nome accettato dà sempre un AND con una sola uguaglianza in coda
// (sAMAccountName o userPrincipalName) dopo il filtro fisso degli utenti attivi.
func FuzzUserFilter(f *testing.F) {
	for _, s := range filterSeeds {
		f.Add(s)
	}
	fixed, err := ldap.CompileFilter("(&" + activeUsersFilter + ")")
	if err != nil {
		f.Fatal(err)
	}
	f.Fuzz(func(t *testing.T, username string) {
		filter, err := userFilter(username)
		if err != nil {
			return
		}
		p, err := ldap.CompileFilter(filter)
		if err != nil {
			t.Fatalf("nome %q → filtro non valido %q: %v", username, filter, err)
		}
		if p.Tag != ldap.FilterAnd || len(p.Children) != len(fixed.Children)+1 {
			t.Fatalf("nome %q → struttura alterata: %q", username, filter)
		}
		last := p.Children[len(p.Children)-1]
		if last.Tag != ldap.FilterEqualityMatch {
			t.Fatalf("nome %q → ultimo filtro non è un'uguaglianza: %q", username, filter)
		}
		if len(last.Children) != 2 {
			t.Fatalf("nome %q → uguaglianza malformata: %q", username, filter)
		}
		if a := last.Children[0].Data.String(); a != "sAMAccountName" && a != "userPrincipalName" {
			t.Fatalf("nome %q → attributo inatteso %q", username, a)
		}
		if v := last.Children[1].Data.String(); v != username {
			t.Fatalf("nome %q → valore cercato %q", username, v)
		}
	})
}
