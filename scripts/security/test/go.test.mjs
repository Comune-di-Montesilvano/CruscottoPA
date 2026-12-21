// Test di go-proxy.mjs e apply-go.mjs (parte Go dell'autofix), senza rete né toolchain:
// fetch e `go` sono finti.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { escapeModulePath, validVersion, fetchGoCandidates, PROXY } from '../go-proxy.mjs';
import { applyGoFixes, goEnv, goGetArgs, goDirective } from '../apply-go.mjs';
import { chooseVersion, MIN_AGE_HOURS } from '../choose-version.mjs';
import { satisfies } from '../semver-lite.mjs';

test('escapeModulePath: maiuscole → !minuscola; percorsi non validi → errore', () => {
  assert.equal(escapeModulePath('github.com/Azure/go-ntlmssp'), 'github.com/!azure/go-ntlmssp');
  assert.equal(escapeModulePath('golang.org/x/text'), 'golang.org/x/text');
  for (const bad of ['../etc', 'a//b', 'a/../b', 'a b', 'https://x', '/abs', 'x?y=1', '']) assert.throws(() => escapeModulePath(bad), /non valido/, bad);
});

test('validVersion: solo vX.Y.Z (eventuale prerelease/+incompatible)', () => {
  assert.equal(validVersion('v0.3.8'), 'v0.3.8');
  assert.equal(validVersion('v2.0.0+incompatible'), 'v2.0.0+incompatible');
  for (const bad of ['0.3.8', 'v1.2', 'v1.2.3;rm', 'latest', 'v1.2.3/../x']) assert.throws(() => validVersion(bad), /non valida/, bad);
});

const fakeProxy = (list, info) => async (url) => {
  const u = String(url);
  if (u.endsWith('/@v/list')) return { ok: true, text: async () => list };
  const v = u.slice(u.lastIndexOf('/') + 1).replace(/\.info$/, '');
  if (!(v in info)) return { ok: false, status: 404 };
  return { ok: true, json: async () => ({ Version: v, Time: info[v] }) };
};

test('fetchGoCandidates: solo release > current, senza prerelease/pseudo, con data da .info', async () => {
  const urls = [];
  const fetchImpl = async (u) => { urls.push(u); return fakeProxy('v0.3.6\nv0.3.7\nv0.3.8\nv0.4.0-rc.1\nv0.3.10\nv0.3.9\n', {
    'v0.3.8': '2026-12-01T10:00:00Z', 'v0.3.9': '2026-12-20T10:00:00Z', 'v0.3.10': 'non-una-data' })(u); };
  const { candidates, previous } = await fetchGoCandidates('golang.org/x/Text', 'v0.3.7', { fetchImpl });
  assert.deepEqual(previous, []);
  assert.deepEqual(candidates.map((c) => c.version), ['v0.3.8', 'v0.3.9', 'v0.3.10']);
  assert.deepEqual(candidates[0].publishedAt, new Date('2026-12-01T10:00:00Z'));
  assert.equal(candidates[2].publishedAt, null);
  assert.ok(candidates.every((c) => c.registrySigned === true && c.provenanceRepo === null));
  assert.equal(urls[0], `${PROXY}/golang.org/x/!text/@v/list`);
});

test('fetchGoCandidates: keep scarta le versioni prima del limite (molte release tra installata e corretta)', async () => {
  const list = Array.from({ length: 45 }, (_, i) => `v0.${i + 1}.0`).join('\n');
  const info = Object.fromEntries(Array.from({ length: 45 }, (_, i) => [`v0.${i + 1}.0`, '2026-01-01T00:00:00Z']));
  const { candidates } = await fetchGoCandidates('golang.org/x/text', 'v0.3.7', { fetchImpl: fakeProxy(list, info), limit: 3,
    keep: (v) => !satisfies(v, '<0.39.0') });
  assert.deepEqual(candidates.map((c) => c.version), ['v0.39.0', 'v0.40.0', 'v0.41.0']);
});

test('chooseVersion con candidate Go: più bassa corretta oltre le 48h, altrimenti in attesa', async () => {
  const now = new Date('2026-12-21T12:00:00Z');
  const { candidates } = await fetchGoCandidates('golang.org/x/text', 'v0.3.7', { fetchImpl: fakeProxy('v0.3.8\nv0.3.9\nv0.4.0\n', {
    'v0.3.8': '2026-12-21T00:00:00Z', 'v0.3.9': '2026-12-21T06:00:00Z', 'v0.4.0': '2026-11-01T00:00:00Z' }) });
  // 0.3.8 e 0.3.9 troppo giovani; 0.4.0 (stessa major 0) abbastanza vecchia: si sceglie quella.
  assert.deepEqual(chooseVersion({ current: 'v0.3.7', vulnerableRanges: ['<0.3.8'], candidates, previous: [], now }), { action: 'fix', version: 'v0.4.0' });
  // Con la sola 0.3.8 giovane: in attesa fino a 48h dopo la pubblicazione.
  const r = chooseVersion({ current: 'v0.3.7', vulnerableRanges: ['<0.3.8'], candidates: candidates.slice(0, 1), previous: [], now });
  assert.equal(r.action, 'pending');
  assert.equal(r.eta.getTime(), new Date('2026-12-21T00:00:00Z').getTime() + MIN_AGE_HOURS * 3600e3);
  // Più advisory sullo stesso modulo: la scelta deve uscire da tutti i range vulnerabili.
  const all = candidates.map((c) => ({ ...c, publishedAt: new Date('2026-10-01T00:00:00Z') }));
  assert.equal(chooseVersion({ current: 'v0.3.7', vulnerableRanges: ['<0.3.8', '<0.3.9'], candidates: all, previous: [], now }).version, 'v0.3.9');
});

test('goEnv: checksum database sempre attivo, niente toolchain scaricati, eccezioni ereditate tolte', () => {
  const env = goEnv({ PATH: '/x', GONOSUMDB: '*', GOPRIVATE: 'example.it', GOINSECURE: '*', GOFLAGS: '-insecure', GOTOOLCHAIN: 'auto', GOSUMDB: 'off' });
  assert.equal(env.GOSUMDB, 'sum.golang.org');
  assert.equal(env.GOTOOLCHAIN, 'local');
  assert.equal(env.GOFLAGS, '-mod=mod');
  for (const k of ['GONOSUMDB', 'GOPRIVATE', 'GOINSECURE']) assert.equal(env[k], undefined);
  assert.equal(env.PATH, '/x');
});

test('goGetArgs: modulo e versione validati', () => {
  assert.deepEqual(goGetArgs({ pkg: 'golang.org/x/text', to: 'v0.3.8' }), ['get', 'golang.org/x/text@v0.3.8']);
  assert.throws(() => goGetArgs({ pkg: 'golang.org/x/text', to: 'v0.3.8 -insecure' }), /non valida/);
  assert.throws(() => goGetArgs({ pkg: '-modfile=/etc/x', to: 'v1.0.0' }), /non valido/);
});

function repo() {
  const root = mkdtempSync(join(tmpdir(), 'applygo-'));
  mkdirSync(join(root, 'tools'));
  writeFileSync(join(root, 'go.mod'), 'module example.it/x\n\ngo 1.26.0\n\nrequire golang.org/x/text v0.3.7\n');
  writeFileSync(join(root, 'go.sum'), 'golang.org/x/text v0.3.7 h1:old\n');
  writeFileSync(join(root, 'tools/go.mod'), 'module example.it/x/tools\n\ngo 1.26.0\n');
  writeFileSync(join(root, 'tools/go.sum'), '');
  return root;
}

test('applyGoFixes: go get per modulo nella sua directory, poi tidy e toolchain=none', () => {
  const root = repo();
  const calls = [];
  const run = (cmd, args, { cwd, env }) => {
    calls.push([cwd.slice(root.length).replaceAll('\\', '/') || '/', args.join(' '), env.GOTOOLCHAIN]);
    if (args[0] === 'get') writeFileSync(join(cwd, 'go.mod'), readFileSync(join(cwd, 'go.mod'), 'utf8').replace('v0.3.7', 'v0.3.8'));
  };
  const r = applyGoFixes([{ dir: '.', pkg: 'golang.org/x/text', to: 'v0.3.8' }, { dir: 'tools', pkg: 'golang.org/x/tools', to: 'v0.53.1' }], { root, run });
  assert.deepEqual(calls, [
    ['/', 'get golang.org/x/text@v0.3.8', 'local'], ['/', 'mod tidy', 'local'], ['/', 'mod edit -toolchain=none', 'local'],
    ['/tools', 'get golang.org/x/tools@v0.53.1', 'local'], ['/tools', 'mod tidy', 'local'], ['/tools', 'mod edit -toolchain=none', 'local']]);
  assert.equal(r.applied.length, 2);
  assert.deepEqual(r.failed, []);
  assert.deepEqual(r.directive, {});
  assert.match(readFileSync(join(root, 'go.mod'), 'utf8'), /v0\.3\.8/);
});

test('applyGoFixes: go get fallita → file ripristinati, motivo nella lista delle fallite; le altre restano', () => {
  const root = repo();
  const run = (cmd, args, { cwd }) => {
    if (args[0] === 'get' && args[1].startsWith('golang.org/x/net')) {
      writeFileSync(join(cwd, 'go.mod'), 'rotto');
      const e = new Error('exit 1'); e.stderr = 'go: downloading x\ngo: golang.org/x/net@v0.50.0 requires go >= 1.28 (running go 1.27.5; GOTOOLCHAIN=local)\n'; throw e;
    }
    if (args[0] === 'get') writeFileSync(join(cwd, 'go.mod'), readFileSync(join(cwd, 'go.mod'), 'utf8').replace('go 1.26.0', 'go 1.27'));
  };
  const r = applyGoFixes([{ dir: '.', pkg: 'golang.org/x/net', to: 'v0.50.0' }, { dir: '.', pkg: 'golang.org/x/text', to: 'v0.3.8' }], { root, run });
  assert.deepEqual(r.failed.map((f) => [f.pkg, f.reason]), [['golang.org/x/net', 'go get: go: golang.org/x/net@v0.50.0 requires go >= 1.28 (running go 1.27.5; GOTOOLCHAIN=local)']]);
  assert.deepEqual(r.applied.map((f) => f.pkg), ['golang.org/x/text']);
  assert.deepEqual(r.directive, { '.': { from: '1.26.0', to: '1.27' } });
});

test('applyGoFixes: go mod tidy fallito → modulo ripristinato, tutte le sue correzioni fallite', () => {
  const root = repo();
  const original = readFileSync(join(root, 'go.mod'), 'utf8');
  const run = (cmd, args, { cwd }) => {
    if (args[0] === 'get') writeFileSync(join(cwd, 'go.mod'), 'cambiato');
    if (args[0] === 'mod' && args[1] === 'tidy') { const e = new Error('x'); e.stderr = 'go: error loading module'; throw e; }
  };
  const r = applyGoFixes([{ dir: '.', pkg: 'golang.org/x/text', to: 'v0.3.8' }], { root, run });
  assert.equal(r.applied.length, 0);
  assert.match(r.failed[0].reason, /^go mod tidy: go: error loading module/);
  assert.equal(readFileSync(join(root, 'go.mod'), 'utf8'), original);
});

test('goDirective', () => {
  assert.equal(goDirective('module x\n\ngo 1.26.0\n'), '1.26.0');
  assert.equal(goDirective('module x\n'), null);
});
