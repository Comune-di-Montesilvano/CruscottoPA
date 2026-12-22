// Test di scripts/ci/lockfile-locked.mjs (job test di test.yml).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lockedVersions, excludeYaml } from '../lockfile-locked.mjs';

const LOCK = `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      foo:
        specifier: ^1.0.0
        version: 1.2.3

packages:

  '@scope/pkg@2.0.0':
    resolution: {integrity: sha512-x}

  foo@1.2.3:
    resolution: {integrity: sha512-y}
    engines: {node: '>=20'}

snapshots:

  '@scope/pkg@2.0.0(foo@1.2.3)':
    dependencies:
      foo: 1.2.3

  foo@1.2.3: {}
`;

test('lockedVersions: chiavi di packages, scope compresi, niente snapshots/peer', () => {
  assert.deepEqual(lockedVersions(LOCK), ['@scope/pkg@2.0.0', 'foo@1.2.3']);
});

test('excludeYaml: blocco minimumReleaseAgeExclude quotato', () => {
  assert.equal(excludeYaml(['@scope/pkg@2.0.0', 'foo@1.2.3']), "minimumReleaseAgeExclude:\n  - '@scope/pkg@2.0.0'\n  - 'foo@1.2.3'\n");
});
