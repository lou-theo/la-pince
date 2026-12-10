#!/usr/bin/env bash
# Run by the `perimetre` job before it trusts instables.sh: a fake gh answers as GitHub does and records the writes.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cat > "$dir/gh" << 'EOF'
#!/usr/bin/env bash
# Applies --jq to a canned answer, as gh does.
answer() { jq -r "$1" <<< "$2"; }
jq_of() { while [ $# -gt 0 ]; do [ "$1" = --jq ] && { echo "$2"; return; }; shift; done; }
case "$*" in
  *attempts/1/jobs*)
    answer "$(jq_of "$@")" '{"jobs":[{"id":1,"name":"e2e (webkit)","conclusion":"failure"},{"id":2,"name":"e2e (chromium)","conclusion":"failure"},{"id":3,"name":"controles","conclusion":"failure"},{"id":4,"name":"e2e (chromium)","conclusion":"success"}]}' ;;
  *attempts/2/jobs*)
    answer "$(jq_of "$@")" '{"jobs":[{"id":4,"name":"e2e (webkit)","conclusion":"success"}]}' ;;
  *check-runs/1/annotations*)
    answer "$(jq_of "$@")" '[{"annotation_level":"failure","title":""},{"annotation_level":"notice","title":"🎭 Playwright Run Summary"},{"annotation_level":"failure","title":"[webkit] › tests/a.spec.ts:18:1 › a tag renamed"},{"annotation_level":"failure","title":"[webkit] › tests/b.spec.ts:7:3 › an expense deleted"}]' ;;
  *check-runs/2/annotations*)
    answer "$(jq_of "$@")" '[{"annotation_level":"failure","title":"[chromium] › tests/a.spec.ts:20:1 › a tag renamed"}]' ;;
  "label create"*) ;;
  "issue list"*) echo '[{"number":7,"title":"Test instable : tests/b.spec.ts › an expense deleted"}]' ;;
  "issue create"*)
    echo "create $*" >> "$GH_LOG"
    echo "https://github.com/o/r/issues/9" ;;
  "issue comment"*) echo "comment $*" >> "$GH_LOG" ;;
  *) echo "unexpected: $*" >&2; exit 1 ;;
esac
EOF
chmod +x "$dir/gh"
run() {
  : > "$dir/log"
  GH_LOG="$dir/log" INSTABLES_GH="$dir/gh" GITHUB_SERVER_URL=https://github.com GITHUB_REPOSITORY=o/r GITHUB_RUN_ID=5 "$here/instables.sh" "$1" "$2" > /dev/null
}
fail() {
  echo "instables: $1"
  cat "$dir/log"
  exit 1
}

# A test failed on both engines gets one issue, created once then commented; a test with an open issue gets a comment; other jobs are ignored.
run 1 'Échec sur main'
[ "$(grep -cE '^(create|comment) ' "$dir/log")" -eq 3 ] || fail 'three writes expected'
grep -q '^create issue create --title Test instable : tests/a.spec.ts › a tag renamed --label instable --body Contexte : Échec sur main, sur webkit : https://github.com/o/r/actions/runs/5 (tentative 1)' "$dir/log" || fail 'issue of a.spec.ts not created'
grep -q '^comment issue comment 9 --body Échec sur main, sur chromium' "$dir/log" || fail 'second engine not commented on the issue just created'
grep -q '^comment issue comment 7 --body Échec sur main, sur webkit' "$dir/log" || fail 'open issue of b.spec.ts not commented'
# An attempt without a failed end-to-end job writes nothing.
run 2 'Réussi à la relance'
[ ! -s "$dir/log" ] || fail 'nothing expected'
echo "instables: ok"
