package backup

import (
	"archive/tar"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Fuzzing dei nomi delle voci di un archivio di ripristino (input non fidato: lo carica
// l'admin, ma può arrivare da chiunque). Con `go test` girano solo i seed; esplorazione:
//   go test ./internal/backup -run '^$' -fuzz FuzzEntryNameStaysInside -fuzztime 60s

var entrySeeds = []string{
	"manifest.json", "cruscotto.db", "uploads", "uploads/", "uploads/a.png", "uploads/x/y.pdf",
	"../cruscotto.db", "uploads/../../etc/passwd", "/etc/passwd", `uploads\..\x`, "C:/x",
	"uploads/./a", "uploads//a", "uploads/NUL", "uploads/..", "./manifest.json", "uploads/a\x00b",
}

// Proprietà: una voce accettata, unita alla cartella di destinazione, resta dentro la
// cartella (niente zip slip) ed è una delle voci previste.
func FuzzEntryNameStaysInside(f *testing.F) {
	for _, s := range entrySeeds {
		f.Add(s, true)
		f.Add(s, false)
	}
	dest := filepath.Join(os.TempDir(), "restore-fuzz")
	f.Fuzz(func(t *testing.T, name string, dir bool) {
		flag := byte(tar.TypeReg)
		if dir {
			flag = tar.TypeDir
		}
		clean, err := entryName(&tar.Header{Name: name, Typeflag: flag})
		if err != nil {
			return
		}
		if clean != manifestEntry && clean != dbEntry && clean != uploadsEntry && !strings.HasPrefix(clean, uploadsEntry+"/") {
			t.Fatalf("voce inattesa accettata: %q → %q", name, clean)
		}
		for _, part := range strings.Split(clean, "/") {
			if part == ".." || part == "." || part == "" {
				t.Fatalf("segmento %q accettato in %q", part, name)
			}
		}
		target, err := safeJoin(dest, clean)
		if err != nil {
			t.Fatalf("voce accettata da entryName ma rifiutata da safeJoin: %q: %v", name, err)
		}
		if !strings.HasPrefix(target, filepath.Clean(dest)+string(os.PathSeparator)) {
			t.Fatalf("voce %q fuori dalla destinazione: %s", name, target)
		}
	})
}

// Proprietà: safeJoin, da sola (difesa in profondità), non esce mai dalla destinazione.
func FuzzSafeJoinStaysInside(f *testing.F) {
	for _, s := range entrySeeds {
		f.Add(s)
	}
	dest := filepath.Join(os.TempDir(), "restore-fuzz")
	base := filepath.Clean(dest) + string(os.PathSeparator)
	f.Fuzz(func(t *testing.T, name string) {
		target, err := safeJoin(dest, name)
		if err != nil {
			return
		}
		if !strings.HasPrefix(target, base) {
			t.Fatalf("safeJoin(%q) = %s, fuori da %s", name, target, base)
		}
		rel, err := filepath.Rel(filepath.Clean(dest), target)
		if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(os.PathSeparator)) {
			t.Fatalf("safeJoin(%q) = %s risale fuori dalla destinazione (rel %q)", name, target, rel)
		}
	})
}
