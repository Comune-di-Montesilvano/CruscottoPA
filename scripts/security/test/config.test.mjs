// Test di config.mjs (forma della config dell'autofix) e del suo uso in gh-commit/autofix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, parseConfig, allowedMatcher, findingKey, allDockerfiles } from '../config.mjs';
import { buildFileChanges } from '../gh-commit.mjs';

const here = dirname(fileURLToPath(import.meta.url));

test('config del repo: editor pnpm, moduli Go, Dockerfile unico', () => {
  const c = loadConfig(join(here, '..', 'autofix.config.json'));
  assert.deepEqual(c.pnpmDirs, ['web/editor']);
  assert.deepEqual(c.goDirs, ['.', 'tools']);
  assert.deepEqual(allDockerfiles(c), ['Dockerfile']);
});

test('parseConfig: rifiuta config senza pnpmDirs/goDirs o con chiavi sconosciute (pip compreso)', () => {
  const ok = { pnpmDirs: ['web/editor'], goDirs: ['.'], dockerfiles: {}, allowedFiles: [] };
  assert.doesNotThrow(() => parseConfig(ok));
  assert.throws(() => parseConfig({ ...ok, pnpmDirs: undefined }), /pnpmDirs/);
  assert.throws(() => parseConfig({ ...ok, goDirs: [] }), /goDirs/);
  assert.throws(() => parseConfig({ ...ok, pip: null }), /pip/);
});

test('allowedFiles del repo: solo manifest, lockfile e Dockerfile, mai script o workflow', () => {
  const ok = allowedMatcher(loadConfig(join(here, '..', 'autofix.config.json')).allowedFiles);
  for (const f of ['go.mod', 'go.sum', 'tools/go.mod', 'tools/go.sum', 'web/editor/package.json', 'web/editor/pnpm-lock.yaml', 'web/editor/pnpm-workspace.yaml', 'Dockerfile']) assert.equal(ok(f), true, f);
  for (const f of ['scripts/security/diff-gate.mjs', '.github/workflows/security.yml', 'internal/web/server.go', 'web/editor/build.mjs', 'docker-compose.yml', 'web/editor/install-pnpm.sh']) assert.equal(ok(f), false, f);
});

test('gh-commit: file fuori allowedFiles della config → rifiutato', () => {
  const read = () => Buffer.from('x');
  assert.equal(buildFileChanges(' M go.sum\0', read).additions[0].path, 'go.sum');
  assert.throws(() => buildFileChanges(' M go.sum\0 M scripts/security/diff-gate.mjs\0', read), /scripts\/security\/diff-gate\.mjs/);
});

test('findingKey: directory nel key solo fuori dalla radice', () => {
  assert.equal(findingKey({ ecosystem: 'go', pkg: 'golang.org/x/text', version: 'v0.3.7' }), 'go:golang.org/x/text@v0.3.7');
  assert.equal(findingKey({ ecosystem: 'go', dir: '.', pkg: 'golang.org/x/text', version: 'v0.3.7' }), 'go:golang.org/x/text@v0.3.7');
  assert.equal(findingKey({ ecosystem: 'npm', dir: 'web/editor', pkg: 'esbuild', version: '0.28.2' }), 'npm:web/editor/esbuild@0.28.2');
});
