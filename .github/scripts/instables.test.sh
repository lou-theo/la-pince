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
    answer "$(jq_of "$@")" '[{"annotation_level":"failure","title":""},{"annotation_level":"notice","title":"🎭 Playwright Run Summary"},{"annotation_level":"failure","title":"[webkit] › tests/a.spec.ts:18:1 › a tag renamed"},{"annotation_level":"failure","title":"[webkit] › tests/b.spec.ts:7:3 › an expense deleted"},{"annotation_level":"failure","path":"apps/app/src/a.browser.test.ts","title":"[chromium] src/a.browser.test.ts > reads a capture"}]' ;;
  *check-runs/2/annotations*)
    answer "$(jq_of "$@")" '[{"annotation_level":"failure","title":"[chromium-alone] › tests/a.spec.ts:20:1 › a tag renamed"}]' ;;
  *attempts/3/jobs*)
    answer "$(jq_of "$@")" '{"jobs":[{"id":5,"name":"e2e (webkit)","conclusion":"cancelled"},{"id":7,"name":"e2e (chromium)","conclusion":"cancelled"}]}' ;;
  *check-runs/5/annotations*)
    answer "$(jq_of "$@")" '[{"annotation_level":"failure","title":"","message":"The job has exceeded the maximum execution time of 20m0s"}]' ;;
  *check-runs/7/annotations*)
    answer "$(jq_of "$@")" '[{"annotation_level":"failure","title":"","message":"Canceling since a higher priority waiting request exists"}]' ;;
  *attempts/4/jobs*)
    answer "$(jq_of "$@")" '{"jobs":[{"id":6,"name":"e2e (webkit)","conclusion":"failure"}]}' ;;
  *check-runs/6/annotations*)
    long=$(printf 'a%.0s' $(seq 300))
    answer "$(jq_of "$@")" "[{\"annotation_level\":\"failure\",\"title\":\"[webkit] › tests/c.spec.ts:1:1 › ${long} one\"},{\"annotation_level\":\"failure\",\"title\":\"[webkit] › tests/c.spec.ts:9:1 › ${long} two\"}]" ;;
  *check-runs/3/annotations*)
    answer "$(jq_of "$@")" '[{"annotation_level":"failure","title":"","message":"Process completed with exit code 1."}]' ;;
  *actions/jobs/3/logs*)
    # As GitHub serves the log of a job: a time before each line, the prefix of pnpm before the line of a package.
    printf '%s\n' \
      '2026-12-10T02:55:27.1Z apps/app test:  FAIL   isolated  src/screens/E.test.tsx > the deletion > deletes it' \
      '2026-12-10T02:55:27.2Z apps/app test: ::error file=/home/runner/work/r/r/apps/app/src/screens/E.test.tsx,title=[isolated] src/screens/E.test.tsx > the deletion > deletes it%2C found in the picker,line=329,column=3::Error: Test timed out in 5000ms.%0A ❯ src/screens/E.test.tsx:329:3%0A' \
      '2026-12-10T02:55:27.3Z packages/core test: ::error file=/__w/r/r/packages/core/src/a.test.ts,title=src/a.test.ts > splits 100%25 to the cent,line=4,column=1::AssertionError' ;;
  *actions/jobs/6/logs*)
    echo 'HTTP 410: the log of this job has expired' >&2
    exit 1 ;;
  *actions/jobs/*/logs*) ;;
  *attempts/5/jobs*)
    answer "$(jq_of "$@")" '{"jobs":[{"id":1,"name":"e2e (webkit)","conclusion":"failure"},{"id":3,"name":"controles","conclusion":"failure"}]}' ;;
  *attempts/6/jobs*)
    answer "$(jq_of "$@")" '{"jobs":[{"id":11,"name":"e2e (webkit)","conclusion":"success"},{"id":13,"name":"controles","conclusion":"failure"}]}' ;;
  "label create"*) ;;
  "issue edit"*) echo "edit $*" >> "$GH_LOG" ;;
  "project view"*)
    [ "${GH_TOKEN-}" = kanban-token ] || { echo 'HTTP 401: Bad credentials' >&2; exit 1; }
    answer "$(jq_of "$@")" '{"id":"project-1"}' ;;
  "project field-list"*)
    answer "$(jq_of "$@")" '{"fields":[{"id":"f-title","name":"Title"},{"id":"f-status","name":"Status","options":[{"id":"o-cadrer","name":"À cadrer"},{"id":"o-faire","name":"À faire"}]}]}' ;;
  "project item-add"*)
    echo "add $* with $GH_TOKEN" >> "$GH_LOG"
    answer "$(jq_of "$@")" '{"id":"item-1"}' ;;
  "project item-edit"*) echo "move $* with $GH_TOKEN" >> "$GH_LOG" ;;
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
  GH_LOG="$dir/log" INSTABLES_GH="$dir/gh" GITHUB_SERVER_URL=https://github.com GITHUB_REPOSITORY=o/r GITHUB_RUN_ID=5 "$here/instables.sh" "$@" > /dev/null 2> "$dir/stderr"
}
fail() {
  echo "instables: $1"
  cat "$dir/log"
  exit 1
}

# A test failed on both engines, in any of their projects, gets one issue, created once then commented; a test with an open issue gets a comment;
# a unit test failed is read in the log of its job; other jobs are ignored.
run 1 'Échec sur main'
[ "$(grep -cE '^(create|comment) ' "$dir/log")" -eq 6 ] || fail 'six writes expected'
grep -q '^create issue create --title Test instable : tests/a.spec.ts › a tag renamed --label instable --body Contexte : Échec sur main, job `e2e (webkit)` : https://github.com/o/r/actions/runs/5 (tentative 1)' "$dir/log" || fail 'issue of a.spec.ts not created'
grep -q '^comment issue comment 9 --body Échec sur main, job `e2e (chromium)` : .* `e2e-chromium`' "$dir/log" || fail 'second engine not commented on the issue just created'
grep -q '^comment issue comment 7 --body Échec sur main, job `e2e (webkit)`' "$dir/log" || fail 'open issue of b.spec.ts not commented'
grep -q '^create issue create --title Test instable : apps/app/src/screens/E.test.tsx › the deletion > deletes it, found in the picker --label instable --body Contexte : Échec sur main, job `controles` : https://github.com/o/r/actions/runs/5 (tentative 1).$' "$dir/log" || fail 'issue of the unit test not created'
grep -q '^create issue create --title Test instable : packages/core/src/a.test.ts › splits 100% to the cent ' "$dir/log" || fail 'issue of a test of a package without projects not created'
grep -q '^create issue create --title Test instable : apps/app/src/a.browser.test.ts › reads a capture ' "$dir/log" || fail 'issue of a test of the app in a browser not created'
# With the kanban's token, each issue opened has the type Run and goes to « À cadrer »; without it, or with one refused, the type only.
[ "$(grep -c '^edit issue edit https://github.com/o/r/issues/9 --type Run' "$dir/log")" -eq 4 ] || fail 'type Run expected on each issue opened'
grep -q '^add ' "$dir/log" && fail 'kanban written without its token'
KANBAN_TOKEN=kanban-token KANBAN_OWNER=o KANBAN_PROJECT=2 run 1 'Échec sur main'
[ "$(grep -c '^add project item-add 2 --owner o --url https://github.com/o/r/issues/9 .* with kanban-token$' "$dir/log")" -eq 4 ] || fail 'each issue opened added to the kanban'
[ "$(grep -c '^move project item-edit --id item-1 --project-id project-1 --field-id f-status --single-select-option-id o-cadrer with kanban-token$' "$dir/log")" -eq 4 ] ||
  fail 'each issue added put in « À cadrer »'
KANBAN_TOKEN=expired KANBAN_OWNER=o KANBAN_PROJECT=2 run 1 'Échec sur main'
[ "$(grep -c '^create ' "$dir/log")" -eq 4 ] && ! grep -q '^add ' "$dir/log" || fail 'issues expected without the kanban when its token is refused'
# An attempt without a failed test job writes nothing.
run 2 'Réussi à la relance'
[ ! -s "$dir/log" ] || fail 'nothing expected'
# A job cut by its time limit, no test named, gets an issue of its own; one cancelled by a newer push gets none.
run 3 'Échec sur main'
[ "$(grep -cE '^(create|comment) ' "$dir/log")" -eq 1 ] || fail 'one write expected'
grep -q '^create issue create --title Test instable : job e2e (webkit), sans test nommé --label instable' "$dir/log" || fail 'issue of the job not created'
# On a PR, a job failing again at the re-run says nothing of its tests: only the one that passed is read.
run 5 'Échec sur une PR, réussi à la relance' 6
[ "$(grep -cE '^(create|comment) ' "$dir/log")" -eq 3 ] || fail 'three writes expected, the end-to-end job only'
grep -q 'E.test.tsx' "$dir/log" && fail 'a test of the job failing again filed'
# Two long titles alike over GitHub's limit stay two issues, the log of their job expired.
run 4 'Échec sur main'
[ "$(grep -c '^create ' "$dir/log")" -eq 2 ] || fail 'two issues expected'
echo "instables: ok"
