// Test di findings.mjs e diff-gate.mjs su copie fisse (fixtures/): l'autofix modifica i file reali.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { parsePnpmAudit, parseTrivy, parseGovulncheck, parseJsonStream, diffFindings, readIgnoreGhsas, lockDir, ALL_SEVERITIES } from '../findings.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, 'fixtures');
const text = (f) => readFileSync(join(fixtures, f), 'utf8');
const load = (f) => JSON.parse(text(f));
const cli = join(here, '..', 'diff-gate.mjs');

const pnpmMain = () => parsePnpmAudit(load('pnpm-audit-main.json'), { ignoreGhsas: ['GHSA-86w9-cpqp-85rv'] });

// ── pnpm audit (editor) ───────────────────────────────────────────────────────────────────
test('pnpm: solo HIGH/CRITICAL, ignoreGhsas esclude l\'advisory', () => {
  const f = pnpmMain();
  assert.ok(f.some((x) => x.pkg === 'node-forge' && x.id === 'GHSA-7wch-p9px-956x' && x.version === '1.4.0'));
  assert.ok(!f.some((x) => x.id === 'GHSA-86w9-cpqp-85rv'));
  assert.ok(f.every((x) => ['HIGH', 'CRITICAL'].includes(x.severity) && x.ecosystem === 'npm'));
  assert.equal(f.length, 6);
});

test('pnpm: advisory su piu versioni installate → un finding per versione', () => {
  const json = { advisories: { 1: { module_name: 'x', github_advisory_id: 'GHSA-xxxx-yyyy-zzzz', severity: 'high',
    vulnerable_versions: '<2.0.0', patched_versions: '>=2.0.0',
    findings: [{ version: '1.0.0', paths: ['a>x'] }, { version: '1.5.0', paths: ['b>x'] }] } } };
  assert.deepEqual(parsePnpmAudit(json).map((x) => x.version).sort(), ['1.0.0', '1.5.0']);
});

test('pnpm: tutte le gravità a richiesta, "moderate" → MEDIUM', () => {
  const all = parsePnpmAudit(load('pnpm-audit-main.json'), { severities: ALL_SEVERITIES });
  assert.ok(all.some((x) => x.severity === 'MEDIUM'));
  assert.ok(!all.some((x) => x.severity === 'MODERATE'));
});

test('readIgnoreGhsas: blocco auditConfig, oppure nessun blocco → []', () => {
  assert.deepEqual(readIgnoreGhsas(text('pnpm-workspace.yaml')), ['GHSA-86w9-cpqp-85rv']);
  assert.deepEqual(readIgnoreGhsas('allowBuilds:\n  esbuild: true\n'), []);
});

// ── Trivy ─────────────────────────────────────────────────────────────────────────────────
test('trivy fs: gomod → go con la directory del modulo, pnpm → npm in web/editor', () => {
  const f = parseTrivy(load('trivy-fs-main.json'));
  assert.deepEqual(f.map((x) => `${x.ecosystem}:${x.dir}:${x.pkg}`).sort(),
    ['go:.:golang.org/x/text', 'go:tools:golang.org/x/tools', 'npm:web/editor:prosemirror-example']);
  const t = f.find((x) => x.pkg === 'golang.org/x/text');
  assert.equal(t.version, 'v0.3.7');
  assert.deepEqual(t.aliases, ['GHSA-69ch-w2m2-3vjp', 'GO-2022-1059']);
  assert.equal(t.vulnerableRange, '<0.3.8');
});

test('trivy fs: MEDIUM solo a richiesta', () => {
  const all = parseTrivy(load('trivy-fs-main.json'), { severities: ALL_SEVERITIES });
  assert.ok(all.some((x) => x.id === 'CVE-2026-56852' && x.severity === 'MEDIUM'));
  assert.equal(all.length, 4);
});

test('trivy image: os / image-lang (gobinary, stdlib compreso), niente directory', () => {
  const f = parseTrivy(load('trivy-image-sample.json'));
  assert.deepEqual(f.map((x) => `${x.ecosystem}:${x.pkg}`).sort(),
    ['image-lang:golang.org/x/text', 'image-lang:stdlib', 'os:libexample']);
  assert.ok(f.every((x) => x.dir === undefined));
});

test('trivy: FixedVersion su più linee → range per linea, conservativo tra le linee', () => {
  const json = { SchemaVersion: 2, Results: [{ Target: 'go.mod', Class: 'lang-pkgs', Type: 'gomod', Vulnerabilities: [
    { VulnerabilityID: 'CVE-2099-9', PkgName: 'p', InstalledVersion: 'v5.1.0', FixedVersion: '4.2.17, 5.0.10, 5.1.4', Severity: 'HIGH' }] }] };
  assert.equal(parseTrivy(json)[0].vulnerableRange, '<4.2.17 || >=4.3.0 <5.0.10 || >=5.1.0 <5.1.4');
});

test('lockDir', () => {
  assert.equal(lockDir('go.mod'), '.');
  assert.equal(lockDir('tools/go.mod'), 'tools');
  assert.equal(lockDir('web/editor/pnpm-lock.yaml'), 'web/editor');
});

// ── govulncheck ───────────────────────────────────────────────────────────────────────────
test('govulncheck: solo finding a livello di simbolo, uno per modulo+advisory', () => {
  const f = parseGovulncheck(text('govulncheck-main.json'));
  assert.deepEqual(f.map((x) => `${x.pkg}@${x.version} ${x.id}`).sort(),
    ['golang.org/x/text@v0.3.7 GO-2022-1059', 'stdlib@v1.27.5 GO-2099-0001']);
  const t = f.find((x) => x.pkg === 'golang.org/x/text');
  assert.deepEqual(t.aliases, ['CVE-2022-32149', 'GHSA-69ch-w2m2-3vjp']);
  assert.equal(t.severity, 'HIGH');
  assert.equal(t.vulnerableRange, '<0.3.8');
  assert.deepEqual(t.fixedVersions, ['v0.3.8']);
  assert.equal(t.dir, '.');
  assert.equal(f.find((x) => x.pkg === 'stdlib').vulnerableRange, null);
});

test('govulncheck: output senza config, troncato o con testo estraneo → errore', () => {
  assert.throws(() => parseGovulncheck('{"progress":{"message":"x"}}'), /config/);
  assert.throws(() => parseGovulncheck(text('govulncheck-main.json').slice(0, 500)), /troncato/);
  assert.throws(() => parseGovulncheck('govulncheck: loading packages: exit status 1'), /inatteso/);
  assert.throws(() => parseGovulncheck(''), /config/);
});

test('parseJsonStream: stringhe con graffe e virgolette escape', () => {
  assert.deepEqual(parseJsonStream('{"a":"}{\\"x"}\n{"b":1}'), [{ a: '}{"x' }, { b: 1 }]);
});

test('govulncheck e Trivy si riconoscono per alias (GO-…, CVE, GHSA)', () => {
  const g = parseGovulncheck(text('govulncheck-main.json')).filter((x) => x.pkg === 'golang.org/x/text');
  const t = parseTrivy(load('trivy-fs-main.json')).filter((x) => x.pkg === 'golang.org/x/text');
  assert.deepEqual(diffFindings(g, t), []);
});

// ── diff ──────────────────────────────────────────────────────────────────────────────────
test('diff: base uguale → nessun nuovo; finding aggiunto → solo quello', () => {
  const f = pnpmMain();
  assert.deepEqual(diffFindings(f, f), []);
  const nuovi = diffFindings(parseGovulncheck(text('govulncheck-main.json')), parseGovulncheck(text('govulncheck-base.json')));
  assert.deepEqual(nuovi.map((x) => x.id), ['GO-2099-0001']);
});

test('diff: stesso modulo e advisory ma in un\'altra directory → nuovo', () => {
  const base = parseTrivy(load('trivy-fs-main.json'));
  const head = base.map((x) => (x.pkg === 'golang.org/x/tools' ? { ...x, dir: '.' } : x));
  assert.deepEqual(diffFindings(head, base).map((x) => x.pkg), ['golang.org/x/tools']);
});

test('diff: stessa advisory, versione installata diversa → non nuovo', () => {
  const base = parseTrivy(load('trivy-fs-main.json'));
  const head = base.map((x) => (x.pkg === 'golang.org/x/text' ? { ...x, version: 'v0.3.6' } : x));
  assert.deepEqual(diffFindings(head, base), []);
});

// ── cli ───────────────────────────────────────────────────────────────────────────────────
const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
const tmp = () => mkdtempSync(join(tmpdir(), 'dg-'));

test('cli: base mancante o non valida → exit 2', () => {
  const head = join(fixtures, 'govulncheck-main.json');
  assert.equal(run('--format', 'govulncheck', '--head', head, '--base', join(tmp(), 'assente.json')).status, 2);
  const d = tmp(); writeFileSync(join(d, 'b.json'), 'go: downloading ...\nerror');
  assert.equal(run('--format', 'govulncheck', '--head', head, '--base', join(d, 'b.json')).status, 2);
  writeFileSync(join(d, 'c.json'), '{"error":"registry down"}');
  assert.equal(run('--format', 'trivy', '--head', join(fixtures, 'trivy-fs-main.json'), '--base', join(d, 'c.json')).status, 2);
});

test('cli: govulncheck con un finding nuovo → exit 1 e advisory nello stdout', () => {
  const r = run('--format', 'govulncheck', '--head', join(fixtures, 'govulncheck-main.json'), '--base', join(fixtures, 'govulncheck-base.json'));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /GO-2099-0001/);
  assert.doesNotMatch(r.stdout, /GO-2022-1059/);
});

test('cli: stessa base → exit 0 (govulncheck, trivy, pnpm)', () => {
  for (const [fmt, f] of [['govulncheck', 'govulncheck-main.json'], ['trivy', 'trivy-fs-main.json'], ['pnpm', 'pnpm-audit-main.json']]) {
    const p = join(fixtures, f);
    assert.equal(run('--format', fmt, '--head', p, '--base', p).status, 0, fmt);
  }
});

test('cli: --base-empty → tutto nuovo', () => {
  const r = run('--format', 'trivy', '--head', join(fixtures, 'trivy-image-sample.json'), '--base-empty');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /libexample/);
});

test('cli: formato sconosciuto → exit 2', () => {
  assert.equal(run('--format', 'pip', '--head', 'x', '--base-empty').status, 2);
});
