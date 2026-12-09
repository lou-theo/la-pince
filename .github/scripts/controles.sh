#!/usr/bin/env bash
# The checks of `pnpm verifier` that the changes since <base> can make fail: run by the `controles` job on a PR and by lefthook before a push.
# CONTROLES_FILES replaces the changed files and CONTROLES_DRY=1 prints the commands instead of running them, for perimetre.test.sh.
set -euo pipefail
base=$1
here=$(dirname "$0")
# Without renames, a file moved out of a package counts under its old path too.
files=${CONTROLES_FILES-$(git diff --no-renames --name-only "$base" HEAD)}
scope=$(printf '%s\n' "$files" | "$here/perimetre.sh")
code=$(printf '%s\n' "$scope" | sed -n 's/^code=//p')
tout=$(printf '%s\n' "$scope" | sed -n 's/^tout=//p')
run() {
  if [ "${CONTROLES_DRY-}" = 1 ]; then echo "$*"; else "$@"; fi
}
if [ "$tout" = true ]; then
  run pnpm verifier
elif [ "$code" = true ]; then
  # The root package is left out: a doc changed beside the code would select it, and its scripts run every package. Two tests always run, as
  # they read by path what no dependency declares: the lines of docs/ (tools/docs) and the Worker the import is checked against.
  run pnpm generate
  run pnpm format:check
  run pnpm lint
  run pnpm --filter "...[$base]" --filter '!la-pince' typecheck
  run pnpm --filter "...[$base]" --filter '!la-pince' --filter @la-pince/docs --filter @la-pince/import-tricount test
else
  # Text only: format, and the length of the lines of the architecture docs.
  run pnpm format:check
  run pnpm --filter @la-pince/docs test
fi
