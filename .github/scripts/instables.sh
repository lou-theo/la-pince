#!/usr/bin/env bash
# Files each end-to-end test that failed in an attempt of this run as an issue labelled `instable`, one per test, or comments on its open issue.
# Usage: instables.sh <attempt> <reason>. INSTABLES_GH replaces gh, for instables.test.sh.
set -euo pipefail
attempt=$1
reason=$2
gh=${INSTABLES_GH:-gh}
run="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"

# A job cut by its time limit ends cancelled, not failed.
jobs=$($gh api --paginate "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/attempts/$attempt/jobs" \
  --jq '.jobs[] | select((.name | startswith("e2e (")) and (.conclusion == "failure" or .conclusion == "cancelled")) | "\(.id) \(.conclusion) \(.name)"')
if [ -z "$jobs" ]; then
  echo "No failed end-to-end job in attempt $attempt."
  exit 0
fi

$gh label create instable --color D93F0B --description "Test de bout en bout instable" --force > /dev/null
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
  # "e2e (webkit)": the engine names the artifact of the trace.
  engine=${job#e2e (}
  engine=${engine%)}
  note="$reason, sur $engine : $run (tentative $attempt). Sa trace, s'il y en a une, est dans l'artefact \`e2e-$engine\` du run."
  # Playwright's github reporter leaves one failure annotation per test, titled "[project] › file:line:column › title".
  tests=$($gh api --paginate "repos/$GITHUB_REPOSITORY/check-runs/$id/annotations" \
    --jq '.[] | select(.annotation_level == "failure" and (.title | test("^\\[[a-z-]+\\] › "))) | .title')
  if [ -z "$tests" ]; then
    # A job cancelled by hand or by a newer push says nothing of its tests; one cut by its time limit does.
    messages=$($gh api --paginate "repos/$GITHUB_REPOSITORY/check-runs/$id/annotations" --jq '.[].message')
    if [ "$conclusion" = cancelled ] && [[ $messages != *'maximum execution time'* ]]; then
      continue
    fi
    # No test named: the job ran past its time limit, or the app's tests in a browser, run first, failed.
    file "Test instable : job $job, sans test nommé" "$note"
    continue
  fi
  while IFS= read -r test; do
    # One issue per test, both engines together; its file and title stay when lines above it move, its line does not.
    file "Test instable : $(sed -E 's/^\[[a-z-]+\] › ([^:]+):[0-9]+:[0-9]+ › /\1 › /' <<< "$test")" "$note"
  done <<< "$tests"
done <<< "$jobs"
