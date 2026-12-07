#!/usr/bin/env bash
# The branch and content rules of AGENTS.md, for pull requests into main and aimain:
# - into main, only from aimain;
# - into aimain, an agent's branch (ai-...) is named as rule 1 says, and adds no markdown file but a
#   README.md, since proposals, plans and notes go in issues;
# - an agent's branch changes none of the human-only files that rule 3 names (.github/, .claude/,
#   AGENTS.md and CLAUDE.md), which an agent proposes as a patch in .agent-patches/ instead. The one
#   exception is the branch the agent-patches workflow applies merged patches on, and only when its
#   change is exactly those patches applied: merging a patch's pull request is a person's approval;
# - commits that an AI wrote or co-wrote are only on agents' branches.
# ai-guard.yml runs it on each pull request, and the merge manager again from aimain before it
# merges one, so a pull request that changes this file can't skip it.
# Inputs (env): BASE_REF, HEAD_REF, BASE_SHA, HEAD_SHA, from a checkout that has both commits.
# Exits 1 on a violation.
set -euo pipefail

# The branch names that rule 1 of AGENTS.md allows. Keep in step with merge-manager.sh.
AI_BRANCH='^ai-(co|su|ul)-(f|b|t)[0-9]*(-[a-z0-9]+)+$'
# The markdown files a branch may add: a README.md, and the agent files.
MD_ALLOWED='(^|/)(README|AGENTS|CLAUDE)\.md$|^\.claude/|^\.github/'
# The human-only files of rule 3. Keep in step with HUMAN_ONLY in .claude/hooks/guard.py.
HUMAN_ONLY='^(\.github|\.claude)/|(^|/)(AGENTS|CLAUDE)\.md$'
# The branch that agent-patches.yml applies merged patches on. Keep in step with its BRANCH.
APPLY_BRANCH=ai-co-t-agent-patches-apply

failures=()
fail() { failures+=("$1"); echo "::error::$1"; }
words() { tr '\n' ' ' | sed 's/ $//'; }

range="$BASE_SHA...$HEAD_SHA"

# Whether the head's tree is its merge base's with the agent patches that the branch deletes
# applied, in the workflow's name order, and deleted: the change that merging the patches approved.
# A patch is read as the merge base has it, so a branch can't change one and apply that instead.
applies_its_patches() {
  local base scratch p
  local -a patches
  base=$(git merge-base "$BASE_SHA" "$HEAD_SHA")
  mapfile -t patches < <(git diff --name-only --no-renames --diff-filter=D "$base" "$HEAD_SHA" -- .agent-patches |
    grep -E '^\.agent-patches/[^/]+\.patch$' | LC_ALL=C sort)
  [ ${#patches[@]} -gt 0 ] || return 1
  scratch=$(mktemp -d)
  local -x GIT_INDEX_FILE=$scratch/index
  git read-tree "$base" || { rm -rf "$scratch"; return 1; }
  for p in "${patches[@]}"; do
    if ! { git show "$base:$p" > "$scratch/patch" && git apply --cached "$scratch/patch" 2> /dev/null; }; then
      rm -rf "$scratch"
      return 1
    fi
  done
  git rm -q --cached -- "${patches[@]}" > /dev/null
  local tree
  tree=$(git write-tree)
  rm -rf "$scratch"
  [ "$tree" = "$(git rev-parse "$HEAD_SHA^{tree}")" ]
}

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
      human_only=$(git diff --name-only --no-renames "$range" | grep -E "$HUMAN_ONLY" || true)
      if [ -n "$human_only" ]; then
        if [ "$HEAD_REF" != "$APPLY_BRANCH" ]; then
          fail "Agent branches don't change the human-only files of rule 3 of AGENTS.md; propose the change as a patch in .agent-patches/, as its README.md says. Changed: $(words <<< "$human_only")"
        elif ! applies_its_patches; then
          fail "'$HEAD_REF' changes the human-only files ($(words <<< "$human_only")), but not by exactly the agent patches it deletes, as they are on aimain."
        fi
      fi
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
