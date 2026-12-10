#!/usr/bin/env bash
# Files each end-to-end test that failed in an attempt of this run as an issue labelled `instable`, one per test, or comments on its open issue.
# Usage: instables.sh <attempt> <reason>. INSTABLES_GH replaces gh, for instables.test.sh.
set -euo pipefail
attempt=$1
reason=$2
gh=${INSTABLES_GH:-gh}
run="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"

jobs=$($gh api --paginate "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/attempts/$attempt/jobs" \
  --jq '.jobs[] | select((.name | startswith("e2e")) and .conclusion == "failure") | .id')
# Playwright's github reporter leaves one failure annotation per test, titled "[engine] › file:line:column › title".
tests=$(for job in $jobs; do
  $gh api --paginate "repos/$GITHUB_REPOSITORY/check-runs/$job/annotations" \
    --jq '.[] | select(.annotation_level == "failure" and (.title | test("^\\[[a-z]+\\] › "))) | .title'
done)
if [ -z "$tests" ]; then
  echo "No failed end-to-end test in attempt $attempt."
  exit 0
fi

$gh label create instable --color D93F0B --description "Test de bout en bout instable" --force > /dev/null
open=$($gh issue list --label instable --state open --limit 500 --json number,title)
while IFS= read -r test; do
  engine=${test%%]*}
  engine=${engine#[}
  # One issue per test, both engines together; its file and title stay when lines above it move, its line does not.
  name=$(sed -E 's/^\[[a-z]+\] › ([^:]+):[0-9]+:[0-9]+ › /\1 › /' <<< "$test")
  title="Test instable : $name"
  title=${title:0:250}
  note="$reason, sur $engine : $run (tentative $attempt). Sa trace est dans l'artefact \`e2e-$engine\` du run."
  number=$(jq -r --arg title "$title" 'map(select(.title == $title)) | first | .number // empty' <<< "$open")
  if [ -n "$number" ]; then
    $gh issue comment "$number" --body "$note"
  else
    url=$($gh issue create --title "$title" --label instable --body "$(printf '%s\n\n%s' \
      "Contexte : $note" \
      "Objectif : trouver la cause et rendre le test stable, sans relance automatique (docs/architecture/tests.md). Chaque nouvel échec de ce test s'ajoute ici en commentaire.")")
    open=$(jq --arg title "$title" --argjson number "${url##*/}" '. + [{number: $number, title: $title}]' <<< "$open")
  fi
done <<< "$tests"
