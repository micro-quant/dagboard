#!/bin/sh
# The cloud environment's stop hook counts a claude/... branch's commits against origin/main, so a
# session cut from aimain warns about commits aimain already has. Detach when nothing would be lost.
if [ -n "${CLAUDE_PROJECT_DIR:-}" ]; then
  branch=$(git -C "$CLAUDE_PROJECT_DIR" branch --show-current 2>/dev/null)
  case $branch in
    claude/*)
      if [ "$(git -C "$CLAUDE_PROJECT_DIR" rev-list HEAD --not --remotes --count 2>/dev/null)" = 0 ]; then
        git -C "$CLAUDE_PROJECT_DIR" checkout -q --detach
      fi ;;
  esac
fi
exit 0
