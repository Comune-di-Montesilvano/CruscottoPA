// Dati dal Go module proxy (proxy.golang.org) per chooseVersion: versioni pubblicate di un
// modulo e data di pubblicazione (`Time` di /@v/<versione>.info).
//
// Limite rispetto a npm, scritto di proposito: per i moduli Go non esiste una firma o
// un'attestazione di provenienza del registry. Il checksum database (sum.golang.org, verificato
// da `go get`/`go mod download` con GOSUMDB attivo, mai GONOSUMDB/GOFLAGS=-insecure) garantisce
// l'INTEGRITA' (lo stesso contenuto che hanno visto tutti gli altri, log append-only), NON la
// PROVENIENZA: un tag pubblicato da chi ha preso il controllo del repository del modulo entra
// nel sumdb come qualsiasi altra versione. Le difese restano l'età minima (48 ore HIGH/CRITICAL,
// 30 giorni LOW/MEDIUM: una versione malevola ritirata nel frattempo non arriva a una PR), la
// versione corretta più bassa e i test della merge queue.
import { compare, isPrerelease } from './semver-lite.mjs';

export const PROXY = 'https://proxy.golang.org';

// Percorso di modulo: segmenti di lettere, cifre e `-._~`, senza `..` né segmenti vuoti. Arriva
// dall'output di govulncheck/Trivy: validato prima di comporre l'URL del proxy.
const MODULE = /^[A-Za-z0-9][A-Za-z0-9._~-]*(\/[A-Za-z0-9._~-]+)*$/;
const VERSION = /^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+incompatible)?$/;

/** Escape del proxy: maiuscole → `!` + minuscola (github.com/Azure → github.com/!azure). */
export function escapeModulePath(path) {
  const p = String(path);
  if (!MODULE.test(p) || p.split('/').some((s) => s === '.' || s === '..')) throw new Error(`percorso di modulo non valido: ${path}`);
  return p.replace(/[A-Z]/g, (c) => `!${c.toLowerCase()}`);
}

export function validVersion(v) {
  if (!VERSION.test(String(v))) throw new Error(`versione di modulo non valida: ${v}`);
  return String(v);
}

async function get(url, fetchImpl) {
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res;
}

/**
 * Candidate = versioni rilasciate (no pseudo-versioni né prerelease) > current, con data di
 * pubblicazione; al più le prime 20 in ordine crescente (chooseVersion sceglie la più bassa).
 * `registrySigned: true` = integrità verificata da sum.golang.org al momento di `go get` (vedi
 * sopra: non è provenienza); `provenanceRepo` sempre null, `previous` vuoto.
 */
// `keep`: filtro sulle versioni prima del limite (l'autofix scarta quelle ancora vulnerabili:
// senza, un modulo con molte release tra la installata e la corretta resterebbe senza candidate).
export async function fetchGoCandidates(module, current, { fetchImpl = fetch, limit = 20, keep = () => true } = {}) {
  const base = `${PROXY}/${escapeModulePath(module)}/@v`;
  const list = (await (await get(`${base}/list`, fetchImpl)).text())
    .split('\n').map((s) => s.trim()).filter((v) => VERSION.test(v) && !isPrerelease(v));
  const newer = [...new Set(list)].filter((v) => compare(v, current) > 0 && keep(v)).sort(compare).slice(0, limit);
  const candidates = await Promise.all(newer.map(async (v) => {
    let publishedAt = null;
    try {
      const info = await (await get(`${base}/${validVersion(v)}.info`, fetchImpl)).json();
      publishedAt = info?.Version === v && info.Time ? new Date(info.Time) : null;
      if (publishedAt && Number.isNaN(publishedAt.getTime())) publishedAt = null;
    } catch { publishedAt = null; }
    return { version: v, publishedAt, registrySigned: true, provenanceRepo: null };
  }));
  return { candidates, previous: [] };
}
