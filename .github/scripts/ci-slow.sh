#!/usr/bin/env bash
# The slow suite's plan and report, run by .github/workflows/ci-slow.yml, one step at a time:
#   plan    prints, for $GITHUB_OUTPUT, whether this run tests anything (run), the commit it
#           compares with (base), the browsers of the app's tests (browsers, a JSON array), whether
#           it runs the app's tests tagged @daily (daily), the app's jobs (matrix, a browser and
#           shard each, for the job's strategy, and with Chromium, the built-in libraries' run's
#           shards) and ci-areas.sh's areas. On the hourly schedule, it
#           compares with the last green run, so a suite that failed runs again until it passes, and
#           it tests nothing when aimain hasn't moved since the last run that tested something. The
#           daily run and a manual run test everything. The hourly runs, and a pull request labelled
#           ci:full, test the app in Chromium only and leave Firefox, WebKit and the tests tagged
#           @daily to the daily one.
#   report  opens an issue labelled ci:slow-failure for each job of this run that failed, or
#           comments on the one already open for that job, naming the failing tests, the run and the
#           commits since the last green run, and closes the issue of each job that passed. A
#           browser's shards, and the built-in libraries' run's, count as one job, which failed when
#           one of them did, so its issue doesn't change with the shards.
# A run tested something when its gate job, ci-slow, ran, and is green when that job passed.
# Inputs (env): GH_TOKEN, GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_SERVER_URL,
# HEAD_SHA, and per step EVENT, SCHEDULE, DAILY, PR_BASE_SHA, BROWSERS (plan); BASE (report).
set -euo pipefail

WORKFLOW=ci-slow.yml
GATE=ci-slow
LABEL=ci:slow-failure
ALL_BROWSERS='chromium firefox webkit'

# The shards of a browser's tests, a job each, so that each stays well inside the job's 45 minutes.
# Playwright shards them by count, in order, and WebKit runs the slow flows slowest, so it has one
# more.
shards_of() {  # browser
  case $1 in
    webkit) echo 5 ;;
    *) echo 4 ;;
  esac
}

# The built-in libraries' run: the specs that open the default libraries' samples and bricks, in
# Chromium, on a release built with APP_DEFAULT_SOURCES=off, which has no default sources and runs
# their cases on the built-in libraries, while every other run tests the release with them. It
# runs wherever Chromium's tests do, as jobs of its own, so that a failure names it, and always
# without the tests tagged @daily. Their tests take about 25 minutes in Chromium, most of them
# samples.e2e.ts's, so two shards keep each job near the others.
BUILT_IN_SPECS='e2e/default-sources.e2e.ts e2e/samples.e2e.ts e2e/r-samples.e2e.ts e2e/library-note.e2e.ts'
BUILT_IN_SHARDS=2

repo() { echo "repos/$GITHUB_REPOSITORY"; }

# The heads of the last run on aimain that tested something and of the last green one, "-" for none.
last_runs() {
  local tested=- green=- id sha gate
  while read -r id sha; do
    gate=$(gh api "$(repo)/actions/runs/$id/jobs?per_page=100" --jq ".jobs[] | select(.name == \"$GATE\") | .conclusion")
    case $gate in
      success) [ "$tested" != - ] || tested=$sha; green=$sha; break ;;
      failure | cancelled) [ "$tested" != - ] || tested=$sha ;;
    esac
  done < <(gh api "$(repo)/actions/workflows/$WORKFLOW/runs?branch=aimain&status=completed&per_page=50" \
    --jq ".workflow_runs[] | select(.id != $GITHUB_RUN_ID) | select(.event == \"schedule\" or .event == \"workflow_dispatch\") | \"\(.id) \(.head_sha)\"")
  echo "$tested $green"
}

plan() {
  local base='' browsers=chromium tagged=true run=true tested green browser matrix='[]'
  case $EVENT in
    pull_request) base=$PR_BASE_SHA; tagged=false ;;
    workflow_dispatch) browsers=${BROWSERS:-$ALL_BROWSERS} ;;
    schedule)
      if [ "$SCHEDULE" = "$DAILY" ]; then
        browsers=$ALL_BROWSERS
      else
        tagged=false
        read -r tested green < <(last_runs)
        echo "Last run that tested something: $tested; last green run: $green" >&2
        [ "$tested" != "$HEAD_SHA" ] || run=false
        [ "$green" = - ] || base=$green
      fi
      ;;
    *) echo "::error::ci-slow.sh plan: no plan for $EVENT" >&2; exit 1 ;;
  esac
  echo "run=$run"
  echo "base=$base"
  # shellcheck disable=SC2086  # one browser per word
  echo "browsers=$(jq -nc '$ARGS.positional' --args $browsers)"
  echo "daily=$tagged"
  for browser in $browsers; do
    matrix=$(jq -c --arg browser "$browser" --argjson shards "$(shards_of "$browser")" \
      '. + [range(1; $shards + 1) | {browser: $browser, shard: tostring, shards: ($shards | tostring)}]' <<< "$matrix")
  done
  case " $browsers " in
    *" chromium "*)
      matrix=$(jq -c --arg specs "$BUILT_IN_SPECS" --argjson shards "$BUILT_IN_SHARDS" \
        '. + [range(1; $shards + 1) | {browser: "chromium", sources: "off", specs: $specs, shard: tostring, shards: ($shards | tostring)}]' <<< "$matrix")
      ;;
  esac
  echo "matrix={\"include\":$matrix}"
  if [ "$run" = true ]; then
    BASE_SHA=$base HEAD_SHA=$HEAD_SHA .github/scripts/ci-areas.sh
  else
    echo "aimain is at $HEAD_SHA, which the last run tested already" >&2
    # Every area off, so every job skips
    .github/scripts/ci-areas.sh | sed -E -e 's/=\[.*\]$/=[]/' -e 's/=true$/=false/'
  fi
}

# The failing tests a job's log names: Playwright's, Vitest's and pytest's, and the errors the
# runner annotated, without timestamps and colours, 40 lines at most. A job's log can take a moment
# to be readable once the job ends, so it tries three times, and says why when it can't. curl rather
# than gh api, which won't print a response with terminal escapes, as Playwright's colours are;
# curl -L doesn't send the token on to the log's storage.
failing_tests() {  # job id
  local log try
  for try in 1 2 3; do
    log=$(curl -sSfL -H "Authorization: Bearer $GH_TOKEN" \
      "${GITHUB_API_URL:-https://api.github.com}/$(repo)/actions/jobs/$1/logs" 2>&1) && break
    echo "::warning::Couldn't read the log of job $1, try $try: ${log:0:300}" >&2
    if [ "$try" = 3 ]; then
      echo "(couldn't read the job's log: ${log:0:200})"
      return
    fi
    sleep 20
  done
  sed -E -e 's/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z ?//' -e 's/\x1b\[[0-9;]*m//g' <<< "$log" |
    grep -E '^ *(✘|×) |^ *FAIL |^FAILED |^##\[error\]' |
    grep -v 'Process completed with exit code' | sed -E 's/^ +//' | awk '!seen[$0]++' | head -40 || true
}

open_issue() {  # title, body
  if ! gh issue create --repo "$GITHUB_REPOSITORY" --title "$1" --body "$2" --label "$LABEL" > /dev/null; then
    echo "::warning::Couldn't label the issue for $1; opening it without the label"
    gh issue create --repo "$GITHUB_REPOSITORY" --title "$1" --body "$2" > /dev/null
  fi
}

report() {
  local run_url="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID" range open
  if [ -n "${BASE:-}" ]; then
    range="[\`${BASE:0:12}...${HEAD_SHA:0:12}\`]($GITHUB_SERVER_URL/$GITHUB_REPOSITORY/compare/$BASE...$HEAD_SHA)"
  else
    range="every commit up to \`${HEAD_SHA:0:12}\`, since this run has no green run to compare with"
  fi
  gh label create "$LABEL" --repo "$GITHUB_REPOSITORY" --color B60205 \
    --description 'The slow suite (ci-slow.yml) fails on aimain' > /dev/null 2>&1 || true
  open=$(gh api "$(repo)/issues?labels=$LABEL&state=open&per_page=100" \
    --jq '.[] | select(.pull_request == null) | "\(.number)\t\(.title)"')

  local ids id conclusion name url title number tests body
  # One line a job, with a browser's shards as one: the ids of its failed jobs, or of all of them,
  # its worst conclusion, its name without the shard, and the first of those jobs' links.
  while IFS=$'\t' read -r ids conclusion name url; do
    title="ci-slow: $name fails on aimain"
    number=$(awk -F'\t' -v t="$title" '$2 == t { print $1; exit }' <<< "$open")
    case $conclusion in
      failure | cancelled | timed_out)
        tests=$(for id in $ids; do failing_tests "$id"; done | awk '!seen[$0]++' | head -40)
        [ -n "$tests" ] || tests="(none named in the log: see the job's log)"
        if [ -n "$number" ]; then
          body="Fails again at \`${HEAD_SHA:0:12}\` in [this run]($run_url) ([job]($url)). Commits since the last green run: $range."$'\n\n'"\`\`\`text"$'\n'"$tests"$'\n'"\`\`\`"
          gh issue comment "$number" --repo "$GITHUB_REPOSITORY" --body "$body" > /dev/null
          echo "#$number: $name fails again"
        else
          body="The slow suite ([ci-slow.yml]($GITHUB_SERVER_URL/$GITHUB_REPOSITORY/blob/aimain/.github/workflows/ci-slow.yml)) fails on aimain in **$name**."$'\n\n'
          body+="- Run: $run_url, with Playwright's report and results among its artifacts when the app's tests fail"$'\n'
          body+="- Job: $url"$'\n'
          body+="- Commits since the last green run, one of which broke it: $range"$'\n\n'
          body+="The failing tests, from the job's log:"$'\n\n'"\`\`\`text"$'\n'"$tests"$'\n'"\`\`\`"$'\n\n'
          body+="Fix it in a pull request into aimain: the job's steps in ci-slow.yml are the commands that run it locally. Each later run that fails the same way comments here, and the first one in which **$name** passes closes this issue."
          open_issue "$title" "$body"
          echo "Opened an issue: $title"
        fi
        ;;
      success)
        if [ -n "$number" ]; then
          gh issue comment "$number" --repo "$GITHUB_REPOSITORY" \
            --body "Passes again at \`${HEAD_SHA:0:12}\`, in [this run]($run_url). Closing." > /dev/null
          gh issue close "$number" --repo "$GITHUB_REPOSITORY" --reason completed > /dev/null
          echo "#$number: $name passes again, closed"
        fi
        ;;
    esac
  done < <(gh api "$(repo)/actions/runs/$GITHUB_RUN_ID/jobs?per_page=100" | jq -r --arg gate "$GATE" '
    [.jobs[] | select(.name != "plan" and .name != $gate and .name != "report")
      | .name |= sub(", shard [0-9]+/[0-9]+"; "")]
    | group_by(.name)[]
    | (map(select(.conclusion == "failure" or .conclusion == "cancelled" or .conclusion == "timed_out"))) as $failed
    | (if $failed != [] then $failed else . end) as $jobs
    | (if $failed != [] then $failed[0].conclusion
       elif all(.conclusion == "success") then "success"
       else ([.[].conclusion | select(. != "success")][0] // "") end) as $conclusion
    | "\([$jobs[].id | tostring] | join(" "))\t\($conclusion)\t\(.[0].name)\t\($jobs[0].html_url)"')
}

case ${1:-} in
  plan) plan ;;
  report) report ;;
  *) echo "Usage: $0 plan|report" >&2; exit 2 ;;
esac
