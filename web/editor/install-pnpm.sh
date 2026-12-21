#!/bin/sh
# Installa pnpm alla versione di `packageManager` (package.json, formato corepack
# `pnpm@X.Y.Z+sha512.<hex>`) verificando lo sha512 del pacchetto prima di installarlo:
# da Node 25 corepack non è più incluso, e `npm install -g pnpm@X` da solo non fissa
# l'hash. Usato dallo stage `editor` del Dockerfile e da scripts/editor.sh.
# Da lanciare nella cartella che contiene package.json.
set -eu
pm=$(node -p "require('./package.json').packageManager")
case "$pm" in
	pnpm@*+sha512.*) ;;
	*) echo "packageManager senza hash: atteso pnpm@X.Y.Z+sha512.<hex>, trovato $pm" >&2; exit 1 ;;
esac
ver=${pm#pnpm@}
ver=${ver%%+*}
want=${pm##*+sha512.}
tmp=$(mktemp -d)
npm pack --silent --pack-destination "$tmp" "pnpm@$ver" >/dev/null
echo "$want  $tmp/pnpm-$ver.tgz" | sha512sum -c -
npm install -g --no-fund --no-audit "$tmp/pnpm-$ver.tgz"
rm -rf "$tmp"
