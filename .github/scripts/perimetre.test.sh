#!/usr/bin/env bash
# Run by the `perimetre` job before it trusts perimetre.sh and controles.sh.
set -euo pipefail
here=$(dirname "$0")
check() {
  got=$(printf '%b' "$1" | "$here/perimetre.sh" | tr '\n' ' ')
  [ "$got" = "$2 " ] || { echo "perimetre: '$1' gives '$got', expected '$2'"; exit 1; }
}
check 'AGENTS.md\ndocs/decisions/x.md' 'code=false tout=false e2e=false'
check 'apps/app/README.md' 'code=false tout=false e2e=false'
check 'docs/cadrage/essais/a.mjs' 'code=false tout=false e2e=false'
check 'tools/captures/src/a.ts' 'code=true tout=false e2e=false'
check 'tools/docs/src/a.test.ts' 'code=true tout=false e2e=false'
check 'apps/server/src/a.ts\ndocs/architecture/a.md' 'code=true tout=false e2e=true'
check 'tools/import-tricount/src/a.ts' 'code=true tout=false e2e=true'
check 'tools/e2e/tests/a.spec.ts' 'code=true tout=false e2e=true'
check 'pnpm-lock.yaml' 'code=true tout=true e2e=true'
check 'eslint.config.js' 'code=true tout=true e2e=true'
check '.github/workflows/verifier.yml' 'code=true tout=true e2e=true'
# A file moved out of a package into the docs is listed under both paths (git diff --no-renames).
check 'apps/app/src/a.ts\ndocs/a.ts' 'code=true tout=false e2e=true'
# The checks run for a set of changed files.
plan() {
  got=$(CONTROLES_FILES="$(printf '%b' "$1")" CONTROLES_DRY=1 "$here/controles.sh" BASE | tr '\n' ';')
  [ "$got" = "$2" ] || { echo "controles: '$1' gives '$got', expected '$2'"; exit 1; }
}
plan 'docs/a.md' 'pnpm format:check;pnpm --filter @la-pince/docs test;'
plan 'apps/server/src/a.ts' "pnpm generate;pnpm format:check;pnpm lint;pnpm --filter ...[BASE] --filter !la-pince typecheck;pnpm --filter ...[BASE] --filter !la-pince --filter @la-pince/docs --filter @la-pince/import-tricount test;"
plan 'pnpm-lock.yaml\napps/app/src/a.ts' 'pnpm verifier;'
# Through git: a file moved out of a package into docs/ still selects the code checks, and a base git does not know stops the script.
repo=$(mktemp -d)
trap 'rm -rf "$repo"' EXIT
commit() { git -C "$repo" -c user.name=t -c user.email=t@t commit -qm "$1"; }
git -C "$repo" init -q
mkdir -p "$repo/packages/core" "$repo/docs"
echo a > "$repo/packages/core/a.ts"
echo a > "$repo/pnpm-lock.yaml"
git -C "$repo" add -A
commit a
git -C "$repo" mv packages/core/a.ts docs/a.ts
commit b
script=$(cd "$here" && pwd)/controles.sh
# A file outside the packages changed but not committed: the scope is that of the commits, which are what is pushed.
echo x > "$repo/pnpm-lock.yaml"
got=$(cd "$repo" && CONTROLES_DRY=1 "$script" HEAD^1 | head -1)
[ "$got" = 'pnpm generate' ] || { echo "controles: a file moved out of a package gives '$got'"; exit 1; }
if (cd "$repo" && CONTROLES_DRY=1 "$script" nope >/dev/null 2>&1); then echo 'controles: an unknown base does not stop it'; exit 1; fi
echo "perimetre: ok"
