#!/usr/bin/env bash
# The merge manager for agents' pull requests into aimain. Every run reconciles all open pull
# requests, so it doesn't matter which event started it:
#  1. Turns GitHub's auto-merge (squash) on for the ai- pull requests that pass the gates, and off
#     for those that don't. Other pull requests, such as people's, are never touched.
#  2. Merges the oldest eligible pull request that is already mergeable, in case auto-merge hasn't.
#     One merge per run: the push to aimain it causes starts the next run. A pull request that is
#     behind aimain isn't updated, because aimain doesn't require branches to be up to date, and
#     its CI tested it merged with aimain as aimain was then. But when the green checks it would
#     merge on started more than MAX_AGE_HOURS ago and aimain has moved since, it merges aimain
#     into the pull request instead, and the pull request merges once its checks pass again.
# The gates:
#  - its branch is named as rule 1 of AGENTS.md says (AI_BRANCH);
#  - its branch is this repo's, not a fork's: anyone can open a pull request from a fork, with any
#    branch name, so a person merges those;
#  - it isn't a draft;
#  - it has no ai:needs-human label, which says a person merges it;
#  - it has no pr:hold label, with which its author holds it until what its description names;
#  - ai-guard.sh passes, run here from aimain, so a pull request can't change or skip it;
#  - it isn't built on an older open pull request's branch: a squash would carry that one's code in
#    with its own;
#  - when the repo has a slow suite (SLOW_WORKFLOW) and the pull request is labelled SLOW_LABEL,
#    the suite's gate job (SLOW_CHECK) passed on its head: branch protection requires only the fast
#    checks, so auto-merge stays off until then. Without the workflow, the label changes nothing.
# Mergeability and the required checks are left to branch protection, and checked again here
# before a direct merge.
# Inputs (env): GH_TOKEN (the GitHub App's token), GITHUB_REPOSITORY, REQUIRED_CHECKS,
# MERGE_METHOD, MAX_AGE_HOURS, DRY_RUN. Run from a checkout of aimain with its full history; the
# pull requests' code is fetched for git to compare, never run.
set -euo pipefail

BASE=aimain
REQUIRED_CHECKS=${REQUIRED_CHECKS:-check}
MERGE_METHOD=${MERGE_METHOD:-squash}
MAX_AGE_HOURS=${MAX_AGE_HOURS:-3}
DRY_RUN=${DRY_RUN:-false}
GUARD=${GUARD:-.github/scripts/ai-guard.sh}
SLOW_WORKFLOW=${SLOW_WORKFLOW:-.github/workflows/ci-slow.yml}
SLOW_CHECK=${SLOW_CHECK:-ci-slow}
SLOW_LABEL=${SLOW_LABEL:-ci:full}
# The branch names that rule 1 of AGENTS.md allows. Keep in step with ai-guard.sh.
AI_BRANCH='^ai-(co|su|ul)-(f|b|t)[0-9]*(-[a-z0-9]+)+$'

log() { echo "$*"; }
warn() { echo "::warning::$*"; }
act() {
  if [ "$DRY_RUN" = true ]; then log "  dry run: $*"; return 0; fi
  "$@"
}

# shellcheck disable=SC2016  # $id etc. are GraphQL variables
enable_auto_merge() {  # node id, head sha
  gh api graphql -f id="$1" -f sha="$2" -f method="${MERGE_METHOD^^}" -f query='
    mutation($id: ID!, $sha: GitObjectID!, $method: PullRequestMergeMethod!) {
      enablePullRequestAutoMerge(input: {pullRequestId: $id, expectedHeadOid: $sha,
                                         mergeMethod: $method}) { clientMutationId } }' >/dev/null
}

# shellcheck disable=SC2016
disable_auto_merge() {  # node id
  gh api graphql -f id="$1" -f query='
    mutation($id: ID!) {
      disablePullRequestAutoMerge(input: {pullRequestId: $id}) { clientMutationId } }' >/dev/null
}

merge_now() {  # number, head sha
  gh api -X PUT "repos/$GITHUB_REPOSITORY/pulls/$1/merge" \
    -f sha="$2" -f merge_method="$MERGE_METHOD" >/dev/null
}

# Merges the base into the pull request's branch, as its "Update branch" button does.
update_branch() {  # number, head sha
  gh api -X PUT "repos/$GITHUB_REPOSITORY/pulls/$1/update-branch" \
    -f expected_head_sha="$2" >/dev/null
}

# success, failure or pending for the required checks on a commit. Missing counts as pending;
# skipped and neutral pass, as in branch protection.
checks_state() {  # sha
  local state=success name run
  for name in $REQUIRED_CHECKS; do
    run=$(gh api "repos/$GITHUB_REPOSITORY/commits/$1/check-runs?check_name=$name&filter=latest" \
      --jq '.check_runs | sort_by(.started_at) | last | "\(.status) \(.conclusion)"')
    case $run in
      "completed success" | "completed skipped" | "completed neutral") ;;
      completed*) echo failure; return ;;
      *) state=pending ;;
    esac
  done
  echo "$state"
}

# When the oldest of the required checks' latest runs on a commit started, in seconds since the
# epoch; 0 when there is none.
checks_started() {  # sha
  local oldest=0 name started
  for name in $REQUIRED_CHECKS; do
    started=$(gh api "repos/$GITHUB_REPOSITORY/commits/$1/check-runs?check_name=$name&filter=latest" \
      --jq '.check_runs | sort_by(.started_at) | last | .started_at // empty')
    [ -n "$started" ] || continue
    started=$(date -d "$started" +%s)
    if [ "$oldest" -eq 0 ] || [ "$started" -lt "$oldest" ]; then oldest=$started; fi
  done
  echo "$oldest"
}

# Whether a pull request's green checks are too old to merge on: they started more than
# MAX_AGE_HOURS ago, and aimain has moved since, so they tested it with an older aimain than it
# would merge into.
stale() {  # sha
  local started
  started=$(checks_started "$1")
  [ $(($(date +%s) - started)) -gt $((MAX_AGE_HOURS * 3600)) ] &&
    [ "$(git log -1 --format=%ct "origin/$BASE")" -gt "$started" ]
}

# success, failure or pending for the slow suite's gate job on a commit. The runs that skip it,
# such as those that other labels start, don't count.
slow_state() {  # sha
  gh api "repos/$GITHUB_REPOSITORY/commits/$1/check-runs?check_name=$SLOW_CHECK&filter=all" \
    --jq '[.check_runs[] | select(.conclusion != "skipped")] | sort_by(.started_at) | last |
      if . == null or .status != "completed" then "pending"
      elif .conclusion == "success" or .conclusion == "neutral" then "success" else "failure" end'
}

# A pull request's fields, tab-separated, in one call of jq: its labels come last, each between
# commas, so that has_label can match a whole name.
fields() {  # pr json, its fields
  jq -r "[$2, (\",\" + ([.labels[].name] | join(\",\")) + \",\")] | @tsv" <<< "$1"
}
has_label() {  # labels, label
  [[ $1 == *",$2,"* ]]
}

# Reasons a pull request may not be auto-merged, one per line; empty when it may.
blockers() {  # pr json
  local head number sha fork draft labels
  IFS=$'\t' read -r number head sha fork draft labels < \
    <(fields "$1" '.number, .headRefName, .headRefOid, .isCrossRepository, .isDraft')

  if [[ ! $head =~ $AI_BRANCH ]]; then
    echo "branch doesn't match $AI_BRANCH"
    return
  fi
  if [ "$fork" != false ]; then
    echo "from a fork, so a person merges it"
    return
  fi
  [ "$draft" = false ] || echo "draft"
  if has_label "$labels" ai:needs-human; then
    echo "labelled ai:needs-human, so a person merges it"
  fi
  if has_label "$labels" pr:hold; then
    echo "labelled pr:hold, held by its author"
  fi
  if [ -f "$SLOW_WORKFLOW" ] && has_label "$labels" "$SLOW_LABEL"; then
    case $(slow_state "$sha") in
      success) ;;
      failure) echo "labelled $SLOW_LABEL, and the slow suite ($SLOW_CHECK) fails" ;;
      *) echo "labelled $SLOW_LABEL, and the slow suite ($SLOW_CHECK) hasn't passed yet" ;;
    esac
  fi

  if ! git fetch -q --no-tags origin "+refs/pull/$number/head:refs/remotes/pull/$number" ||
     ! BASE_REF=$BASE HEAD_REF=$head BASE_SHA=$(git rev-parse "origin/$BASE") \
         HEAD_SHA=$sha "$GUARD" >/dev/null 2>&1; then
    echo "ai-guard fails"
  fi

  # Shared history that isn't on the base means this pull request carries an older open one's
  # commits. A shared commit counts only for the oldest open pull request that has it, so two built
  # on a third each wait for the third, not for each other.
  # --all: after both branches merge the base, one merge base can be on it and another not.
  local other shared
  local -a mbs older=()
  # shellcheck disable=SC2086  # one number per word
  for other in $(printf '%s\n' $open_prs | sort -n); do
    [ "$other" -lt "$number" ] || break
    git rev-parse -q --verify "refs/remotes/pull/$other" >/dev/null || continue
    mapfile -t mbs < <(git merge-base --all "refs/remotes/pull/$number" "refs/remotes/pull/$other" 2>/dev/null)
    if [ "${#mbs[@]}" -gt 0 ]; then
      shared=$(git rev-list -n 1 "${mbs[@]}" "^origin/$BASE" "${older[@]}" 2>/dev/null) || shared=
      [ -z "$shared" ] || echo "carries #$other's commits (merge #$other first)"
    fi
    older+=("^refs/remotes/pull/$other")
  done
}

git fetch -q --no-tags origin "+refs/heads/$BASE:refs/remotes/origin/$BASE"
# Every open pull request into the base, ai- or not, for the check that one isn't built on another.
open_prs=$(gh pr list --repo "$GITHUB_REPOSITORY" --base "$BASE" --state open --limit 200 \
  --json number --jq '.[].number')
# One fetch for all of them. GitHub sometimes never writes a new pull request's ref, and one missing
# ref fails the whole fetch, so then fetch each on its own and skip the missing ones: the
# shared-commit check skips a pull request without a ref, and blockers holds it as failing
# ai-guard. When none can be fetched, the fault is likely the fetch itself, so stop rather than
# hold every pull request.
# shellcheck disable=SC2046  # one refspec per pull request
if [ -n "$open_prs" ] && ! git fetch -q --no-tags origin \
     $(for n in $open_prs; do echo "+refs/pull/$n/head:refs/remotes/pull/$n"; done); then
  fetched=0
  for n in $open_prs; do
    if git fetch -q --no-tags origin "+refs/pull/$n/head:refs/remotes/pull/$n"; then
      fetched=$((fetched + 1))
    else
      warn "#$n: couldn't fetch refs/pull/$n/head, so it isn't merged this run"
    fi
  done
  if [ "$fetched" -eq 0 ]; then
    echo "::error::couldn't fetch any open pull request's ref"
    exit 1
  fi
fi
prs=$(gh pr list --repo "$GITHUB_REPOSITORY" --base "$BASE" --state open --limit 200 \
  --json number,id,headRefName,headRefOid,isCrossRepository,isDraft,labels,mergeStateStatus,autoMergeRequest \
  --jq 'map(select(.headRefName | startswith("ai-"))) | sort_by(.number) | .[]' |
  jq -c .)

# Pass 1: auto-merge on for eligible pull requests, off for the rest.
eligible=()
while IFS= read -r pr; do
  [ -n "$pr" ] || continue
  IFS=$'\t' read -r number id sha state auto _ < \
    <(fields "$pr" '.number, .id, .headRefOid, .mergeStateStatus, (.autoMergeRequest != null)')
  reasons=$(blockers "$pr")

  if [ -n "$reasons" ]; then
    log "#$number: not eligible: $(paste -sd ';' <<< "$reasons" | sed 's/;/; /g')"
    if [ "$auto" = true ]; then
      log "  turning auto-merge off"
      act disable_auto_merge "$id" || warn "#$number: couldn't turn auto-merge off"
    fi
    continue
  fi

  log "#$number: eligible ($state)"
  eligible+=("$pr")
  # GitHub refuses auto-merge on a pull request that is already mergeable; pass 2 merges those.
  case $state in
    CLEAN | HAS_HOOKS | UNSTABLE | DIRTY) ;;
    *)
      if [ "$auto" = false ]; then
        log "  turning auto-merge on"
        act enable_auto_merge "$id" "$sha" || warn "#$number: couldn't turn auto-merge on"
      fi
      ;;
  esac
done <<< "$prs"

# Pass 2: at most one merge, oldest pull request first.
for pr in "${eligible[@]}"; do
  IFS=$'\t' read -r number sha state _ < <(fields "$pr" '.number, .headRefOid, .mergeStateStatus')
  case $state in CLEAN | HAS_HOOKS | UNSTABLE) ;; *) continue ;; esac
  if [ "$(checks_state "$sha")" = success ]; then
    if stale "$sha"; then
      log "#$number: its green checks are over $MAX_AGE_HOURS h old, so merging $BASE into it first"
      act update_branch "$number" "$sha" ||
        warn "#$number: couldn't merge $BASE into it; its author merges it in"
      continue
    fi
    log "Merging #$number ($MERGE_METHOD)"
    if act merge_now "$number" "$sha"; then exit 0; fi
    warn "#$number: merge failed"
  fi
done

log "Nothing to merge"
