// Normalizzazione dei risultati di `pnpm audit --json` (editor), Trivy (JSON) e govulncheck
// (`-format json`) in un formato unico, e diff testa ↔ base per i gate differenziali
// (security.yml) e l'autofix. Di default solo HIGH/CRITICAL (i gate); l'autofix chiede tutte
// le gravita' (`severities`). Nessuna dipendenza: gira con il solo Node. Preso da ComunicaPA,
// con Go (Trivy `gomod`, govulncheck) al posto di pip.

/**
 * @typedef {{ tool: 'pnpm'|'trivy'|'govulncheck', ecosystem: 'npm'|'go'|'os'|'image-lang', pkg: string,
 *   version: string, id: string, aliases: string[], severity: 'LOW'|'MEDIUM'|'HIGH'|'CRITICAL',
 *   vulnerableRange: string|null, fixedRange: string|null, fixedVersions: string[],
 *   target: string, dir?: string }} Finding
 * `dir`: directory del lockfile nel repo ('.', 'tools', 'web/editor'), solo per i lockfile.
 */

export const SEVERE = new Set(['HIGH', 'CRITICAL']);
export const ALL_SEVERITIES = new Set(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
// pnpm audit usa "moderate" per MEDIUM.
const normSeverity = (s) => { const u = String(s ?? '').toUpperCase(); return u === 'MODERATE' ? 'MEDIUM' : u; };

/** Struttura minima attesa, altrimenti errore (mai "nessun finding" su un output rotto). */
export class InvalidReportError extends Error {}

/** @returns {Finding[]} */
export function parsePnpmAudit(json, { ignoreGhsas = [], severities = SEVERE } = {}) {
  if (!json || typeof json !== 'object' || typeof json.advisories !== 'object' || json.advisories === null) {
    throw new InvalidReportError('pnpm audit: manca "advisories"');
  }
  const ignored = new Set(ignoreGhsas);
  const out = [];
  for (const adv of Object.values(json.advisories)) {
    const severity = normSeverity(adv.severity);
    if (!severities.has(severity)) continue;
    const id = adv.github_advisory_id ?? String(adv.id);
    if (ignored.has(id)) continue;
    const aliases = Array.isArray(adv.cves) ? adv.cves.filter((c) => c !== id) : [];
    const versions = new Set((adv.findings ?? []).map((f) => f.version));
    for (const version of versions) {
      out.push({
        tool: 'pnpm', ecosystem: 'npm', pkg: adv.module_name, version, id, aliases, severity,
        vulnerableRange: adv.vulnerable_versions ?? null,
        fixedRange: adv.patched_versions ?? null,
        fixedVersions: [],
        target: 'pnpm-lock.yaml',
      });
    }
  }
  return out;
}

// Tipi Trivy dei lockfile del repo; il resto di lang-pkgs (es. gobinary, il binario Go
// dentro l'immagine) è roba dentro l'immagine.
const NPM_LOCK_TYPES = new Set(['pnpm', 'npm', 'yarn']);
const GO_LOCK_TYPES = new Set(['gomod']);

function ecosystemOf(result) {
  if (result.Class === 'os-pkgs') return 'os';
  if (NPM_LOCK_TYPES.has(result.Type)) return 'npm';
  if (GO_LOCK_TYPES.has(result.Type)) return 'go';
  return 'image-lang';
}

/** Directory del lockfile ('go.mod' → '.', 'tools/go.mod' → 'tools'). */
export function lockDir(target) {
  const i = String(target).lastIndexOf('/');
  return i > 0 ? target.slice(0, i) : '.';
}

/** @returns {Finding[]} */
export function parseTrivy(json, { severities = SEVERE } = {}) {
  if (!json || typeof json !== 'object' || !('SchemaVersion' in json)) {
    throw new InvalidReportError('trivy: manca "SchemaVersion"');
  }
  const out = [];
  for (const r of json.Results ?? []) {
    const ecosystem = ecosystemOf(r);
    for (const v of r.Vulnerabilities ?? []) {
      if (!severities.has(normSeverity(v.Severity)) || !v.FixedVersion) continue;
      const fixedVersions = String(v.FixedVersion).split(',').map((s) => s.trim()).filter(Boolean);
      // Trivy non dà il range vulnerabile: approssimato con "< della più bassa versione corretta".
      const lowest = [...fixedVersions].sort(naturalCompare)[0];
      out.push({
        tool: 'trivy', ecosystem, pkg: v.PkgName, version: v.InstalledVersion, id: v.VulnerabilityID,
        aliases: (v.VendorIDs ?? []).filter((a) => a !== v.VulnerabilityID), severity: normSeverity(v.Severity),
        vulnerableRange: lowest ? vulnerableFromFixed(fixedVersions) : null, fixedRange: null, fixedVersions, target: r.Target,
        ...(ecosystem === 'npm' || ecosystem === 'go' ? { dir: lockDir(r.Target) } : {}),
      });
    }
  }
  return out;
}

// Trivy dà solo le versioni corrette, una per linea di release (es. "4.2.17, 5.0.10, 5.1.4").
// Vulnerabile: sotto la prima; su ogni linea corretta, sotto la sua correzione; tra una linea e
// la successiva (linee senza correzione nota) vulnerabile in via conservativa.
export function vulnerableFromFixed(fixedVersions) {
  const sorted = fixedVersions.map((v) => String(v).replace(/^v/, '')).sort(naturalCompare);
  const parts = [`<${sorted[0]}`];
  for (let i = 1; i < sorted.length; i++) {
    const [pM, pm] = sorted[i - 1].split('.').map((n) => Number.parseInt(n, 10) || 0);
    const [M, m] = sorted[i].split('.').map((n) => Number.parseInt(n, 10) || 0);
    const nextLine = `${pM}.${pm + 1}.0`;
    const lineStart = `${M}.${m}.0`;
    parts.push(naturalCompare(nextLine, lineStart) < 0
      ? `>=${nextLine} <${sorted[i]}`
      : `>=${lineStart} <${sorted[i]}`);
  }
  // Linee adiacenti producono intervalli contigui: si uniscono per leggibilità solo se identici.
  return [...new Set(parts)].join(' || ');
}

// Confronto "numerico a pezzi" sufficiente a scegliere la più bassa tra versioni Trivy.
function naturalCompare(a, b) {
  const pa = a.split(/[.\-+]/), pb = b.split(/[.\-+]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? '', y = pb[i] ?? '';
    const nx = Number(x), ny = Number(y);
    const c = Number.isFinite(nx) && Number.isFinite(ny) && x !== '' && y !== '' ? nx - ny : x.localeCompare(y);
    if (c) return c < 0 ? -1 : 1;
  }
  return 0;
}

/**
 * Oggetti JSON concatenati (formato di `govulncheck -format json`: uno stream, non un documento
 * unico). Errore su testo che non è una sequenza di oggetti JSON.
 */
export function parseJsonStream(text) {
  const out = [];
  let depth = 0, start = -1, inStr = false, esc = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { if (depth === 0) throw new InvalidReportError(`govulncheck: testo inatteso alla posizione ${i}`); inStr = true; }
    else if (c === '{') { if (depth++ === 0) start = i; }
    else if (c === '}') { if (--depth === 0) out.push(JSON.parse(text.slice(start, i + 1))); if (depth < 0) throw new InvalidReportError('govulncheck: } senza {'); }
    else if (depth === 0 && !/\s/.test(c)) throw new InvalidReportError(`govulncheck: testo inatteso alla posizione ${i}`);
  }
  if (depth !== 0 || inStr) throw new InvalidReportError('govulncheck: JSON troncato');
  return out;
}

/**
 * Finding raggiungibili di govulncheck (`-format json`): solo quelli a livello di simbolo
 * (trace[0].function), gli stessi che il modo testo segnala come errore (exit 3). Il database
 * Go non ha gravità: un simbolo vulnerabile raggiungibile conta come HIGH (blocca il gate come
 * oggi; per l'autofix vale l'attesa di 48 ore). Modulo `stdlib` = libreria standard (si
 * corregge con il Go, non con go.mod). Errore se manca il messaggio `config` iniziale (mai
 * "nessun finding" su un output rotto).
 * @returns {Finding[]}
 */
export function parseGovulncheck(text, { severities = SEVERE } = {}) {
  const msgs = parseJsonStream(String(text ?? ''));
  if (!msgs.some((m) => m.config)) throw new InvalidReportError('govulncheck: manca "config"');
  if (!severities.has('HIGH')) return [];
  const aliases = new Map(msgs.filter((m) => m.osv?.id).map((m) => [m.osv.id, (m.osv.aliases ?? []).filter((a) => a !== m.osv.id)]));
  const seen = new Set(), out = [];
  for (const { finding: f } of msgs.filter((m) => m.finding)) {
    const top = f.trace?.[0];
    if (!top?.function || !top.module || !f.osv) continue;
    const key = `${top.module}@${top.version}:${f.osv}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const fixed = f.fixed_version ? [String(f.fixed_version)] : [];
    out.push({
      tool: 'govulncheck', ecosystem: 'go', pkg: top.module, version: top.version ?? '', id: f.osv,
      aliases: aliases.get(f.osv) ?? [], severity: 'HIGH',
      vulnerableRange: fixed.length && top.module !== 'stdlib' ? `<${fixed[0].replace(/^v/, '')}` : null,
      fixedRange: null, fixedVersions: fixed.filter(Boolean), target: 'go.mod', dir: '.',
    });
  }
  return out;
}

export function findingKey(f) {
  return `${f.ecosystem}:${f.pkg}:${f.id}`;
}

const ids = (f) => new Set([f.id, ...f.aliases]);

/** Finding di `head` senza corrispondente in `base` (stesso ecosystem+pkg, id/alias in comune). */
export function diffFindings(head, base) {
  return head.filter((h) => {
    const hi = ids(h);
    return !base.some((b) => b.ecosystem === h.ecosystem && (b.dir ?? '.') === (h.dir ?? '.') && b.pkg === h.pkg
      && [...ids(b)].some((i) => hi.has(i)));
  });
}

/** Lista sotto `auditConfig.ignoreGhsas` di pnpm-workspace.yaml (parsing a righe). */
export function readIgnoreGhsas(yamlText) {
  const lines = yamlText.split(/\r?\n/);
  const out = [];
  let inAudit = false, inList = false, listIndent = -1;
  for (const line of lines) {
    if (/^\S/.test(line) && !line.startsWith('#')) { inAudit = /^auditConfig:\s*$/.test(line); inList = false; continue; }
    if (!inAudit) continue;
    const key = line.match(/^(\s+)ignoreGhsas:\s*$/);
    if (key) { inList = true; listIndent = key[1].length; continue; }
    if (!inList || /^\s*(#.*)?$/.test(line)) continue;
    const item = line.match(/^(\s+)-\s*['"]?([^'"\s#]+)/);
    if (item && item[1].length >= listIndent) out.push(item[2]);
    else if (/^\s+\S/.test(line)) inList = false;
  }
  return out;
}
