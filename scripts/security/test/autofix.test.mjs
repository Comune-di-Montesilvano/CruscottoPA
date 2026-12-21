import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
// Test di autofix.mjs (preso da ComunicaPA) su copie fisse; parte Go in fondo.
import { nextMode, queueActions, MAX_QUEUE_FAILURES, groupFindings, verifyFixed, prBody, FAILED_AFTER_HOURS, skipFor, shouldSplit, splitExclusions, sameFixes, prFixMarkers, goFindings, imageRefs, pnpmInputs } from '../autofix.mjs';
import { parsePnpmAudit, parseTrivy } from '../findings.mjs';
import { parseConfig } from '../config.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const text = (f) => readFileSync(join(here, 'fixtures', f), 'utf8');
const load = (f) => JSON.parse(text(f));
const config = parseConfig({ pnpmDirs: ['web/editor'], goDirs: ['.', 'tools'], dockerfiles: { cruscottopa: 'Dockerfile' }, allowedFiles: ['go.mod'] });
const now = new Date('2026-11-02T02:30:00Z');
const h = (n) => new Date(now - n * 3600e3);

test('nessuna PR aperta → single', () => assert.deepEqual(nextMode({ openPrs: [], now }), { mode: 'single', failed: [] }));

test('PR unica recente senza check falliti → update (sostituita se le correzioni cambiano)', () => {
  const pr = { number: 1, mode: 'single', pkg: ['a@1'], createdAt: h(1), failedChecks: false };
  assert.deepEqual(nextMode({ openPrs: [pr], now }), { mode: 'update', failed: [], replace: pr });
});

test('split in corso → wait', () => {
  assert.equal(nextMode({ openPrs: [{ number: 1, mode: 'split', pkg: ['a@1'], createdAt: h(1), failedChecks: false }], now }).mode, 'wait');
});

test('sameFixes: stesso insieme pkg@versione → nessuna sostituzione', () => {
  assert.equal(sameFixes(['a@1', 'b@2'], [{ pkg: 'b', version: '2' }, { pkg: 'a', version: '1' }]), true);
  assert.equal(sameFixes(['a@1'], [{ pkg: 'a', version: '1' }, { pkg: 'c', version: '3' }]), false);
});

test('shouldSplit: update si comporta come single', () => {
  assert.equal(shouldSplit({ mode: 'update', fixed: 2, verification: 'failed' }), true);
  assert.equal(shouldSplit({ mode: 'update', fixed: 2, verification: 'ok' }), false);
});

test(`single aperta da più di ${FAILED_AFTER_HOURS}h → split, PR fallita da chiudere`, () => {
  const pr = { number: 1, mode: 'single', createdAt: h(FAILED_AFTER_HOURS + 1), failedChecks: false };
  assert.deepEqual(nextMode({ openPrs: [pr], now }), { mode: 'split', failed: [pr] });
});

test(`single in merge queue da più di ${FAILED_AFTER_HOURS}h → non fallita, update`, () => {
  const pr = { number: 1, mode: 'single', pkg: ['a@1'], createdAt: h(FAILED_AFTER_HOURS + 1), failedChecks: false, queued: true };
  assert.deepEqual(nextMode({ openPrs: [pr], now }), { mode: 'update', failed: [], replace: pr });
});

const qpr = (over = {}) => ({
  number: 7,
  headRefName: 'security-autofix/2026-12-09-143',
  mergeStateStatus: 'CLEAN',
  mergeQueueEntry: null,
  commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }] },
  timelineItems: { nodes: [] },
  ...over,
});

test('queueActions: PR verde fuori coda → da rimettere in coda', () => {
  assert.deepEqual(queueActions([qpr()]), { queued: [], requeue: [7] });
});

test('queueActions: gia\' in coda → queued, non rimessa', () => {
  assert.deepEqual(queueActions([qpr({ mergeQueueEntry: { state: 'QUEUED' } })]), { queued: [7], requeue: [] });
});

test('queueActions: check in corso, falliti o PR non mergeabile → niente', () => {
  const pending = qpr({ commits: { nodes: [{ commit: { statusCheckRollup: { state: 'PENDING' } } }] } });
  const failing = qpr({ commits: { nodes: [{ commit: { statusCheckRollup: { state: 'FAILURE' } } }] } });
  const blocked = qpr({ mergeStateStatus: 'BLOCKED' });
  assert.deepEqual(queueActions([pending, failing, blocked]), { queued: [], requeue: [] });
});

test(`queueActions: uscita dalla coda per check falliti → ritentata ${MAX_QUEUE_FAILURES} volta, poi no`, () => {
  const out = (n) => ({ nodes: Array.from({ length: n }, () => ({ reason: 'failed_checks' })) });
  assert.deepEqual(queueActions([qpr({ timelineItems: out(1) })]).requeue, [7]);
  assert.deepEqual(queueActions([qpr({ timelineItems: out(2) })]).requeue, []);
  assert.deepEqual(queueActions([qpr({ timelineItems: { nodes: [{ reason: 'manually_removed' }, { reason: 'failed_checks' }] } })]).requeue, [7]);
});

test('queueActions: solo branch security-autofix/*', () => {
  assert.deepEqual(queueActions([qpr({ headRefName: 'dependabot/npm_and_yarn/x' })]), { queued: [], requeue: [] });
});

test('queueActions con prefixes null + requireAutoMerge: ogni branch, solo PR in auto-merge', () => {
  const opts = { prefixes: null, requireAutoMerge: true };
  const lockfile = qpr({ number: 530, headRefName: 'deps/lockfile-refresh', autoMergeRequest: { enabledAt: 'x' } });
  const manual = qpr({ number: 9, headRefName: 'dependabot/npm_and_yarn/major', autoMergeRequest: null });
  const queuedPr = qpr({ number: 11, headRefName: 'fix/x', autoMergeRequest: { enabledAt: 'x' }, mergeQueueEntry: { state: 'QUEUED' } });
  assert.deepEqual(queueActions([lockfile, manual, queuedPr], opts), { queued: [11], requeue: [530] });
});

test('single con check falliti → split subito', () => {
  const pr = { number: 1, mode: 'single', createdAt: h(1), failedChecks: true };
  assert.equal(nextMode({ openPrs: [pr], now }).mode, 'split');
});

test('split fallita → single per il resto, la fallita va esclusa', () => {
  const bad = { number: 2, mode: 'split', pkg: 'node-forge@1.4.1', createdAt: h(1), failedChecks: true };
  assert.deepEqual(nextMode({ openPrs: [bad], now }), { mode: 'single', failed: [bad] });
});

test('split fallita + altra split in corso → wait (nessuna nuova PR), fallita comunque segnalata', () => {
  const bad = { number: 2, mode: 'split', pkg: 'a@1', createdAt: h(1), failedChecks: true };
  const ok = { number: 3, mode: 'split', pkg: 'b@1', createdAt: h(1), failedChecks: false };
  assert.deepEqual(nextMode({ openPrs: [bad, ok], now }), { mode: 'wait', failed: [bad] });
});

test('groupFindings: npm per pkg+versione installata, range e GHSA uniti', () => {
  const g = groupFindings(parsePnpmAudit(load('pnpm-audit-main.json'), { ignoreGhsas: [] }));
  const forge = g.find((x) => x.pkg === 'node-forge');
  assert.equal(forge.ecosystem, 'npm');
  assert.equal(forge.current, '1.4.0');
  assert.equal(forge.ghsa.length, 5);
  assert.deepEqual(forge.vulnerableRanges, ['<=1.4.0']);
  assert.equal(g.filter((x) => x.pkg === 'node-forge').length, 1);
});

test('groupFindings: trivy usa gli alias GHSA quando ci sono', () => {
  const g = groupFindings([{ tool: 'trivy', ecosystem: 'go', dir: '.', pkg: 'x', version: 'v1.0.0', id: 'CVE-1', aliases: ['GHSA-q'], severity: 'HIGH', vulnerableRange: '<1.1.0', fixedRange: null, fixedVersions: ['1.1.0'], target: 'go.mod' }]);
  assert.deepEqual(g[0].ghsa, ['GHSA-q']);
});

test('verifyFixed: corretti spariti e nessun nuovo → ok', () => {
  const before = parsePnpmAudit(load('pnpm-audit-main.json'), { ignoreGhsas: [] });
  const after = before.filter((f) => f.pkg !== 'node-forge');
  assert.deepEqual(verifyFixed({ before, after, fixedKeys: ['npm:node-forge@1.4.0'] }), { ok: true, remaining: [], introduced: [] });
});

test('verifyFixed: corretto ancora presente → ko', () => {
  const before = parsePnpmAudit(load('pnpm-audit-main.json'), { ignoreGhsas: [] });
  const r = verifyFixed({ before, after: before, fixedKeys: ['npm:node-forge@1.4.0'] });
  assert.equal(r.ok, false);
  assert.equal(r.remaining.length, 5);
});

test('verifyFixed: nuova vulnerabilità introdotta → ko', () => {
  const before = [];
  const after = parsePnpmAudit(load('pnpm-audit-main.json'), { ignoreGhsas: [] }).slice(0, 1);
  const r = verifyFixed({ before, after, fixedKeys: [] });
  assert.equal(r.ok, false);
  assert.equal(r.introduced.length, 1);
});

test('prBody: tabella con da/a, tipo, GHSA, età e provenienza', () => {
  const body = prBody({ fixed: [{ ecosystem: 'npm', pkg: 'node-forge', from: '1.4.0', version: '1.4.1', kind: 'direct',
    ghsa: ['GHSA-7wch-p9px-956x'], ageHours: 94, provenance: 'firma registry' }], pending: [], unfixable: [] });
  assert.match(body, /\| node-forge \| 1\.4\.0 \| 1\.4\.1 \| direct \| GHSA-7wch-p9px-956x \| 94h \| firma registry \|/);
});

test('review: skipFor estrae le versioni escluse del pacchetto (scope npm e image:tag@digest)', () => {
  const ex = ['node-forge@1.4.1', '@scope/pkg@2.0.0', 'node:26-alpine@sha256:abc', 'node-forge-x@9'];
  assert.deepEqual(skipFor(ex, 'node-forge'), ['1.4.1']);
  assert.deepEqual(skipFor(ex, '@scope/pkg'), ['2.0.0']);
  assert.deepEqual(skipFor(ex, 'node:26-alpine'), ['sha256:abc']);
});

test('review: groupFindings raccoglie patched_versions in fixedRanges', () => {
  const g = groupFindings(parsePnpmAudit(load('pnpm-audit-main.json'), { ignoreGhsas: [] }));
  assert.deepEqual(g.find((x) => x.pkg === 'follow-redirects').fixedRanges, ['>=1.16.2']);
});

test('review: verifica fallita in single → split (mai esclusione in blocco)', () => {
  assert.equal(shouldSplit({ mode: 'single', fixed: 2, verification: 'failed' }), true);
  assert.equal(shouldSplit({ mode: 'single', fixed: 2, verification: 'ok' }), false);
  assert.equal(shouldSplit({ mode: 'split', fixed: 1, verification: 'ok' }), true);
  assert.equal(shouldSplit({ mode: 'split', fixed: 0, verification: 'ok' }), false);
  assert.equal(shouldSplit({ mode: 'wait', fixed: 3, verification: 'failed' }), false);
});

test('review: esclusi solo i pacchetti la cui verifica singola fallisce', () => {
  const lines = 'node-forge 1.4.1 ok\nfollow-redirects 1.16.2 failed\nnode:26-alpine sha256:abc ok\n';
  assert.deepEqual(splitExclusions(lines), ['follow-redirects@1.16.2']);
  assert.deepEqual(splitExclusions(''), []);
});

test('prFixMarkers: pkg@versione dai marker del body PR (bug reale: prendeva "autofix-fix")', () => {
  const body = 'tabella\n\n<!-- autofix-fix follow-redirects@1.16.2 -->\n<!-- autofix-fix @scope/x@1.0.0 -->\n<!-- autofix-fix node:26-alpine@sha256:c6ad -->';
  assert.deepEqual(prFixMarkers(body), ['follow-redirects@1.16.2', '@scope/x@1.0.0', 'node:26-alpine@sha256:c6ad']);
  assert.deepEqual(prFixMarkers(''), []);
  assert.deepEqual(prFixMarkers(null), []);
});

test('groupFindings: gravità del gruppo = la più alta dei finding', () => {
  const f = (severity, id) => ({ tool: 'pnpm', ecosystem: 'npm', pkg: 'x', version: '1.0.0', id, aliases: [], severity, vulnerableRange: '<1.0.1', fixedRange: null, fixedVersions: [], target: 'pnpm-lock.yaml' });
  // Stesso id → stesso gruppo (findingKey = ecosystem:pkg:id).
  assert.equal(groupFindings([f('LOW', 'GHSA-a'), f('HIGH', 'GHSA-a')])[0].severity, 'HIGH');
  assert.equal(groupFindings([f('MEDIUM', 'GHSA-b'), f('LOW', 'GHSA-b')])[0].severity, 'MEDIUM');
});

// ── Go ────────────────────────────────────────────────────────────────────────────────────
test('goFindings: Trivy fs (moduli di goDirs, tutte le gravità) + govulncheck (raggiungibili)', () => {
  const f = goFindings({ trivyFs: load('trivy-fs-main.json'), govulncheck: text('govulncheck-main.json') }, config);
  assert.deepEqual([...new Set(f.map((x) => `${x.tool}:${x.dir}:${x.pkg}`))].sort(), [
    'govulncheck:.:golang.org/x/text', 'govulncheck:.:stdlib', 'trivy:.:golang.org/x/text', 'trivy:tools:golang.org/x/tools']);
  assert.ok(!f.some((x) => x.ecosystem === 'npm'), 'npm dal pnpm audit, non da Trivy');
  const solo = goFindings({ trivyFs: load('trivy-fs-main.json') }, { ...config, goDirs: ['.'] });
  assert.ok(!solo.some((x) => x.dir === 'tools'));
});

test('groupFindings Go: Trivy e govulncheck sullo stesso modulo = un gruppo, gravità più alta', () => {
  const g = groupFindings(goFindings({ trivyFs: load('trivy-fs-main.json'), govulncheck: text('govulncheck-main.json') }, config));
  const x = g.filter((y) => y.pkg === 'golang.org/x/text');
  assert.equal(x.length, 1);
  assert.equal(x[0].key, 'go:golang.org/x/text@v0.3.7');
  assert.equal(x[0].severity, 'HIGH');
  assert.deepEqual(x[0].vulnerableRanges.sort(), ['<0.3.8', '<0.39.0']);
  assert.equal(g.find((y) => y.pkg === 'golang.org/x/tools').key, 'go:tools/golang.org/x/tools@v0.53.0');
});

test('verifyFixed Go: modulo corretto in . non nasconde lo stesso in tools', () => {
  const before = goFindings({ trivyFs: load('trivy-fs-main.json') }, config);
  const after = before.filter((f) => f.pkg !== 'golang.org/x/text');
  assert.equal(verifyFixed({ before, after, fixedKeys: ['go:golang.org/x/text@v0.3.7'] }).ok, true);
  assert.equal(verifyFixed({ before, after: before, fixedKeys: ['go:golang.org/x/text@v0.3.7'] }).ok, false);
});

test('imageRefs: OS → immagine di runtime, stdlib nel binario → stage golang', () => {
  const dockerfile = text('Dockerfile.cruscottopa');
  const f = parseTrivy(load('trivy-image-sample.json')).filter((x) => x.ecosystem === 'os' || (x.ecosystem === 'image-lang' && x.pkg === 'stdlib'));
  const refs = imageRefs(new Map([['cruscottopa', f]]), config, () => dockerfile);
  assert.deepEqual([...refs.keys()].sort(), ['alpine:3.24', 'golang:1.27-alpine']);
  assert.deepEqual(refs.get('golang:1.27-alpine').map((x) => x.pkg), ['stdlib']);
  assert.throws(() => imageRefs(new Map([['altro', f]]), config, () => dockerfile), /altro/);
});

test('pnpmInputs: dir=file o file (prima directory della config); directory sconosciuta → errore', () => {
  assert.deepEqual(pnpmInputs(['a.json'], config), [['web/editor', 'a.json']]);
  assert.deepEqual(pnpmInputs(['web/editor=b.json'], config), [['web/editor', 'b.json']]);
  assert.throws(() => pnpmInputs(['e2e=e.json'], config), /e2e/);
});

test('prBody: direttiva go alzata dalla correzione → scritto nella PR', () => {
  const body = prBody({ fixed: [{ ecosystem: 'go', pkg: 'golang.org/x/text', from: 'v0.3.7', version: 'v0.3.8', kind: 'go get',
    ghsa: ['GHSA-69ch-w2m2-3vjp'], ageHours: 100, provenance: 'sum.golang.org (integrità)' }], pending: [], unfixable: [],
  goDirective: { '.': { from: '1.26.0', to: '1.27' } } });
  assert.match(body, /\| go \| golang\.org\/x\/text \| v0\.3\.7 \| v0\.3\.8 \| go get \|/);
  assert.match(body, /Direttiva `go` di go\.mod alzata da 1\.26\.0 a 1\.27/);
  assert.match(body, /non\*\* provenienza/);
});
