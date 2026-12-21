// Applicazione delle correzioni Go scelte da chooseVersion: `go get modulo@versione` nel modulo
// (directory di goDirs) seguito da `go mod tidy`.
//  - GOTOOLCHAIN=local: mai scaricare un altro toolchain. Una versione che richiede un Go più
//    recente di quello dell'immagine fallisce qui (correzione non applicabile, finisce tra le
//    non correggibili); se richiede solo una direttiva `go` più alta (entro il Go
//    dell'immagine) `go get` la alza e il PR lo dice. Riga `toolchain` tolta: la versione di
//    build la decide il Dockerfile.
//  - Checksum database sempre attivo (GOSUMDB=sum.golang.org, niente GONOSUMDB/GOPRIVATE/
//    GOINSECURE/GOFLAGS=-insecure ereditati): integrità verificata, non provenienza (vedi
//    go-proxy.mjs).
//  - Le dipendenze nuove o alzate dalla versione scelta (MVS) sono quelle dichiarate nel suo
//    go.mod, già pubblicate quando è stata pubblicata lei: non più giovani dell'età minima.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { validVersion, escapeModulePath } from './go-proxy.mjs';

export function goEnv(base = process.env) {
  const env = { ...base, GOTOOLCHAIN: 'local', GOFLAGS: '-mod=mod', GOSUMDB: 'sum.golang.org', GOPROXY: 'https://proxy.golang.org' };
  for (const k of ['GONOSUMDB', 'GONOSUMCHECK', 'GONOPROXY', 'GOPRIVATE', 'GOINSECURE']) delete env[k];
  return env;
}

export function goGetArgs(fix) {
  escapeModulePath(fix.pkg);
  return ['get', `${fix.pkg}@${validVersion(fix.to)}`];
}

const GO_DIRECTIVE = /^go (\S+)\s*$/m;
export const goDirective = (text) => GO_DIRECTIVE.exec(text)?.[1] ?? null;

/**
 * Applica le correzioni ({ dir, pkg, to }) modulo per modulo. Una `go get` che fallisce lascia
 * go.mod/go.sum come prima e finisce in `failed` col motivo; `go mod tidy` fallito annulla
 * tutto il modulo. `run(cmd, args, { cwd, env })` iniettabile per i test.
 * @returns {{ applied: object[], failed: { pkg: string, dir: string, to: string, reason: string }[], directive: Record<string, {from: string, to: string}> }}
 */
export function applyGoFixes(fixes, { root = '.', run = (c, a, o) => execFileSync(c, a, { ...o, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' }) } = {}) {
  const applied = [], failed = [], directive = {};
  const env = goEnv();
  const dirs = [...new Set(fixes.map((f) => f.dir ?? '.'))];
  for (const dir of dirs) {
    const cwd = join(root, dir);
    const files = ['go.mod', 'go.sum'].map((f) => join(cwd, f));
    const snapshot = () => files.map((p) => (existsSync(p) ? readFileSync(p) : null));
    const restore = (s) => files.forEach((p, i) => { if (s[i] !== null) writeFileSync(p, s[i]); });
    const initial = snapshot();
    const before = goDirective(initial[0].toString());
    const ok = [];
    for (const f of fixes.filter((x) => (x.dir ?? '.') === dir)) {
      const s = snapshot();
      try {
        run('go', goGetArgs(f), { cwd, env });
        ok.push(f);
      } catch (e) {
        restore(s);
        failed.push({ pkg: f.pkg, dir, to: f.to, reason: `go get: ${firstLine(e)}` });
      }
    }
    if (!ok.length) continue;
    try {
      run('go', ['mod', 'tidy'], { cwd, env });
      run('go', ['mod', 'edit', '-toolchain=none'], { cwd, env });
    } catch (e) {
      restore(initial);
      for (const f of ok) failed.push({ pkg: f.pkg, dir, to: f.to, reason: `go mod tidy: ${firstLine(e)}` });
      continue;
    }
    const after = goDirective(readFileSync(files[0], 'utf8'));
    if (after !== before) directive[dir] = { from: before, to: after };
    applied.push(...ok.map((f) => ({ ...f, kind: 'go get' })));
  }
  return { applied, failed, directive };
}

function firstLine(e) {
  // Le righe di avanzamento (`go: downloading …`, `go: upgraded …`) non spiegano l'errore.
  const msg = String(e?.stderr || e?.message || e).trim().split('\n').map((l) => l.trim())
    .filter((l) => l && !/^go: (downloading|finding|upgraded|added|found) /.test(l));
  return (msg.find((l) => /requires go|error|invalid|not found|cannot|conflict/.test(l)) ?? msg[0] ?? 'errore').slice(0, 200);
}
