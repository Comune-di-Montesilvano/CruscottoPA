#!/usr/bin/env node
// Orchestratore dell'autofix di sicurezza (security-autofix.yml): rileva → sceglie → applica
// → verifica. Lavora sul working tree; branch, commit, PR e issue li fa il workflow.
// Preso da ComunicaPA, con i moduli Go al posto di pip:
//  - Go: Trivy fs (gomod, tutte le gravità, per modulo di goDirs) + govulncheck (simboli
//    raggiungibili, gravità sconosciuta = HIGH) → versione corretta più bassa dal proxy
//    (go-proxy.mjs, età da `Time` di .info) → `go get` + `go mod tidy` (apply-go.mjs);
//    libreria standard → non correggibile qui (serve un Go più recente);
//  - npm dell'editor (web/editor): pnpm audit → stessa logica di ComunicaPA (firma registry,
//    provenienza SLSA, bump o override);
//  - immagini base: Trivy della `latest` pubblicata → digest più recente dello stesso tag
//    (runtime per i pacchetti OS, stage golang per la libreria standard nel binario).
//
// Directory pnpm/Go, Dockerfile e file committabili da autofix.config.json (config.mjs).
//
//   node scripts/security/autofix.mjs [--pnpm <dir>=audit.json ...] [--trivy-fs fs.json]
//        [--govulncheck vuln.json] [--trivy-image <app>=<file> ...] [--state state.json]
//        [--force pkg@ver] [--only <pkg>] [--dry-run] [--no-verify] --out summary.json
//
// summary.json: { fixed[], pending[], unfixable[], verification: 'ok'|'failed'|'skipped', details?, goDirective? }
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { parsePnpmAudit, parseTrivy, parseGovulncheck, diffFindings, readIgnoreGhsas, ALL_SEVERITIES } from './findings.mjs';
import { chooseVersion, minAgeHoursFor } from './choose-version.mjs';
import { satisfies } from './semver-lite.mjs';
import { fetchCandidates } from './npm-registry.mjs';
import { fetchGoCandidates } from './go-proxy.mjs';
import { applyNpmFixes, planNpmFix, workspaceManifests } from './apply-npm.mjs';
import { applyGoFixes } from './apply-go.mjs';
import { checkImages, runtimeImage, builderImage } from './base-image.mjs';
import { loadConfig, findingKey } from './config.mjs';

/** Ore dopo cui una PR autofix ancora aperta si considera fallita (la merge queue impiega meno). */
export const FAILED_AFTER_HOURS = 6;

/**
 * @param {{ openPrs: { number:number, mode:'single'|'split', pkg?:string, createdAt:Date, failedChecks:boolean }[], now: Date }} p
 * @returns {{ mode: 'single'|'split'|'update'|'wait', failed: object[], replace?: object }}
 */
export function nextMode({ openPrs, now }) {
  // In merge queue (anche appena rimessa da queueActions) = non scade: i test della coda decidono.
  const isFailed = (pr) =>
    pr.failedChecks || (!pr.queued && now - pr.createdAt >= FAILED_AFTER_HOURS * 3600e3);
  const failed = openPrs.filter(isFailed);
  const running = openPrs.filter((pr) => !isFailed(pr));
  // PR unica in corso: si rifà il giro e la si sostituisce se l'insieme di correzioni è cambiato.
  if (running.length === 1 && running[0].mode === 'single' && !failed.some((pr) => pr.mode === 'single')) {
    return { mode: 'update', failed, replace: running[0] };
  }
  if (running.length) return { mode: 'wait', failed };
  if (failed.some((pr) => pr.mode === 'single')) return { mode: 'split', failed };
  return { mode: 'single', failed };
}

/** Uscite dalla merge queue per check falliti dopo cui una PR verde non si rimette in coda. */
export const MAX_QUEUE_FAILURES = 1;

/**
 * PR autofix aperte (nodi GraphQL: number, headRefName, mergeStateStatus, mergeQueueEntry,
 * commits.nodes[0].commit.statusCheckRollup.state, timelineItems.nodes[].reason) →
 * `queued` = gia' in coda, `requeue` = check verdi, mergeabili ma fuori coda (auto-merge attivo
 * che non le accoda, visto su #535), al massimo MAX_QUEUE_FAILURES uscite per check falliti
 * (una ripetizione per gli e2e instabili).
 * Opzioni: `prefixes` (branch considerati; null = tutti), `requireAutoMerge` (solo PR con
 * auto-merge attivo, `autoMergeRequest` non null: chi l'ha attivato vuole il merge a check verdi;
 * le PR lasciate a revisione manuale, es. major Dependabot, non lo hanno). Usato anche da
 * `requeue-green-prs.yml` per tutte le PR in auto-merge (PR #530 del bot lockfile mai accodata).
 */
export function queueActions(prs, { prefixes = ['security-autofix/'], requireAutoMerge = false } = {}) {
  const autofix = prs
    .filter((p) => !prefixes || prefixes.some((pre) => p.headRefName?.startsWith(pre)))
    .filter((p) => !requireAutoMerge || p.autoMergeRequest);
  const queued = autofix.filter((p) => p.mergeQueueEntry).map((p) => p.number);
  const requeue = autofix
    .filter((p) => !p.mergeQueueEntry && p.mergeStateStatus === 'CLEAN')
    .filter((p) => p.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state === 'SUCCESS')
    .filter((p) => (p.timelineItems?.nodes ?? []).filter((e) => e?.reason === 'failed_checks').length <= MAX_QUEUE_FAILURES)
    .map((p) => p.number);
  return { queued, requeue };
}

const RANK = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };

/** Un gruppo per ecosystem+pkg+versione installata, con range vulnerabili e advisory uniti. */
export function groupFindings(findings) {
  const groups = new Map();
  for (const f of findings) {
    const key = findingKey(f);
    const g = groups.get(key) ?? { key, ecosystem: f.ecosystem, dir: f.dir ?? '.', pkg: f.pkg, current: f.version, vulnerableRanges: [], fixedRanges: [], ghsa: [], targets: [], severity: f.severity };
    // Gravità del gruppo = la più alta: decide l'età minima della versione corretta.
    if ((RANK[f.severity] ?? 0) > (RANK[g.severity] ?? 0)) g.severity = f.severity;
    if (f.vulnerableRange && !g.vulnerableRanges.includes(f.vulnerableRange)) g.vulnerableRanges.push(f.vulnerableRange);
    if (f.fixedRange && !g.fixedRanges.includes(f.fixedRange)) g.fixedRanges.push(f.fixedRange);
    const id = [f.id, ...f.aliases].find((x) => x.startsWith('GHSA-')) ?? f.id;
    if (!g.ghsa.includes(id)) g.ghsa.push(id);
    if (!g.targets.includes(f.target)) g.targets.push(f.target);
    groups.set(key, g);
  }
  return [...groups.values()];
}

/** Versioni (o digest) esclusi per un pacchetto/immagine da voci `nome@versione`. */
export function skipFor(excluded, name) {
  return excluded.filter((e) => e.lastIndexOf('@') > 0 && e.slice(0, e.lastIndexOf('@')) === name)
    .map((e) => e.slice(e.lastIndexOf('@') + 1));
}

/**
 * PR per pacchetto: in modalità split, oppure quando la verifica locale della PR unica fallisce
 * (si rifà ogni correzione da sola per trovare quella responsabile, senza trattenere le altre).
 */
export function shouldSplit({ mode, fixed, verification }) {
  if (fixed === 0 || mode === 'wait') return false;
  return mode === 'split' || verification === 'failed';
}

/** Marker `<!-- autofix-fix pkg@versione -->` dal body di una PR autofix. */
export function prFixMarkers(body) {
  return [...String(body ?? '').matchAll(/<!-- autofix-fix (\S+) -->/g)].map((m) => m[1]);
}

/** La PR aperta (marker pkg@versione) contiene già esattamente queste correzioni? */
export function sameFixes(prPkgs, fixed) {
  const a = [...new Set(prPkgs)].sort(), b = [...new Set(fixed.map((f) => `${f.pkg}@${f.version}`))].sort();
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** Righe `pkg versione ok|failed` del giro per pacchetto → voci da escludere (solo le fallite). */
export function splitExclusions(lines) {
  return lines.split('\n').map((l) => l.trim().split(/\s+/)).filter((p) => p.length === 3 && p[2] === 'failed')
    .map(([pkg, ver]) => `${pkg}@${ver}`);
}

/** I finding dei gruppi corretti devono sparire e nessun finding nuovo deve comparire. */
export function verifyFixed({ before, after, fixedKeys }) {
  const fixedIds = new Map();
  const where = (f) => `${f.ecosystem}:${f.dir ?? '.'}:${f.pkg}`;
  for (const f of before) {
    if (!fixedKeys.includes(findingKey(f))) continue;
    const k = where(f);
    const s = fixedIds.get(k) ?? new Set();
    [f.id, ...f.aliases].forEach((i) => s.add(i));
    fixedIds.set(k, s);
  }
  const remaining = after.filter((f) => [f.id, ...f.aliases].some((i) => fixedIds.get(where(f))?.has(i)));
  const introduced = diffFindings(after, before);
  return { ok: remaining.length === 0 && introduced.length === 0, remaining, introduced };
}

export function prBody({ fixed, pending, unfixable, goDirective = {} }) {
  const lines = [
    'Correzioni di sicurezza applicate da `security-autofix.yml` (modello ComunicaPA, `docs/superpowers/specs/2026-11-02-security-autofix-design.md` di quel repo; parte Go: `scripts/security/autofix.mjs`).',
    'Versione corretta più bassa, pubblicata da almeno 48 ore (HIGH/CRITICAL) o 30 giorni (LOW/MEDIUM). Verifiche: npm firma del registry + provenienza SLSA; Go checksum database (sum.golang.org: integrità, **non** provenienza); immagini attestazione SLSA. Merge automatico dopo i test della merge queue.',
    '',
    '| ecosistema | pacchetto | da | a | tipo | advisory | età | provenienza |',
    '|---|---|---|---|---|---|---|---|',
    ...fixed.map((f) => `| ${f.ecosystem} | ${f.pkg} | ${f.from} | ${f.version} | ${f.kind} | ${f.ghsa.join(' ')} | ${f.ageHours ?? '?'}h | ${f.provenance ?? ''} |`),
  ];
  for (const [dir, d] of Object.entries(goDirective)) {
    lines.push('', `Direttiva \`go\` di ${dir === '.' ? 'go.mod' : `${dir}/go.mod`} alzata da ${d.from} a ${d.to} (richiesta dalla versione corretta).`);
  }
  if (pending.length) lines.push('', `In attesa dell'età minima: ${pending.map((p) => `${p.pkg}@${p.version}`).join(', ')}.`);
  if (unfixable.length) lines.push('', `Non correggibili: ${unfixable.map((u) => `${u.pkg} (${u.reason})`).join(', ')}.`);
  return lines.join('\n');
}

// ── I/O ───────────────────────────────────────────────────────────────────────────────────
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const ageHours = (d) => (d ? Math.floor((Date.now() - new Date(d).getTime()) / 3600e3) : null);

/** `--pnpm dir=file` → [[dir, file]]; solo directory della config (`--pnpm file` = prima directory). */
export function pnpmInputs(specs, config) {
  return specs.map((s) => {
    const i = s.indexOf('=');
    const [dir, file] = i > 0 ? [s.slice(0, i), s.slice(i + 1)] : [config.pnpmDirs[0], s];
    if (!config.pnpmDirs.includes(dir)) throw new Error(`--pnpm: ${dir} non è in pnpmDirs di autofix.config.json`);
    return [dir, file];
  });
}

/** Finding npm di una directory pnpm, con la directory e le eccezioni del suo pnpm-workspace.yaml. */
function npmFindings(dir, auditJson) {
  const ws = join(dir, 'pnpm-workspace.yaml');
  const ignoreGhsas = existsSync(ws) ? readIgnoreGhsas(readFileSync(ws, 'utf8')) : [];
  return parsePnpmAudit(auditJson, { ignoreGhsas, severities: ALL_SEVERITIES })
    .map((f) => ({ ...f, dir, target: `${dir}/${f.target}` }));
}

/** Finding Go: Trivy fs (moduli di goDirs, tutte le gravità) + govulncheck (simboli raggiungibili). */
export function goFindings({ trivyFs, govulncheck }, config) {
  const t = trivyFs ? parseTrivy(trivyFs, { severities: ALL_SEVERITIES }).filter((f) => f.ecosystem === 'go' && config.goDirs.includes(f.dir)) : [];
  const g = govulncheck ? parseGovulncheck(govulncheck) : [];
  return [...t, ...g];
}

/** Finding Go di immagine da correggere col digest: pacchetti OS (runtime) e libreria standard (stage golang). */
export function imageRefs(apps, config, read = (p) => readFileSync(p, 'utf8')) {
  const refs = new Map();
  const add = (ref, f) => { if (ref && f.length) refs.set(ref, [...(refs.get(ref) ?? []), ...f]); };
  for (const [app, f] of apps) {
    const dockerfile = config.dockerfiles[app];
    if (!dockerfile) throw new Error(`--trivy-image: ${app} non è in dockerfiles di autofix.config.json`);
    const text = read(dockerfile);
    add(runtimeImage(text), f.filter((x) => x.ecosystem === 'os'));
    add(builderImage(text), f.filter((x) => x.ecosystem === 'image-lang' && x.pkg === 'stdlib'));
  }
  return refs;
}

const isStdlib = (pkg) => pkg === 'stdlib' || pkg === 'toolchain';

function scanNow(config) {
  const out = [];
  for (const dir of config.pnpmDirs) {
    const audit = spawnSync('pnpm', ['audit', '--json'], { cwd: dir, encoding: 'utf8', maxBuffer: 64 << 20 });
    out.push(...npmFindings(dir, JSON.parse(audit.stdout)));
  }
  const trivy = spawnSync('trivy', ['fs', '--quiet', '--skip-db-update', '--scanners', 'vuln', '--severity', 'CRITICAL,HIGH,MEDIUM,LOW',
    '--ignore-unfixed', '--ignorefile', '.trivyignore', '--skip-dirs', '.cache', '--format', 'json', '.'],
  { encoding: 'utf8', maxBuffer: 64 << 20 });
  if (trivy.status !== 0) throw new Error(`trivy: ${trivy.stderr.slice(-300)}`);
  const vuln = spawnSync('go', ['tool', 'govulncheck', '-C', '..', '-format', 'json', './...'], { cwd: 'tools', encoding: 'utf8', maxBuffer: 64 << 20 });
  if (vuln.status !== 0) throw new Error(`govulncheck: ${vuln.stderr.slice(-300)}`);
  out.push(...goFindings({ trivyFs: JSON.parse(trivy.stdout), govulncheck: vuln.stdout }, config));
  return out;
}

async function main() {
  const { values: a } = parseArgs({ options: {
    pnpm: { type: 'string', multiple: true, default: [] }, 'trivy-fs': { type: 'string' }, govulncheck: { type: 'string' },
    'trivy-image': { type: 'string', multiple: true, default: [] },
    state: { type: 'string' }, force: { type: 'string' }, only: { type: 'string' },
    'dry-run': { type: 'boolean', default: false }, 'no-verify': { type: 'boolean', default: false },
    out: { type: 'string' },
  } });
  const config = loadConfig();
  const excluded = a.state ? readJson(a.state).excluded ?? [] : [];
  // --force pkg@versione (npm/Go, la @ iniziale degli scope npm non conta) oppure image:tag.
  const at = a.force ? a.force.lastIndexOf('@') : -1;
  const [forcePkg, forceVer] = !a.force ? [] : at > 0 ? [a.force.slice(0, at), a.force.slice(at + 1)] : [a.force, undefined];
  const dry = a['dry-run'];

  // npm dal pnpm audit (range e advisory), Go da Trivy fs + govulncheck, immagini dagli scan di latest.
  const before = [
    ...pnpmInputs(a.pnpm, config).flatMap(([dir, file]) => npmFindings(dir, readJson(file))),
    ...goFindings({ trivyFs: a['trivy-fs'] ? readJson(a['trivy-fs']) : null,
      govulncheck: a.govulncheck ? readFileSync(a.govulncheck, 'utf8') : null }, config),
  ];
  const imageApps = new Map();
  for (const spec of a['trivy-image']) {
    const [app, file] = spec.split('=');
    const f = parseTrivy(readJson(file)).filter((x) => x.ecosystem === 'os' || (x.ecosystem === 'image-lang' && x.pkg === 'stdlib'));
    if (f.length) imageApps.set(app, f);
  }

  let groups = groupFindings(before);
  if (a.only) groups = groups.filter((g) => g.pkg === a.only);
  const fixed = [], pending = [], unfixable = [];
  const now = new Date();

  // npm (editor)
  const npmFixes = new Map(); // dir → correzioni
  for (const g of groups.filter((x) => x.ecosystem === 'npm')) {
    let r;
    try {
      const { candidates, previous } = await fetchCandidates(g.pkg, g.current);
      r = chooseVersion({ current: g.current, vulnerableRanges: g.vulnerableRanges, fixedRanges: g.fixedRanges,
        skipVersions: skipFor(excluded, g.pkg), candidates, previous, now, minAgeHours: minAgeHoursFor(g.severity),
        forceVersion: forcePkg === g.pkg ? forceVer : undefined });
      if (r.action === 'fix') {
        const c = candidates.find((x) => x.version === r.version);
        r.ageHours = ageHours(c.publishedAt);
        r.provenance = c.provenanceRepo ? `SLSA ${c.provenanceRepo}` : 'firma registry';
      }
    } catch (e) { r = { action: 'unfixable', reason: `registry: ${e.message}` }; }
    const item = { ecosystem: 'npm', dir: g.dir, pkg: g.pkg, from: g.current, ghsa: g.ghsa, key: g.key, ...r };
    if (r.action === 'fix') {
      npmFixes.set(g.dir, [...(npmFixes.get(g.dir) ?? []), { pkg: g.pkg, version: g.current, to: r.version, ghsa: g.ghsa, minAgeHours: minAgeHoursFor(g.severity) }]);
      fixed.push(item);
    }
    else (r.action === 'pending' ? pending : unfixable).push(item);
  }
  for (const [dir, fixes] of npmFixes) {
    const manifests = workspaceManifests(dir);
    for (const f of fixed.filter((x) => x.ecosystem === 'npm' && x.dir === dir)) {
      f.kind = planNpmFix({ pkg: f.pkg, version: f.from }, f.version, manifests).kind;
    }
    if (!dry) applyNpmFixes(fixes, dir);
  }

  // Go (moduli di goDirs)
  const goFixes = [];
  for (const g of groups.filter((x) => x.ecosystem === 'go')) {
    const base = { ecosystem: 'go', dir: g.dir, pkg: g.pkg, from: g.current, ghsa: g.ghsa, key: g.key };
    if (isStdlib(g.pkg)) {
      unfixable.push({ ...base, action: 'unfixable', reason: 'libreria standard: serve un Go più recente (FROM golang del Dockerfile)' });
      continue;
    }
    let r;
    try {
      const { candidates, previous } = await fetchGoCandidates(g.pkg, g.current,
        { keep: (v) => !g.vulnerableRanges.some((r) => satisfies(v, r)) });
      r = chooseVersion({ current: g.current, vulnerableRanges: g.vulnerableRanges, fixedRanges: g.fixedRanges,
        skipVersions: skipFor(excluded, g.pkg), candidates, previous, now, minAgeHours: minAgeHoursFor(g.severity),
        forceVersion: forcePkg === g.pkg ? forceVer : undefined });
      if (r.action === 'fix') {
        r.ageHours = ageHours(candidates.find((x) => x.version === r.version).publishedAt);
        r.provenance = 'sum.golang.org (integrità)';
        r.kind = 'go get';
      }
    } catch (e) { r = { action: 'unfixable', reason: `proxy: ${e.message}` }; }
    const item = { ...base, ...r };
    if (r.action === 'fix') { goFixes.push({ dir: g.dir, pkg: g.pkg, to: r.version }); fixed.push(item); }
    else (r.action === 'pending' ? pending : unfixable).push(item);
  }
  let goDirective = {};
  if (goFixes.length && !dry) {
    const res = applyGoFixes(goFixes);
    goDirective = res.directive;
    for (const f of res.failed) {
      const i = fixed.findIndex((x) => x.ecosystem === 'go' && x.dir === f.dir && x.pkg === f.pkg);
      if (i >= 0) unfixable.push({ ...fixed.splice(i, 1)[0], action: 'unfixable', reason: f.reason });
    }
  }

  // immagini base: un image:tag per app con CVE ancora presenti nella latest pubblicata
  if (!a.only || a.only.includes(':')) {
    const refs = imageRefs(imageApps, config);
    if (a.only) for (const k of [...refs.keys()]) if (k !== a.only) refs.delete(k);
    for (const r of checkImages([...refs.keys()], { config, force: Boolean(a.force && refs.has(a.force)), dryRun: dry,
      skip: Object.fromEntries([...refs.keys()].map((ref) => [ref, skipFor(excluded, ref)])) })) {
      const ref = `${r.image}:${r.tag}`;
      const ghsa = [...new Set(refs.get(ref).map((f) => f.id))];
      const item = { ecosystem: 'image', pkg: ref, from: r.from, version: r.digest, ghsa, key: `image:${ref}`, ...r, kind: 'digest' };
      (r.action === 'fix' ? fixed : r.action === 'pending' ? pending : unfixable).push(item);
    }
  }

  // verifica locale (npm + Go): le immagini le verifica trivy-image in merge queue
  let verification = 'skipped', details;
  const localFixed = fixed.filter((f) => f.ecosystem !== 'image').map((f) => f.key);
  if (!dry && !a['no-verify'] && localFixed.length) {
    try {
      const after = scanNow(config);
      const v = verifyFixed({ before, after, fixedKeys: localFixed });
      verification = v.ok ? 'ok' : 'failed';
      details = { remaining: v.remaining, introduced: v.introduced };
    } catch (e) { verification = 'failed'; details = { error: e.message }; }
  }

  const summary = { fixed, pending, unfixable, verification, details, goDirective, prBody: prBody({ fixed, pending, unfixable, goDirective }) };
  if (a.out) writeFileSync(a.out, JSON.stringify(summary, null, 1));
  console.log(`autofix: ${fixed.length} corrette, ${pending.length} in attesa, ${unfixable.length} non correggibili, verifica ${verification}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
