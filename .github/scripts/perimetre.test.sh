#!/usr/bin/env bash
# Run by the `perimetre` job before it trusts the script.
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
echo "perimetre: ok"
