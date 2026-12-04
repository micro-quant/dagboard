@AGENTS.md

## Claude Code

- **Start from the repository root.** `.claude/settings.json`, with the permissions and the guard hook, only loads from the folder a session starts in.
- **Blocked actions.** `.claude/hooks/guard.py` blocks actions that break the hard rules and says which rule. Don't retry a blocked action another way; say what you needed instead.
- **Human-only files.** Make a change to one in a scratch worktree outside the repository, as [.agent-patches/README.md](.agent-patches/README.md) says: the guard doesn't check other worktrees, and blocks the change in yours.
- **GitHub:** use `gh`, or the GitHub MCP tools, for issues and pull requests.
