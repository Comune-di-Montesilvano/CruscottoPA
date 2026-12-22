// Versioni già nel lockfile (name@version) come `minimumReleaseAgeExclude` per il refresh
// notturno (lockfile-refresh.yml, preso da ComunicaPA). pnpm verifica anche le voci già bloccate contro
// minimumReleaseAge: senza esclusioni, ogni versione entrata da meno di 30 giorni (Dependabot,
// autofix HIGH/CRITICAL a 48h) farebbe fallire il refresh. Escluse le versioni già su main,
// l'attesa vale solo per quelle che il refresh introduce; quelle bloccate restano il minimo,
// quindi nessun downgrade.
// Uso: node scripts/ci/lockfile-locked.mjs web/editor/pnpm-lock.yaml >> web/editor/pnpm-workspace.yaml (blocco YAML).
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Chiavi di `packages:` del lockfile v9 → name@version unici (senza suffissi peer). */
export function lockedVersions(text) {
  const out = new Set();
  let inPackages = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\S/.test(line)) { inPackages = line === 'packages:'; continue; }
    if (!inPackages) continue;
    const m = /^ {2}'?((?:@[^/@\s']+\/)?[^@\s'(]+)@([^('\s:]+)/.exec(line);
    if (m && !line.startsWith('   ')) out.add(`${m[1]}@${m[2]}`);
  }
  return [...out].sort();
}

export function excludeYaml(versions) {
  return ['minimumReleaseAgeExclude:', ...versions.map((v) => `  - '${v}'`)].join('\n') + '\n';
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.stdout.write(excludeYaml(lockedVersions(readFileSync(process.argv[2] ?? 'pnpm-lock.yaml', 'utf8'))));
}
