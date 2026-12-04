# Agent patches

Agents don't edit the human-only files: `.github/`, `.claude/`, and any `AGENTS.md` or `CLAUDE.md` (AGENTS.md, rule 3).
When one of them needs to change, the change comes as its own pull request carrying a patch in this folder.
A person merges that pull request, and merging it approves the patch.
The `agent-patches` workflow then opens a pull request that applies the patch and deletes it, CI checks that pull request, and the merge manager merges it.
Beyond the merge, nobody runs a script, adds a label or uploads a file.

## Writing one

1. **Open a separate pull request** for the human-only change, even when a feature's pull request needs it: its own issue, a branch `ai-<area>-t<issue>-<slug>` from `origin/aimain`, and `Closes #N`.
   When a feature's pull request depends on it, say so in both; the human-only one merges first.
2. **Make the change in a scratch worktree** outside the repository, never in your checkout, and save its diff here:
   ```bash
   git worktree add --detach "$SCRATCH/agent-patch" origin/aimain
   # edit the files in $SCRATCH/agent-patch, then:
   git -C "$SCRATCH/agent-patch" add -A
   git -C "$SCRATCH/agent-patch" diff --cached --binary > .agent-patches/<slug>.patch
   git worktree remove --force "$SCRATCH/agent-patch"
   ```
   `git diff` keeps file modes, new files and deletions, and `--binary` keeps binary files.
   Workflow files go in the patch like any other file.
   Patches are applied in name order.
   Check that it applies: `git apply --check .agent-patches/<slug>.patch`.
3. **Commit only the patch**, push, and open the pull request into `aimain`, ready for review, with the area label and `ai:needs-human`.
   Say what the patch changes and why in the description.
   The merge manager leaves a pull request labelled `ai:needs-human` alone, so a person reviews and merges it, or removes the label to hand it back to the merge manager.

## What happens next

- When the pull request merges, the `agent-patches` workflow applies every patch in this folder to `aimain` in name order, and pushes the result, with the applied patches deleted, to the branch `ai-co-t-agent-patches-apply`.
  It opens a pull request from that branch, or updates the one already open.
- `ai-guard` lets that branch, and no other agent's branch, change the human-only files, and only when its change is exactly the patches it deletes, as `aimain` has them.
  CI checks it, and the merge manager merges it like any other agent's pull request.
- If GitHub never starts the workflow for the merge, its hourly run picks the patch up.
- A patch that no longer applies, for example because an earlier one changed the same lines, stays here, and the workflow comments on its pull request with the reason.
  Open a new pull request that deletes it and adds a patch made from the current `aimain`.
- If CI fails on the apply pull request, fix it the same way: a new pull request that deletes the patch at fault and adds a corrected one.
  Don't push to the apply branch, because every run resets it.
