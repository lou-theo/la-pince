#!/usr/bin/env bash
# What a PR touches, from its changed files on stdin (one per line), as the outputs of the `perimetre` job:
# code: anything but text; tout: a file outside the packages, so every package may be affected; e2e: what the end to end runs.
set -euo pipefail
files=$(cat)
# Text only: Markdown anywhere and the docs folder, which Prettier and the line test of tools/docs check.
code=$(printf '%s\n' "$files" | grep -Ev '\.md$|^docs/' || true)
# Outside the packages: workspace, lockfile, lint and format configs, workflows.
racine=$(printf '%s\n' "$code" | grep -Ev '^(apps|packages|tools)/' || true)
# The app, the server, the core, the import that fills the groups, and the end to end itself.
e2e=$(printf '%s\n' "$code" | grep -E '^(apps|packages|tools/e2e|tools/import-tricount)/' || true)
flag() { [ -n "$1" ] && echo true || echo false; }
echo "code=$(flag "$code")"
echo "tout=$(flag "$racine")"
echo "e2e=$(flag "$e2e$racine")"
