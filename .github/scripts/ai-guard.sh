#!/usr/bin/env bash
# The branch and content rules of AGENTS.md, for pull requests into main and aimain:
# - into main, only from aimain;
# - into aimain, an agent's branch (ai-...) is named as rule 1 says, and adds no markdown file but a
#   README.md, since proposals, plans and notes go in issues;
# - commits that an AI wrote or co-wrote are only on agents' branches.
# The agent files that only people change (AGENTS.md, CLAUDE.md, .claude/ and .github/) aren't
# checked here: until the repo's cut-over, its refreshes from microQuant's monorepo, its source of
# truth, write them on an agent's branch, and the guard hook in .claude/ keeps sessions from editing
# them.
# ai-guard.yml runs it on each pull request, and the merge manager again from aimain before it
# merges one, so a pull request that changes this file can't skip it.
# Inputs (env): BASE_REF, HEAD_REF, BASE_SHA, HEAD_SHA, from a checkout that has both commits.
# Exits 1 on a violation.
set -euo pipefail

# The branch names that rule 1 of AGENTS.md allows. Keep in step with merge-manager.sh.
AI_BRANCH='^ai-(co|su|ul)-(f|b|t)[0-9]*(-[a-z0-9]+)+$'
# The markdown files a branch may add: a README.md, and the agent files.
MD_ALLOWED='(^|/)(README|AGENTS|CLAUDE)\.md$|^\.claude/|^\.github/'

failures=()
fail() { failures+=("$1"); echo "::error::$1"; }
words() { tr '\n' ' ' | sed 's/ $//'; }

range="$BASE_SHA...$HEAD_SHA"

# An AI's commits, by their author, committer or Co-authored-by trailer
ai_commits=$(git log --format='%H%x09%ae%x09%ce%x09%(trailers:key=Co-authored-by,valueonly,separator=%x2C)' \
  "$BASE_SHA..$HEAD_SHA" | awk -F'\t' 'tolower($2 $3 $4) ~ /noreply@anthropic\.com|claude\[bot\]/ {print substr($1, 1, 8)}')

case $BASE_REF in
  main)
    [ "$HEAD_REF" = aimain ] || fail "Pull requests into main come only from aimain (this one is from '$HEAD_REF')."
    ;;
  aimain)
    if [[ $HEAD_REF =~ $AI_BRANCH ]]; then
      new_md=$(git diff --name-only --diff-filter=AR "$range" | grep -E '\.(md|markdown|mdx)$' | grep -vE "$MD_ALLOWED" || true)
      [ -z "$new_md" ] || fail "Agent branches may only add README.md files; proposals, plans and notes go in issues. New: $(words <<< "$new_md")"
    elif [[ $HEAD_REF == ai-* ]]; then
      fail "Branch '$HEAD_REF' isn't named as rule 1 of AGENTS.md says (regex $AI_BRANCH)."
    elif [ -n "$ai_commits" ]; then
      fail "AI-authored commits ($(words <<< "$ai_commits")) must be on a branch named as rule 1 of AGENTS.md says (regex $AI_BRANCH), not '$HEAD_REF'."
    fi
    ;;
  *)
    echo "No rules for pull requests into '$BASE_REF'."
    ;;
esac

if [ ${#failures[@]} -gt 0 ]; then
  exit 1
fi
echo "ai-guard: ok ($BASE_REF <- $HEAD_REF)"
