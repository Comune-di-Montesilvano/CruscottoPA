// Test di scripts/ci/toolchain-update.mjs (step "Test script" del job test di test.yml).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  pickTarget, integrityHex, verifyTarball, checkTrust, safe, tarballUrl, cmpVersion,
  readPnpm, applyPnpm, readDockerfile, checkGoDirectives, alignMirrors, MIRRORS,
} from '../toolchain-update.mjs';

const now = Date.parse('2026-12-15T00:00:00Z');
const daysAgo = (d) => new Date(now - d * 86400_000).toISOString();
const HEX = 'a'.repeat(128);
const D64 = 'b'.repeat(64);

test('pickTarget: stessa major più alta oltre il cooldown → automerge', () => {
  const time = { '12.10.1': daysAgo(90), '12.10.2': daysAgo(40), '12.11.0': daysAgo(31), '12.12.0': daysAgo(2) };
  assert.deepEqual(pickTarget({ pinned: '12.10.1', versions: Object.keys(time), time, now, cooldownDays: 30 }),
    { target: '12.11.0', automerge: true });
});

test('pickTarget: solo una major nuova → PR senza automerge, con il periodo delle major', () => {
  const time = { '12.10.1': daysAgo(90), '13.0.0': daysAgo(61) };
  const p = { pinned: '12.10.1', versions: Object.keys(time), time, now, cooldownDays: 30, majorCooldownDays: 60 };
  assert.deepEqual(pickTarget(p), { target: '13.0.0', automerge: false });
  const young = { '12.10.1': daysAgo(90), '13.0.0': daysAgo(45) };
  assert.equal(pickTarget({ ...p, versions: Object.keys(young), time: young }), null);
});

test('pickTarget: prerelease, troppo recenti o più vecchie del fissato → null', () => {
  const time = { '1.0.0': daysAgo(100), '0.9.0': daysAgo(200), '1.1.0-rc.1': daysAgo(60), '1.1.0': daysAgo(3) };
  assert.equal(pickTarget({ pinned: '1.0.0', versions: Object.keys(time), time, now, cooldownDays: 30 }), null);
});

test('pickTarget e cmpVersion: confronto numerico, non lessicografico', () => {
  const time = { '1.9.0': daysAgo(100), '1.10.0': daysAgo(31) };
  assert.equal(pickTarget({ pinned: '1.9.0', versions: Object.keys(time), time, now, cooldownDays: 30 }).target, '1.10.0');
  assert.ok(cmpVersion('1.27', '1.26.0') > 0);
  assert.equal(cmpVersion('1.26', '1.26.0'), 0);
});

test('integrityHex e verifyTarball (lo sha512 hex è quello di install-pnpm.sh)', () => {
  const buf = Buffer.from('tarball');
  const integrity = `sha512-${createHash('sha512').update(buf).digest('base64')}`;
  const hex = createHash('sha512').update(buf).digest('hex');
  assert.equal(integrityHex(integrity), hex);
  assert.equal(verifyTarball(buf, integrity), hex);
  assert.throws(() => verifyTarball(Buffer.from('altro'), integrity), /integrity/);
  assert.throws(() => integrityHex('sha1-abc'), /sha512/);
});

test('checkTrust: attestazione persa → errore; mai avuta → ok', () => {
  const meta = { versions: { '1.0.0': { dist: { attestations: {} } }, '1.1.0': { dist: {} }, '2.0.0': { dist: { attestations: {} } } } };
  assert.throws(() => checkTrust(meta, '1.0.0', '1.1.0'), /provenienza/);
  assert.doesNotThrow(() => checkTrust(meta, '1.0.0', '2.0.0'));
  assert.doesNotThrow(() => checkTrust({ versions: { a: { dist: {} }, b: { dist: {} } } }, 'a', 'b'));
});

test('safe e tarballUrl: dati del registry solo nella forma attesa', () => {
  assert.throws(() => safe('version', '1.2.3\nautomerge=true'), /inatteso/);
  assert.equal(tarballUrl('pnpm', '12.11.0', 'https://registry.npmjs.org/pnpm/-/pnpm-12.11.0.tgz'), 'https://registry.npmjs.org/pnpm/-/pnpm-12.11.0.tgz');
  assert.throws(() => tarballUrl('pnpm', '12.11.0', 'https://evil.example/pnpm-12.11.0.tgz'), /inatteso/);
});

function repo() {
  const root = mkdtempSync(join(tmpdir(), 'toolchain-'));
  mkdirSync(join(root, 'web/editor'), { recursive: true });
  mkdirSync(join(root, 'tools'));
  mkdirSync(join(root, 'scripts'));
  writeFileSync(join(root, 'web/editor/package.json'), `{\n  "name": "x",\n  "packageManager": "pnpm@12.10.1+sha512.${HEX}",\n  "dependencies": {}\n}\n`);
  writeFileSync(join(root, 'Dockerfile'), [
    `FROM node:26-alpine@sha256:${D64} AS editor`,
    `FROM golang:1.27-alpine@sha256:${D64} AS builder`,
    `FROM alpine:3.24@sha256:${D64}`, ''].join('\n'));
  writeFileSync(join(root, 'go.mod'), 'module example.it/x\n\ngo 1.26.0\n');
  writeFileSync(join(root, 'tools/go.mod'), 'module example.it/x/tools\n\ngo 1.26.0\n');
  writeFileSync(join(root, 'docker-compose.dev.yml'), 'services:\n  app:\n    image: golang:1.27-alpine\n');
  writeFileSync(join(root, 'CLAUDE.md'), 'docker run golang:1.27-alpine go test\naltro golang:1.27-alpine\nFROM golang:X.Y\n');
  writeFileSync(join(root, 'scripts/editor.sh'), '\tnode:26-alpine sh -ec\n');
  return root;
}

test('readPnpm/applyPnpm: versione e hash in packageManager di web/editor', () => {
  const root = repo();
  assert.deepEqual(readPnpm(root), { pinned: '12.10.1' });
  const buf = Buffer.from('pnpm-12.11.0');
  const integrity = `sha512-${createHash('sha512').update(buf).digest('base64')}`;
  assert.deepEqual(applyPnpm(root, '12.11.0', integrityHex(integrity)), ['web/editor/package.json']);
  assert.throws(() => applyPnpm(root, '12.11.0', 'zz'), /sha512hex/);
  const pm = JSON.parse(readFileSync(join(root, 'web/editor/package.json'), 'utf8')).packageManager;
  assert.equal(pm, `pnpm@12.11.0+sha512.${createHash('sha512').update(buf).digest('hex')}`);
});

test('readPnpm: packageManager senza hash → errore', () => {
  const root = repo();
  writeFileSync(join(root, 'web/editor/package.json'), '{ "packageManager": "pnpm@12.10.1" }');
  assert.throws(() => readPnpm(root), /sha512/);
});

test('go: tutto allineato → nessun file toccato', () => {
  const root = repo();
  const v = readDockerfile(root);
  assert.deepEqual(v, { go: '1.27', node: '26' });
  assert.equal(checkGoDirectives(root, v.go).length, 2);
  assert.deepEqual(alignMirrors(root, v), []);
});

test('go: Dockerfile passato a golang 1.28 e node 27 → copie riscritte', () => {
  const root = repo();
  writeFileSync(join(root, 'Dockerfile'), readFileSync(join(root, 'Dockerfile'), 'utf8')
    .replace('golang:1.27', 'golang:1.28').replace('node:26', 'node:27'));
  const touched = alignMirrors(root, readDockerfile(root));
  assert.deepEqual(touched, [
    { file: 'docker-compose.dev.yml', from: ['1.27'] },
    { file: 'CLAUDE.md', from: ['1.27'] },
    { file: 'scripts/editor.sh', from: ['26'] },
  ]);
  assert.match(readFileSync(join(root, 'docker-compose.dev.yml'), 'utf8'), /image: golang:1\.28-alpine/);
  const md = readFileSync(join(root, 'CLAUDE.md'), 'utf8');
  assert.equal(md.match(/golang:1\.28-alpine/g).length, 2);
  assert.match(md, /FROM golang:X\.Y/);
  assert.match(readFileSync(join(root, 'scripts/editor.sh'), 'utf8'), /node:27-alpine/);
});

test('go: direttiva go di un modulo più alta del Go dell\'immagine → errore', () => {
  const root = repo();
  writeFileSync(join(root, 'tools/go.mod'), 'module example.it/x/tools\n\ngo 1.28.1\n');
  assert.throws(() => checkGoDirectives(root, '1.27'), /tools\/go\.mod: go 1\.28/);
});

test('go: Dockerfile senza digest o riferimento sparito da una copia → errore', () => {
  const root = repo();
  writeFileSync(join(root, 'scripts/editor.sh'), 'niente\n');
  assert.throws(() => alignMirrors(root, readDockerfile(root)), /scripts\/editor\.sh/);
  writeFileSync(join(root, 'Dockerfile'), 'FROM golang:1.27-alpine AS builder\n');
  assert.throws(() => readDockerfile(root), /golang/);
});

test('MIRRORS: i riferimenti esistono davvero nel repo', () => {
  const root = join(import.meta.dirname, '..', '..', '..');
  const v = readDockerfile(root);
  for (const m of MIRRORS) {
    const found = [...readFileSync(join(root, m.file), 'utf8').matchAll(m.re)].map((x) => x[2]);
    assert.ok(found.length > 0, `${m.file}: nessun riferimento`);
    assert.deepEqual([...new Set(found)], [v[m.kind]], `${m.file} disallineato dal Dockerfile`);
  }
});
