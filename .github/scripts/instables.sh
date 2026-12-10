#!/usr/bin/env bash
# Files each test that failed in an attempt of this run, end to end or unit, as an issue labelled `instable`, one per test, or comments on its open issue.
# Usage: instables.sh <attempt> <reason>. INSTABLES_GH replaces gh, for instables.test.sh.
set -euo pipefail
attempt=$1
reason=$2
gh=${INSTABLES_GH:-gh}
run="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"

# A job cut by its time limit ends cancelled, not failed.
jobs=$($gh api --paginate "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/attempts/$attempt/jobs" \
  --jq '.jobs[] | select((.name | startswith("e2e (") or . == "controles") and (.conclusion == "failure" or .conclusion == "cancelled")) | "\(.id) \(.conclusion) \(.name)"')
if [ -z "$jobs" ]; then
  echo "No failed test job in attempt $attempt."
  exit 0
fi

$gh label create instable --color D93F0B --description "Test instable" --force > /dev/null
open=$($gh issue list --label instable --state open --limit 500 --json number,title)
file() {
  local title=$1 note=$2 number url
  # GitHub caps a title at 256 characters; a checksum of the whole name keeps two long titles alike at their start apart.
  if [ ${#title} -gt 250 ]; then
    title="${title:0:238}… $(cksum <<< "$1" | cut -d' ' -f1)"
  fi
  number=$(jq -r --arg title "$title" 'map(select(.title == $title)) | first | .number // empty' <<< "$open")
  if [ -n "$number" ]; then
    $gh issue comment "$number" --body "$note"
  else
    url=$($gh issue create --title "$title" --label instable --body "$(printf '%s\n\n%s' \
      "Contexte : $note" \
      "Objectif : trouver la cause et rendre le test stable, sans relance automatique (docs/architecture/tests.md). Chaque nouvel échec de ce test s'ajoute ici en commentaire.")")
    open=$(jq --arg title "$title" --argjson number "${url##*/}" '. + [{number: $number, title: $title}]' <<< "$open")
  fi
}

while read -r id conclusion job; do
  note="$reason, job \`$job\` : $run (tentative $attempt)."
  if [[ $job == 'e2e ('* ]]; then
    # "e2e (webkit)": the engine names the artifact of the trace.
    engine=${job#e2e (}
    note="$note Sa trace, s'il y en a une, est dans l'artefact \`e2e-${engine%)}\` du run."
  fi
  # Playwright's github reporter leaves one failure annotation per test, titled "[project] › file:line:column › title".
  playwright=$($gh api --paginate "repos/$GITHUB_REPOSITORY/check-runs/$id/annotations" \
    --jq '.[] | select(.annotation_level == "failure" and (.title | test("^\\[[a-z-]+\\] › "))) | .title' \
    | sed -E 's/^\[[a-z-]+\] › ([^:]+):[0-9]+:[0-9]+ › /\1 › /')
  # Vitest's reporter writes one error command per test, "::error file=<absolute path>,title=[project] <path in the package> > <names>,line=…", which
  # the prefix pnpm puts before each line of a package keeps from becoming an annotation: read in the log, its file made relative to the repository.
  vitest=$($gh api "repos/$GITHUB_REPOSITORY/actions/jobs/$id/logs" \
    | { grep -oE '::error file=[^,]+,title=.*,line=[0-9]+,column=[0-9]+::' || true; } \
    | sed -nE 's#^::error file=/(home/runner/work|__w)/[^/]+/[^/]+/([^,]+),title=(\[[a-z-]+\] )?[^ ]+ > (.*),line=[0-9]+,column=[0-9]+::$#\2 › \4#p' \
    | sed 's/%2C/,/g; s/%3A/:/g; s/%0A/ /g; s/%0D//g; s/%25/%/g')
  tests=$(printf '%s\n%s' "$playwright" "$vitest" | sed '/^$/d' | sort -u)
  if [ -z "$tests" ]; then
    # A job cancelled by hand or by a newer push says nothing of its tests; one cut by its time limit does.
    messages=$($gh api --paginate "repos/$GITHUB_REPOSITORY/check-runs/$id/annotations" --jq '.[].message')
    if [ "$conclusion" = cancelled ] && [[ $messages != *'maximum execution time'* ]]; then
      continue
    fi
    # No test named: the job ran past its time limit, or failed outside a test (format, lint, types, coverage, a test file that does not load).
    file "Test instable : job $job, sans test nommé" "$note"
    continue
  fi
  while IFS= read -r test; do
    # One issue per test, both engines together; its file and title stay when lines above it move, its line does not.
    file "Test instable : $test" "$note"
  done <<< "$tests"
done <<< "$jobs"
