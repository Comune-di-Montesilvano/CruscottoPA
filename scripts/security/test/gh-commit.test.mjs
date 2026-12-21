// Test di scripts/security/gh-commit.mjs (step "Test script" del job test di test.yml).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildFileChanges, allowedMatcher } from '../gh-commit.mjs';

const read = (p) => Buffer.from(`contenuto di ${p}`);
const ALLOW = ['go.mod', 'go.sum', 'web/editor/package.json', 'web/editor/pnpm-lock.yaml', 'Dockerfile'];

test('modificati e aggiunti → additions base64, cancellati → deletions', () => {
  const status = ' M go.mod\0 M go.sum\0?? web/editor/package.json\0 D Dockerfile\0';
  assert.deepEqual(buildFileChanges(status, read, ALLOW), {
    additions: [
      { path: 'go.mod', contents: Buffer.from('contenuto di go.mod').toString('base64') },
      { path: 'go.sum', contents: Buffer.from('contenuto di go.sum').toString('base64') },
      { path: 'web/editor/package.json', contents: Buffer.from('contenuto di web/editor/package.json').toString('base64') },
    ],
    deletions: [{ path: 'Dockerfile' }],
  });
});

test('rinomina (porcelain -z: R nuovo\\0vecchio) → addition + deletion', () => {
  const r = buildFileChanges('R  go.sum\0go.mod\0', read, ALLOW);
  assert.deepEqual(r.additions.map((x) => x.path), ['go.sum']);
  assert.deepEqual(r.deletions, [{ path: 'go.mod' }]);
});

test('file sotto .cache/ ignorati (scan e tool)', () => {
  const r = buildFileChanges('?? .cache/autofix/vuln.json\0 M go.mod\0', read, ALLOW);
  assert.deepEqual(r.additions.map((x) => x.path), ['go.mod']);
});

test('nessuna modifica → liste vuote', () => assert.deepEqual(buildFileChanges('', read, ALLOW), { additions: [], deletions: [] }));

test('file fuori allowlist → errore (mai committati dal bot)', () => {
  assert.throws(() => buildFileChanges(' M scripts/security/gh-commit.mjs\0 M go.mod\0', read, ALLOW), /fuori allowlist: scripts\/security\/gh-commit\.mjs/);
  assert.throws(() => buildFileChanges(' M .github/workflows/security.yml\0', read, ALLOW), /fuori allowlist/);
  assert.throws(() => buildFileChanges(' D internal/web/server.go\0', read, ALLOW), /fuori allowlist/);
});

test('allowlist vuota → errore, mai "tutto consentito"; assente → allowedFiles della config', () => {
  assert.throws(() => buildFileChanges(' M go.mod\0', read, []), /allowlist vuota/);
  assert.equal(buildFileChanges(' M go.mod\0 M tools/go.sum\0 M web/editor/pnpm-lock.yaml\0 M Dockerfile\0', read).additions.length, 4);
  assert.throws(() => buildFileChanges(' M .github/workflows/release.yml\0', read), /fuori allowlist/);
  assert.throws(() => buildFileChanges(' M internal/web/server.go\0', read), /fuori allowlist/);
});

test('allowedMatcher: * = un solo segmento, nient\'altro', () => {
  const ok = allowedMatcher(['.github/workflows/*.yml', 'web/editor/package.json']);
  assert.equal(ok('.github/workflows/security.yml'), true);
  assert.equal(ok('.github/workflows/sub/x.yml'), false);
  assert.equal(ok('web/editor/package.json'), true);
  assert.equal(ok('web/editorXpackage.json'), false);
  assert.equal(ok('package.json'), false);
});
