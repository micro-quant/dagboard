#!/usr/bin/env python3
"""PreToolUse guard for agents in this repo; enforces the "Hard rules" in AGENTS.md.

Blocks cloud CLIs, git pushes other than ai-* branches on origin, force pushes,
history rewrites, git subtree, commits and new branches outside ai-*, edits to the
human-only files (AGENTS.md, CLAUDE.md, .github/ and .claude/), staging or committing
them in the project's working tree, new markdown other than README.md, and reads of
.env files. A change to a human-only file is made in a scratch worktree outside the
project and proposed as a patch in .agent-patches/ (its README.md). Deleting a branch on origin is allowed only for ai-* branches whose work is
already in aimain. Exit code 2 blocks the tool call and shows the reason to the agent.

AI_BRANCH is the pattern that rule 1 of AGENTS.md gives for branch names, and
test_guard.py checks that the two agree, and that HUMAN_ONLY is the pattern that
.github/scripts/ai-guard.sh checks pull requests with.

Shell writes such as `> file`, cp, mv, rm, tee and sed -i are checked by Claude Code
itself against the Edit deny rules in .claude/settings.json; the commit check here
catches the writes it can't see, such as those made by scripts.
"""
import json
import os
import re
import subprocess
import sys

AI_BRANCH = re.compile(r"^ai-(co|su|ul)-(f|b|t)[0-9]*(-[a-z0-9]+)+$")
# The human-only files, which a person changes (AGENTS.md, rule 3)
HUMAN_ONLY = re.compile(r"^(\.github|\.claude)/|(^|/)(AGENTS|CLAUDE)\.md$")
NO_READ = re.compile(r"(^|/)\.env(\.[^/]*)?$")
CLOUD_CLIS = {"gcloud", "gsutil", "bq", "kubectl", "helm", "skaffold", "minikube",
              "kind", "terraform", "tofu", "pulumi"}
SHELLS = {"bash", "sh", "zsh", "dash"}
# Commands that may run their input as commands, so a here-document fed to one is code
CODE_RUNNERS = SHELLS | {"eval", "source", ".", "su", "ssh", "parallel", "at", "batch"}
RESERVED_WORDS = {"!", "{", "do", "then", "else", "elif", "if", "while", "until"}
WRAPPERS = {"sudo", "env", "command", "exec", "nohup", "time", "nice", "timeout",
            "xargs", "stdbuf", "builtin"}
WRAPPER_VALUE_OPTS = {"-u", "-g", "-n", "-I", "-L", "-P", "-s", "-k", "-d", "--signal",
                      "--kill-after"}
# Shell reserved words that a command may follow, as in a loop body, an if branch, an if or
# while condition, a { } group or a negation. for, select and case aren't here: the word after
# them is a variable or a word to match, not a command. time is in WRAPPERS.
LEADING_RESERVED = {"!", "{", "do", "then", "else", "elif", "if", "while", "until"}
REWRITES = {"subtree", "filter-branch", "filter-repo", "replace"}
REDIRECT = re.compile(r"&>>?|[<>]&|<<<|<<-?|<>|>>|>\||[<>]")
COMMIT_VALUE_OPTS = {"--message", "--file", "--reuse-message", "--reedit-message", "--author",
                     "--date", "--template", "--fixup", "--squash", "--cleanup", "--trailer",
                     "--pathspec-from-file"}


class Blocked(Exception):
    pass


# --- shell parsing --------------------------------------------------------

def substitution_end(text, start, closer):
    """The index of the closer of the command substitution starting at text[start], or
    len(text) if it has none."""
    depth, j, quote, n = 1, start, None, len(text)
    while j < n:
        c = text[j]
        if quote:
            if c == quote:
                quote = None
            elif c == "\\" and quote == '"':
                j += 1
        elif c in "'\"":
            quote = c
        elif c == "\\":
            j += 1
        elif closer == ")" and c == "(":
            depth += 1
        elif c == closer:
            depth -= 1
            if depth == 0:
                break
        j += 1
    return min(j, n)


def body_substitutions(body):
    """The commands an unquoted here-document body runs: the shell expands its $(...)
    and backticks, though the rest of it is data."""
    commands, i = [], 0
    while i < len(body):
        if body[i] == "\\":
            i += 2
        elif body.startswith("$(", i) or body[i] == "`":
            start, closer = (i + 2, ")") if body[i] == "$" else (i + 1, "`")
            j = substitution_end(body, start, closer)
            commands.extend(split_commands(body[start:j], skip_heredocs=True))
            i = j + 1
        else:
            i += 1
    return commands


def split_commands(text, skip_heredocs=False):
    """Simple commands in a shell string, including those inside $(...) and backticks,
    as (words, redirection targets) pairs. Quotes are respected; this is not a full
    shell parser.

    With skip_heredocs, a here-document's body (<<WORD, <<'WORD', <<"WORD" or <<-WORD,
    up to the line that is exactly WORD) is data, not commands; only the $(...) and
    backticks of an unquoted body are. A body with no closing line is parsed as
    commands. Without it, body lines are parsed as commands too."""
    commands, words, targets, word = [], [], [], []
    in_word = redirecting = quoted = False
    heredoc_op, heredocs = None, []  # the << operator awaiting its word; bodies to skip
    i, n = 0, len(text)

    def end_word():
        nonlocal word, in_word, redirecting, quoted, heredoc_op
        if in_word:
            (targets if redirecting else words).append("".join(word))
            if redirecting and heredoc_op:
                heredocs.append(("".join(word), heredoc_op == "<<-", quoted))
            redirecting, heredoc_op = False, None
        word, in_word, quoted = [], False, False

    def end_command():
        nonlocal words, targets, redirecting, heredoc_op
        end_word()
        if words or targets:
            commands.append((words, targets))
        words, targets, redirecting, heredoc_op = [], [], False, None

    def substitution(start, closer):
        """Parse the command substitution starting at text[start]; return the end."""
        j = substitution_end(text, start, closer)
        commands.extend(split_commands(text[start:j], skip_heredocs))
        return j + 1

    def skip_bodies(start):
        """Skip the bodies of the here-documents whose line ended just before start;
        return where parsing goes on. A body with no closing line isn't skipped."""
        i = start
        for delimiter, strip_tabs, quoted_word in heredocs:
            j = i
            while j < n:
                eol = text.find("\n", j)
                eol = n if eol < 0 else eol
                line = text[j:eol]
                if (line.lstrip("\t") if strip_tabs else line) == delimiter:
                    break
                j = eol + 1
            else:
                break
            if not quoted_word:
                commands.extend(body_substitutions(text[i:j]))
            i = eol + 1
        heredocs.clear()
        return i

    quote = None
    while i < n:
        c = text[i]
        if quote == "'":
            if c == "'":
                quote = None
            else:
                word.append(c)
            i += 1
            continue
        if quote == '"':
            if c == '"':
                quote = None
                i += 1
            elif c == "\\" and i + 1 < n:
                word.append(text[i + 1])
                i += 2
            elif text.startswith("$(", i):
                in_word = True
                word.append("$(...)")
                i = substitution(i + 2, ")")
            elif c == "`":
                word.append("`...`")
                i = substitution(i + 1, "`")
            else:
                word.append(c)
                i += 1
            continue
        if c in "'\"":
            quote, in_word, quoted = c, True, True
            i += 1
        elif c == "\\" and i + 1 < n:
            if text[i + 1] != "\n":
                word.append(text[i + 1])
                in_word = quoted = True
            i += 2
        elif text.startswith("$(", i):
            in_word = True
            word.append("$(...)")
            i = substitution(i + 2, ")")
        elif c == "`":
            in_word = True
            word.append("`...`")
            i = substitution(i + 1, "`")
        elif c in "<>" or text.startswith("&>", i):
            if "".join(word).isdigit():
                word, in_word = [], False  # a file descriptor, as in 2>&1
            end_word()
            redirecting = True  # the next word is the target
            op = REDIRECT.match(text, i).group()
            if skip_heredocs and op in ("<<", "<<-"):
                heredoc_op = op  # the target is a here-document's delimiter
            i += len(op)
        elif c in ";&|()\n":
            end_command()
            i += 1
            if c == "\n" and heredocs:
                i = skip_bodies(i)
        elif c in " \t":
            end_word()
            i += 1
        elif c == "#" and not in_word:
            while i < n and text[i] != "\n":
                i += 1
        else:
            word.append(c)
            in_word = True
            i += 1
    end_command()
    return commands


def strip_prefixes(words):
    """Drop leading reserved words such as do, then and {, variable assignments and wrappers
    such as sudo, env, timeout and xargs, in any order, so what's left starts with the
    program that runs."""
    i = 0
    while i < len(words):
        w = words[i]
        if w in LEADING_RESERVED:
            i += 1
        elif w in ("function", "coproc"):
            # function NAME { ...; } and coproc NAME { ...; }: NAME isn't a command. A coproc
            # without a group runs the command after it, as in coproc CMD
            i += 1
            if i < len(words) and (w == "function" or words[i + 1:i + 2] == ["{"]):
                i += 1
        elif re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", w):
            i += 1
        elif os.path.basename(w) in WRAPPERS:
            i += 1
            while i < len(words) and (words[i].startswith("-")
                                      or re.match(r"^[0-9.]+[smhd]?$", words[i])):
                i += 2 if words[i] in WRAPPER_VALUE_OPTS else 1
        else:
            break
    return words[i:]


# --- rules -----------------------------------------------------------------

def git_run(cwd, *args, timeout=5):
    """The exit code and output of a git command; (1, "") if it can't run."""
    try:
        p = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True,
                           timeout=timeout)
        return p.returncode, p.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return 1, ""


def git_output(cwd, *args):
    return git_run(cwd, *args)[1]


def check_branch_name(name):
    if not AI_BRANCH.match(name):
        raise Blocked(f"branch '{name}' must be named as rule 1 of AGENTS.md says, matching "
                      f"{AI_BRANCH.pattern}")


def check_deletions(branches, cwd):
    """Agents may delete ai- branches on origin once their work is in aimain: the
    branch's tip on origin is in origin/aimain (a merge), or merging it would change
    nothing (a squash merge)."""
    names = [re.sub(r"^refs/heads/", "", b) for b in branches]
    if not names:
        raise Blocked("name the branches to delete in the command, so the guard can check "
                      "them (AGENTS.md, rule 2)")
    for name in names:
        if not AI_BRANCH.match(name):
            raise Blocked(f"agents may delete only ai- branches, not '{name}' "
                          "(AGENTS.md, rule 2)")
    code, out = git_run(cwd, "ls-remote", "--heads", "origin", *names, timeout=8)
    if code != 0:
        raise Blocked("couldn't reach origin to check that the branches are merged")
    tips = {}
    for line in out.splitlines():
        sha, _, ref = line.partition("\t")
        tips[ref[len("refs/heads/"):]] = sha
    aimain_tree = git_output(cwd, "rev-parse", "origin/aimain^{tree}")
    for name in names:
        tip = tips.get(name)
        if not tip:
            raise Blocked(f"'{name}' isn't on origin")
        if git_run(cwd, "merge-base", "--is-ancestor", tip, "origin/aimain")[0] == 0:
            continue
        code, merged = git_run(cwd, "merge-tree", "--write-tree", "origin/aimain", tip)
        if code == 0 and aimain_tree and merged.split("\n")[0] == aimain_tree:
            continue
        raise Blocked(f"'{name}' has work that isn't in origin/aimain (its tip on origin is "
                      f"{tip[:8]}). Run git fetch origin and try again; if it's still not "
                      "merged, leave the branch for a person (AGENTS.md, rule 2)")


def in_project(cwd):
    """Whether cwd is in the project's own working tree. Other repositories and other
    worktrees of this one, such as the scratch worktrees where agent patches are made
    (.agent-patches/README.md), aren't."""
    top = git_output(cwd, "rev-parse", "--show-toplevel")
    root = os.environ.get("CLAUDE_PROJECT_DIR") or top
    return bool(top) and os.path.realpath(top) == os.path.realpath(root)


def git_paths(cwd, *args):
    """The paths a git diff --name-only -z style command prints, relative to the repo root."""
    code, out = git_run(cwd, *args)
    return set(p for p in out.split("\0") if p) if code == 0 else set()


def check_human_only(paths, verb):
    for path in sorted(paths):
        if HUMAN_ONLY.search(path):
            raise Blocked(f"{verb} {path}, which is human-only. Leave it out, and propose the "
                          "change as a patch pull request instead (.agent-patches/README.md; "
                          "AGENTS.md, rule 3)")


def check_add(rest, cwd):
    """git add, checked with a dry run of the same command."""
    code, out = git_run(cwd, "-c", "core.quotepath=off", "add", "--dry-run", *rest)
    if code == 0:
        check_human_only(re.findall(r"^(?:add|remove) '(.*)'$", out, re.M), "this would stage")


def check_commit(rest, cwd):
    """Checks what git commit would record: the staged changes, or with pathspecs the
    changes under them (plus the staged ones with -i), and tracked changes with -a.
    During a merge, paths taken unchanged from the merged branch don't count."""
    opts, pathspecs, j = set(), [], 0
    while j < len(rest):
        a = rest[j]
        if a == "--":
            pathspecs += rest[j + 1:]
            break
        if a in COMMIT_VALUE_OPTS:
            j += 1
        elif a in ("--all", "--include"):
            opts.add("a" if a == "--all" else "i")
        elif re.match(r"^-[^-]", a):
            for k, c in enumerate(a[1:], 2):
                opts.add(c)
                if c in "mFCctuS":  # the rest of the word is the option's value...
                    if c in "mFCct" and k == len(a):
                        j += 1  # ...or the next word is
                    break
        elif not a.startswith("-"):
            pathspecs.append(a)
        j += 1
    paths = set()
    if pathspecs:
        paths = git_paths(cwd, "diff", "--name-only", "-z", "HEAD", "--", *pathspecs)
    if not pathspecs or "i" in opts:
        paths |= git_paths(cwd, "diff", "--cached", "--name-only", "-z")
    if "a" in opts:
        paths |= git_paths(cwd, "diff", "--name-only", "-z")
    if paths and git_run(cwd, "rev-parse", "-q", "--verify", "MERGE_HEAD")[0] == 0:
        paths &= (git_paths(cwd, "diff", "--cached", "--name-only", "-z", "MERGE_HEAD")
                  | git_paths(cwd, "diff", "--name-only", "-z", "MERGE_HEAD"))
    check_human_only(paths, "this commit would include")


def check_git(args, cwd, state, via_xargs=False):
    i = 0
    while i < len(args) and args[i].startswith("-"):
        if args[i] in ("-C", "-c", "--git-dir", "--work-tree", "--namespace") and i + 1 < len(args):
            if args[i] == "-C":
                cwd = os.path.join(cwd, args[i + 1])
            i += 2
        else:
            i += 1
    if i >= len(args):
        return
    sub, rest = args[i], args[i + 1:]
    flags = [a for a in rest if a.startswith("-")]
    plain = [a for a in rest if not a.startswith("-")]

    if sub in REWRITES:
        raise Blocked(f"git {sub} is for people only: history rewrites and subtrees aren't "
                      "agent tasks (AGENTS.md, rule 2)")

    if sub in ("checkout", "switch"):
        for flag in ("-b", "-B", "-c", "-C", "--create", "--force-create", "--orphan"):
            if flag in rest and rest.index(flag) + 1 < len(rest):
                name = rest[rest.index(flag) + 1]
                check_branch_name(name)
                state["branch"] = name
                return
        if plain and "--" not in rest:
            state["branch"] = plain[0]
        return

    if sub == "branch":
        if not flags or flags == ["-f"] or flags == ["--force"]:
            if plain:
                check_branch_name(plain[0])
        return

    if sub == "worktree" and rest[:1] == ["add"]:
        for flag in ("-b", "-B"):
            if flag in rest and rest.index(flag) + 1 < len(rest):
                check_branch_name(rest[rest.index(flag) + 1])
        return

    if sub in ("add", "stage") and in_project(cwd):
        check_add(rest, cwd)
        return

    if sub == "commit":
        branch = state.get("branch") or git_output(cwd, "rev-parse", "--abbrev-ref", "HEAD")
        if branch and branch != "HEAD" and not AI_BRANCH.match(branch):
            raise Blocked(f"you're on '{branch}': commit on a branch created from origin/aimain "
                          f"and named as rule 1 of AGENTS.md says, matching {AI_BRANCH.pattern}")
        if in_project(cwd):
            check_commit(rest, cwd)
        return

    if sub == "push":
        if via_xargs:
            raise Blocked("git push through xargs isn't allowed: xargs adds arguments the guard "
                          "can't check, so name the branches in the command (AGENTS.md, rule 2)")
        forcing = [f for f in flags if f in ("-f", "--force", "--mirror", "--all", "--tags",
                                             "--prune")
                   or f.startswith("--force-with-lease") or f == "--force-if-includes"]
        if forcing:
            raise Blocked(f"git push {forcing[0]} isn't allowed for agents (AGENTS.md, rule 2)")
        positional, skip = [], False
        for a in rest:
            if skip:
                skip = False
            elif a in ("-o", "--push-option", "--repo", "--receive-pack", "--exec"):
                skip = True
            elif not a.startswith("-"):
                positional.append(a)
        remote = positional[0] if positional else "origin"
        if remote != "origin":
            raise Blocked(f"push only to origin, not '{remote}' (AGENTS.md, rule 2)")
        refspecs = positional[1:]
        if "--delete" in flags or "-d" in flags:
            check_deletions(refspecs, cwd)
            return
        current = state.get("branch") or git_output(cwd, "rev-parse", "--abbrev-ref", "HEAD")
        targets, deletions = [], []
        for spec in refspecs or [current]:
            if spec.startswith("+"):
                raise Blocked("force pushes aren't allowed (AGENTS.md, rule 2)")
            if spec.startswith(":"):
                deletions.append(spec[1:])
                continue
            dst = spec.split(":", 1)[-1]
            dst = current if dst == "HEAD" else dst
            targets.append(re.sub(r"^refs/heads/", "", dst))
        for dst in targets:
            if dst in ("main", "aimain"):
                raise Blocked(f"never push to {dst}; open a PR into aimain from an ai- branch "
                              "(AGENTS.md, rule 1)")
            check_branch_name(dst)
        if deletions:
            check_deletions(deletions, cwd)


def check_gh(args):
    sub = args[:2]
    if sub[:1] in (["secret"], ["variable"], ["release"], ["ruleset"]) or \
            sub in (["pr", "merge"], ["repo", "delete"], ["repo", "edit"], ["repo", "rename"],
                    ["repo", "archive"], ["workflow", "run"], ["workflow", "enable"],
                    ["workflow", "disable"]):
        raise Blocked(f"gh {' '.join(sub)} is for maintainers: a person merges pull requests, "
                      "and changes the repo's settings, secrets and releases")
    if sub[:1] == ["api"]:
        method, endpoint = gh_api_request(args[1:])
        if method != "GET" and not gh_api_issue_or_pr_write(method, endpoint):
            raise Blocked("gh api writes only a repo's issues and pull requests: their comments, "
                          "labels, assignees and reviewers, never a merge, a file, a branch or a "
                          "setting")


# gh api's options that take a value, and those that send fields, which make the request a POST
GH_API_VALUE_OPTIONS = {"-X", "--method", "-H", "--header", "-f", "--raw-field", "-F", "--field",
                        "--input", "-q", "--jq", "-t", "--template", "--hostname", "--cache",
                        "-p", "--preview"}
GH_API_FIELD_OPTIONS = {"-f", "--raw-field", "-F", "--field", "--input"}


def gh_api_request(args):
    """The method and endpoint of a gh api call: GET unless -X says otherwise or fields are sent,
    as gh itself decides."""
    method, endpoint, fields, j = None, None, False, 0
    while j < len(args):
        a = args[j]
        name = a.split("=", 1)[0] if a.startswith("--") else a[:2] if a.startswith("-") else a
        if name in ("-X", "--method"):
            value = a.split("=", 1)[1] if "=" in a else a[2:] if len(a) > 2 and not a.startswith("--") \
                else (args[j + 1] if j + 1 < len(args) else "")
            method = value.upper()
        if name in GH_API_FIELD_OPTIONS:
            fields = True
        if a.startswith("-"):
            takes_value = name in GH_API_VALUE_OPTIONS
            inline = "=" in a if a.startswith("--") else len(a) > 2
            j += 2 if takes_value and not inline else 1
            continue
        if endpoint is None:
            endpoint = a
        j += 1
    return method or ("POST" if fields else "GET"), (endpoint or "")


# What an agent may write through GitHub's REST API, as gh pr create and gh issue do through
# GraphQL, which cloud sessions can't reach: a repo's issues and pull requests, their comments,
# labels, assignees and requested reviewers, and a pull request's draft state. Never a merge, a
# file (contents), a ref or branch, a workflow, a release, a webhook or a setting.
GH_API_WRITES = [
    ("POST", r"issues"),
    ("PATCH", r"issues/\d+"),
    ("POST", r"issues/\d+/comments"),
    ("PATCH", r"issues/comments/\d+"),
    ("POST", r"issues/\d+/labels"),
    ("DELETE", r"issues/\d+/labels/[^/]+"),
    ("POST", r"issues/\d+/assignees"),
    ("DELETE", r"issues/\d+/assignees"),
    ("POST", r"pulls"),
    ("PATCH", r"pulls/\d+"),
    ("POST", r"pulls/\d+/comments"),
    ("POST", r"pulls/\d+/requested_reviewers"),
    ("DELETE", r"pulls/\d+/requested_reviewers"),
    ("POST", r"pulls/\d+/ccr/(ready_for_review|convert_to_draft)"),
    ("POST", r"pulls/\d+/ccr/comments/\d+/(resolve|unresolve)"),
]


def gh_api_issue_or_pr_write(method, endpoint):
    path = endpoint.split("?", 1)[0].lstrip("/")
    path = re.sub(r"^https://api\.github\.com/", "", path)
    m = re.fullmatch(r"repos/[^/]+/[^/]+/(.+)", path)
    if not m:
        return False
    rest = m.group(1)
    return any(method == allowed and re.fullmatch(pattern, rest) for allowed, pattern in GH_API_WRITES)


def check_command(words, state):
    command = strip_prefixes(words)
    via_xargs = any(os.path.basename(w) == "xargs" for w in words[:len(words) - len(command)])
    words = command
    if not words:
        return
    cwd = state["cwd"]
    prog = os.path.basename(words[0])
    args = words[1:]
    if prog in CLOUD_CLIS:
        raise Blocked(f"{prog} is off-limits: agents never touch the cloud or a cluster from "
                      "this repo")
    if prog == "docker" and args[:1] in (["push"], ["login"]):
        raise Blocked(f"docker {args[0]} is off-limits for agents: they never publish an image or "
                      "sign in to a registry")
    if prog in SHELLS and "-c" in args and args.index("-c") + 1 < len(args):
        check_bash(args[args.index("-c") + 1], cwd, state)
    elif prog == "eval":
        check_bash(" ".join(args), cwd, state)
    elif prog == "git":
        check_git(args, cwd, state, via_xargs)
    elif prog == "gh":
        check_gh(args)
    elif prog == "cd" and args:
        state["cwd"] = os.path.join(cwd, args[0])


def runs_code(words):
    """Whether a command may run its input, such as a here-document, as commands: a shell or
    another of CODE_RUNNERS, a wrapper with no command (sudo -s), or a program the guard
    can't name because it comes from an expansion. Leading reserved words, as in
    do $line, are skipped."""
    while words and words[0] in RESERVED_WORDS:
        words = words[1:]
    command = strip_prefixes(words)
    if not command:
        return any(os.path.basename(w) in WRAPPERS for w in words)
    prog = command[0]
    return os.path.basename(prog) in CODE_RUNNERS or "$" in prog or "`" in prog


def check_bash(command, cwd, state=None):
    """Checks each command in a shell string. A here-document's body is data unless a command
    in the string may run it (runs_code), as in bash <<EOF or cat <<EOF | sh: then its lines
    are checked as commands."""
    state = {"cwd": cwd} if state is None else state
    commands = split_commands(command, skip_heredocs=True)
    if any(runs_code(words) for words, _ in commands):
        commands = split_commands(command)
    for words, _targets in commands:
        check_command(words, state)


def repo_path(path, cwd):
    """Path relative to the repo root, or None if outside it."""
    root = os.environ.get("CLAUDE_PROJECT_DIR") or git_output(cwd, "rev-parse", "--show-toplevel")
    if not root:
        return None
    full = os.path.realpath(os.path.join(cwd, path))
    root = os.path.realpath(root)
    if full != root and not full.startswith(root + os.sep):
        return None
    return os.path.relpath(full, root).replace(os.sep, "/")


def check_file(tool, path, cwd):
    rel = repo_path(path, cwd)
    if rel is None:
        return
    if tool in ("Read", "Grep", "Glob"):
        if NO_READ.search(rel):
            raise Blocked(f"{rel} may hold secrets; agents don't read it (AGENTS.md, rule 5)")
        return
    if HUMAN_ONLY.search(rel):
        raise Blocked(f"{rel} is human-only: make the change in a scratch worktree outside the "
                      "project and propose it as a patch pull request (.agent-patches/README.md; "
                      "AGENTS.md, rule 3)")
    full = os.path.join(cwd, path)
    if (re.search(r"\.(md|markdown|mdx)$", rel) and os.path.basename(rel) != "README.md"
            and not os.path.exists(full)):
        raise Blocked(f"new markdown file {rel}: plans, proposals and notes go in GitHub "
                      "issues; the only markdown you may add is README.md (AGENTS.md, rule 4)")


def main():
    data = json.load(sys.stdin)
    tool = data.get("tool_name", "")
    params = data.get("tool_input") or {}
    cwd = data.get("cwd") or os.getcwd()
    try:
        if tool == "Bash":
            check_bash(params.get("command", ""), cwd)
        elif tool in ("Edit", "Write", "MultiEdit", "NotebookEdit", "Read"):
            path = params.get("file_path") or params.get("notebook_path")
            if path:
                check_file(tool, path, cwd)
        elif tool in ("Grep", "Glob") and params.get("path"):
            check_file(tool, params["path"], cwd)
    except Blocked as e:
        print(f"Blocked by .claude/hooks/guard.py: {e}", file=sys.stderr)
        sys.exit(2)


if __name__ == "__main__":
    main()
