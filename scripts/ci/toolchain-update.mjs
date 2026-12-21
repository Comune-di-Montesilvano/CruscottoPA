// Aggiornamento delle versioni fissate che Dependabot non vede (regola del repo: ogni pin ha
// chi lo segnala). Usato da toolchain-version-check.yml; branch, commit e PR li fa il workflow.
// Ridotto da ComunicaPA (scripts/ci/toolchain-update.mjs) a CruscottoPA:
//
//  --tool pnpm: `packageManager` di web/editor/package.json (`pnpm@X.Y.Z+sha512.<hex>`, hash
//    verificato da web/editor/install-pnpm.sh). Solo versioni stabili pubblicate da almeno
//    `cooldown` giorni (`major-cooldown` per una major nuova); tarball verificato contro
//    dist.integrity del registry npm, mai un calo di fiducia (attestazione di provenienza persa
//    = errore). Stessa major = auto-merge, major nuova = revisione manuale. Due passi: il
//    controllo stampa versione e sha512, `--apply --target X --sha512 <hex>` riscrive il file.
//    Il lockfile (pnpm 12 vi registra packageManagerDependencies) lo rigenera il workflow.
//
//  --tool go: allineamento al Dockerfile (unica fonte, aggiornata da Dependabot docker) delle
//    versioni ripetute dove Dependabot non arriva: `image: golang:X.Y-alpine` di
//    docker-compose.dev.yml, `golang:X.Y-alpine` dei comandi di CLAUDE.md, `node:N-alpine` di
//    scripts/editor.sh. Errore se la direttiva `go` di go.mod o tools/go.mod supera il Go
//    dell'immagine (build impossibile senza scaricare un altro toolchain). La direttiva `go`
//    resta la versione minima del linguaggio: non la tocca (alzarla è una scelta, non un pin).
//
// Uso: node scripts/ci/toolchain-update.mjs --tool pnpm|go [--cooldown-days 30] [--major-cooldown-days 60] [--root .]
//      node scripts/ci/toolchain-update.mjs --tool pnpm --apply --target X.Y.Z --sha512 <hex> [--root .]
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

const STABLE = /^\d+\.\d+\.\d+$/;

export function cmpVersion(a, b) {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

/**
 * Versione da proporre: la più alta della stessa major (automerge), altrimenti la più alta in
 * assoluto (major nuova, revisione manuale). Solo stabili, più recenti del fissato, pubblicate
 * da almeno `cooldownDays` (`majorCooldownDays` per una major diversa). null = niente da fare.
 */
export function pickTarget({ pinned, versions, time, now, cooldownDays, majorCooldownDays = cooldownDays }) {
  const major = pinned.split('.')[0];
  const days = (v) => (v.split('.')[0] === major ? cooldownDays : majorCooldownDays);
  const ok = versions
    .filter((v) => STABLE.test(v) && cmpVersion(v, pinned) > 0)
    .filter((v) => time[v] && now - Date.parse(time[v]) >= days(v) * 86400_000)
    .sort(cmpVersion);
  const same = ok.filter((v) => v.split('.')[0] === major);
  if (same.length) return { target: same.at(-1), automerge: true };
  if (ok.length) return { target: ok.at(-1), automerge: false };
  return null;
}

/**
 * Dati del registry (rete, non fidati) prima di finire in file o in $GITHUB_OUTPUT: solo la
 * forma attesa, mai a capo (un "\n" in $GITHUB_OUTPUT aggiungerebbe output falsi, es. automerge).
 */
const SAFE = {
  version: STABLE,
  sha512hex: /^[0-9a-f]{128}$/,
  goMinor: /^\d+\.\d+$/,
  nodeMajor: /^\d{1,3}$/,
  published: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/,
};
export function safe(kind, value) {
  const v = String(value ?? '');
  if (!SAFE[kind].test(v)) throw new Error(`${kind} inatteso: ${JSON.stringify(v).slice(0, 80)}`);
  return v;
}

/** Tarball solo dal registry npm (dist.tarball è un dato del registry stesso). */
export function tarballUrl(pkg, version, url) {
  const expected = `https://registry.npmjs.org/${pkg}/-/${pkg}-${safe('version', version)}.tgz`;
  if (url !== expected) throw new Error(`dist.tarball inatteso: ${url} (atteso ${expected})`);
  return expected;
}

/** "sha512-<base64>" → hex (formato di packageManager `pnpm@X+sha512.<hex>`). */
export function integrityHex(integrity) {
  const m = /^sha512-([A-Za-z0-9+/=]+)$/.exec(integrity ?? '');
  if (!m) throw new Error(`integrity non sha512: ${integrity}`);
  return safe('sha512hex', Buffer.from(m[1], 'base64').toString('hex'));
}

/** Tarball scaricato coerente con dist.integrity del registry (lo stesso sha512 di install-pnpm.sh). */
export function verifyTarball(buf, integrity) {
  const got = `sha512-${createHash('sha512').update(buf).digest('base64')}`;
  if (got !== integrity) throw new Error(`integrity del tarball diversa dal registry: ${got} != ${integrity}`);
  return safe('sha512hex', createHash('sha512').update(buf).digest('hex'));
}

/** Mai un calo di fiducia: se il fissato aveva l'attestazione di provenienza npm, serve anche sul nuovo. */
export function checkTrust(meta, pinned, target) {
  const had = !!meta.versions?.[pinned]?.dist?.attestations;
  const has = !!meta.versions?.[target]?.dist?.attestations;
  if (had && !has) throw new Error(`${target} senza attestazione di provenienza, ${pinned} l'aveva`);
}

export const PNPM_MANIFEST = 'web/editor/package.json';
const PM_RE = /"packageManager":\s*"pnpm@[^"]+"/;

/** Versione pnpm fissata in web/editor/package.json (con hash obbligatorio). */
export function readPnpm(root) {
  const pm = JSON.parse(readFileSync(join(root, PNPM_MANIFEST), 'utf8')).packageManager ?? '';
  const m = /^pnpm@(\d+\.\d+\.\d+)\+sha512\.[0-9a-f]{128}$/.exec(pm);
  if (!m) throw new Error(`packageManager inatteso in ${PNPM_MANIFEST}: ${pm} (atteso pnpm@X.Y.Z+sha512.<hex>)`);
  return { pinned: m[1] };
}

/** Riscrive packageManager con versione e sha512 hex (già verificato contro dist.integrity). */
export function applyPnpm(root, target, sha512hex) {
  const p = join(root, PNPM_MANIFEST);
  const text = readFileSync(p, 'utf8');
  if (!PM_RE.test(text)) throw new Error(`${PNPM_MANIFEST}: packageManager non trovato`);
  writeFileSync(p, text.replace(PM_RE, `"packageManager": "pnpm@${safe('version', target)}+sha512.${safe('sha512hex', sha512hex)}"`));
  return [PNPM_MANIFEST];
}

// ── Go / Node: allineamento al Dockerfile ─────────────────────────────────────────────────
const GO_FROM = /^FROM golang:(\d+\.\d+)-alpine@sha256:[0-9a-f]{64}\b/m;
const NODE_FROM = /^FROM node:(\d+)-alpine@sha256:[0-9a-f]{64}\b/m;
const GO_DIRECTIVE = /^go (\d+\.\d+)(?:\.\d+)?\s*$/m;

/** Copie della versione da tenere uguali al Dockerfile: file, regex (gruppo 1 = versione), sostituzione. */
export const MIRRORS = [
  { file: 'docker-compose.dev.yml', kind: 'go', re: /(image: golang:)(\d+\.\d+)(-alpine)/g },
  { file: 'CLAUDE.md', kind: 'go', re: /(golang:)(\d+\.\d+)(-alpine)/g },
  { file: 'scripts/editor.sh', kind: 'node', re: /(node:)(\d+)(-alpine)/g },
];

export function readDockerfile(root) {
  const text = readFileSync(join(root, 'Dockerfile'), 'utf8');
  const go = GO_FROM.exec(text)?.[1], node = NODE_FROM.exec(text)?.[1];
  if (!go) throw new Error('Dockerfile: FROM golang:<X.Y>-alpine@sha256:… non trovato');
  if (!node) throw new Error('Dockerfile: FROM node:<N>-alpine@sha256:… non trovato');
  return { go: safe('goMinor', go), node: safe('nodeMajor', node) };
}

/** Direttiva `go` dei moduli: mai più alta del Go dell'immagine. */
export function checkGoDirectives(root, goMinor, modFiles = ['go.mod', 'tools/go.mod']) {
  const out = [];
  for (const f of modFiles) {
    const v = GO_DIRECTIVE.exec(readFileSync(join(root, f), 'utf8'))?.[1];
    if (!v) throw new Error(`${f}: direttiva go non trovata`);
    if (cmpVersion(v, goMinor) > 0) throw new Error(`${f}: go ${v} più alto del Go del Dockerfile (${goMinor})`);
    out.push({ file: f, go: v });
  }
  return out;
}

/** Riscrive le copie disallineate; ritorna [{ file, from: [...] }] dei file toccati. */
export function alignMirrors(root, versions, mirrors = MIRRORS) {
  const touched = [];
  for (const m of mirrors) {
    const p = join(root, m.file);
    const text = readFileSync(p, 'utf8');
    const want = versions[m.kind];
    const found = [...text.matchAll(m.re)].map((x) => x[2]);
    if (found.length === 0) throw new Error(`${m.file}: nessun riferimento ${m.kind} trovato`);
    const stale = [...new Set(found.filter((v) => v !== want))];
    if (!stale.length) continue;
    writeFileSync(p, text.replace(m.re, (_, a, _v, c) => `${a}${want}${c}`));
    touched.push({ file: m.file, from: stale });
  }
  return touched;
}

// Uscita su stdout, solo righe `chiave=valore` già validate (il workflow le filtra di nuovo e
// le accoda a $GITHUB_OUTPUT); i messaggi vanno su stderr. Lo script non scrive mai su file
// dati arrivati dalla rete: il controllo (--tool pnpm) stampa versione e hash, la scrittura
// (--tool pnpm --apply) li riceve come argomenti e li rivalida.
const emit = (k, v) => console.log(`${k}=${v}`);
const log = (m) => console.error(m);

async function main() {
  const { values: a } = parseArgs({ options: {
    tool: { type: 'string' }, 'cooldown-days': { type: 'string', default: '30' },
    'major-cooldown-days': { type: 'string', default: '60' }, root: { type: 'string', default: '.' },
    apply: { type: 'boolean', default: false }, target: { type: 'string' }, sha512: { type: 'string' },
  } });
  if (!['pnpm', 'go'].includes(a.tool)) throw new Error('--tool pnpm|go');
  const root = a.root;

  if (a.tool === 'go') {
    const v = readDockerfile(root);
    const mods = checkGoDirectives(root, v.go);
    log(`Dockerfile: golang ${v.go}, node ${v.node}; ${mods.map((m) => `${m.file} go ${m.go}`).join(', ')}`);
    const touched = alignMirrors(root, v);
    if (!touched.length) { log('go/node: copie allineate al Dockerfile'); return; }
    log(`da allineare: ${touched.map((t) => `${t.file} (${t.from.join(' ')})`).join(', ')}`);
    emit('pinned', touched.map((t) => `${t.file}:${t.from.join('/')}`).join(' '));
    emit('target', `go${v.go}-node${v.node}`);
    emit('automerge', 'true');
    emit('files', touched.map((t) => t.file).join(' '));
    return;
  }

  if (a.apply) {
    emit('files', applyPnpm(root, a.target, a.sha512).join(' '));
    return;
  }

  const pin = readPnpm(root);
  const meta = await (await fetch('https://registry.npmjs.org/pnpm')).json();
  const pick = pickTarget({
    pinned: pin.pinned, versions: Object.keys(meta.versions ?? {}), time: meta.time ?? {},
    now: Date.now(), cooldownDays: Number(a['cooldown-days']), majorCooldownDays: Number(a['major-cooldown-days']),
  });
  if (!pick) { log(`pnpm ${pin.pinned}: niente da aggiornare`); return; }
  const target = safe('version', pick.target);
  const published = safe('published', meta.time[target]);
  checkTrust(meta, pin.pinned, target);
  const dist = meta.versions[target].dist;
  const url = tarballUrl('pnpm', target, dist.tarball);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download ${url}: HTTP ${res.status}`);
  const sha512 = verifyTarball(Buffer.from(await res.arrayBuffer()), dist.integrity);
  log(`pnpm ${pin.pinned} → ${target} (automerge=${pick.automerge})`);
  emit('pinned', pin.pinned); emit('target', target); emit('published', published);
  emit('automerge', String(pick.automerge === true)); emit('sha512', sha512);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((e) => { console.error(`::error::${e.message}`); process.exit(1); });
}
