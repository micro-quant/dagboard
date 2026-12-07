"""Tests for guard.py. Run: python3 .claude/hooks/test_guard.py"""
import importlib.util
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
GUARD = os.path.join(HERE, "guard.py")
# The repo's AGENTS.md, whose rule 1 gives the pattern for branch names
AGENTS_MD = os.path.join(HERE, "..", "..", "AGENTS.md")
# The CI check of pull requests, which holds the same pattern for the human-only files
AI_GUARD = os.path.join(HERE, "..", "..", ".github", "scripts", "ai-guard.sh")
GIT_ENV = dict(os.environ, GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@e.x",
               GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@e.x")


def write(path, text="x\n"):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        f.write(text)


class GuardTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # A scratch repo on an ai- branch, with a main branch and a README, and a bare
        # origin holding aimain plus a merged, a squash-merged and an unmerged ai- branch
        cls.repo, origin = tempfile.mkdtemp(), tempfile.mkdtemp()

        def git(*args, cwd=cls.repo):
            subprocess.run(["git", *args], cwd=cwd, check=True, env=GIT_ENV)

        def commit_file(name):
            with open(os.path.join(cls.repo, name), "w") as f:
                f.write(name + "\n")
            git("add", name)
            git("commit", "-q", "-m", name)

        git("init", "-q", "--bare", origin, cwd=origin)
        for args in (["init", "-q", "-b", "main"], ["commit", "-q", "--allow-empty", "-m", "x"],
                     ["remote", "add", "origin", origin], ["branch", "ai-ul-t2-merged"],
                     ["switch", "-q", "-c", "ai-ul-t4-squashed"]):
            git(*args)
        commit_file("squashed.txt")
        git("switch", "-q", "-c", "aimain", "main")
        commit_file("squashed.txt")
        git("switch", "-q", "-c", "ai-ul-t1-test", "main")
        commit_file("unmerged.txt")
        git("push", "-q", "origin", "aimain", "ai-ul-t2-merged", "ai-ul-t4-squashed",
            "ai-ul-t1-test:ai-ul-t3-unmerged")
        git("fetch", "-q", "origin")
        with open(os.path.join(cls.repo, "README.md"), "w") as f:
            f.write("x\n")

    def run_guard(self, tool, repo=None, **tool_input):
        repo = repo or self.repo
        data = {"tool_name": tool, "tool_input": tool_input, "cwd": repo}
        env = dict(os.environ, CLAUDE_PROJECT_DIR=repo)
        p = subprocess.run([sys.executable, GUARD], input=json.dumps(data), text=True,
                           capture_output=True, env=env)
        return p.returncode, p.stderr

    def assertBlocked(self, tool, repo=None, **tool_input):
        code, err = self.run_guard(tool, repo, **tool_input)
        self.assertEqual(code, 2, f"expected a block for {tool_input}")
        self.assertIn("Blocked", err)

    def assertAllowed(self, tool, repo=None, **tool_input):
        code, err = self.run_guard(tool, repo, **tool_input)
        self.assertEqual(code, 0, f"unexpected block for {tool_input}: {err}")

    def test_branch_rule_is_the_one_agents_md_gives(self):
        with open(AGENTS_MD) as f:
            stated = re.findall(r"Regex: `([^`]+)`", f.read())
        self.assertEqual(len(stated), 1, "AGENTS.md should give one regex for branch names")
        spec = importlib.util.spec_from_file_location("guard", GUARD)
        guard = importlib.util.module_from_spec(spec)
        sys.dont_write_bytecode, before = True, sys.dont_write_bytecode  # no __pycache__ here
        try:
            spec.loader.exec_module(guard)
        finally:
            sys.dont_write_bytecode = before
        self.assertEqual(guard.AI_BRANCH.pattern, stated[0])
        # Each area's branch is allowed where AGENTS.md's pattern allows it, and only there
        rule = re.compile(stated[0])
        for area in ["co", "su", "ul", "mu", "xx"]:
            name = f"ai-{area}-t1-x"
            if rule.match(name):
                self.assertAllowed("Bash", command=f"git switch -c {name} origin/aimain")
                self.assertAllowed("Bash", command=f"git push -u origin {name}")
            else:
                self.assertBlocked("Bash", command=f"git switch -c {name} origin/aimain")
                self.assertBlocked("Bash", command=f"git push -u origin {name}")

    def test_human_only_files_are_the_ones_ai_guard_checks(self):
        with open(AI_GUARD) as f:
            stated = re.findall(r"^HUMAN_ONLY='([^']+)'$", f.read(), re.M)
        self.assertEqual(len(stated), 1, "ai-guard.sh should give one HUMAN_ONLY pattern")
        spec = importlib.util.spec_from_file_location("guard", GUARD)
        guard = importlib.util.module_from_spec(spec)
        sys.dont_write_bytecode, before = True, sys.dont_write_bytecode  # no __pycache__ here
        try:
            spec.loader.exec_module(guard)
        finally:
            sys.dont_write_bytecode = before
        self.assertEqual(guard.HUMAN_ONLY.pattern, stated[0])

    def test_cloud_clis(self):
        for cmd in ["gcloud auth list", "cd x && gsutil ls gs://b", "sudo kubectl get pods",
                    "FOO=1 timeout 30 skaffold dev", 'bash -c "terraform apply"',
                    'echo "$(gcloud auth print-access-token)"', "x=`bq ls`",
                    "ls | xargs -n1 kubectl apply -f", "docker push gcr.io/x/y",
                    "env -i PATH=/bin minikube start", "sudo -u root gcloud info"]:
            self.assertBlocked("Bash", command=cmd)
        for cmd in ["grep -rn gcloud src", "git log --grep=kubectl",
                    'git commit -m "mention gcloud and kubectl"', "echo kind of", "docker compose up",
                    "npm test"]:
            self.assertAllowed("Bash", command=cmd)

    def test_heredocs(self):
        # A here-document's body is data: writing a line that starts with a cloud CLI's name
        # runs nothing
        for cmd in ["cat > f.py <<'EOF'\nkind = 'cluster'\nhelm = None\nEOF",
                    "python3 - <<'EOF'\nkind = 1\nprint(kind)\nEOF\n",
                    'cat <<"EOF" | tee f.txt\nkubectl apply -f x\nEOF',
                    "cat <<\\EOF > f.txt\nbq ls\nEOF\necho done",
                    "cat <<-EOF > f.txt\n\tterraform apply\n\tEOF\necho done",
                    "cat <<EOF\nkind = $(echo x) `date`\nEOF",
                    "cat <<A <<B\ngcloud\nA\nhelm\nB\n",
                    "python3 - <<'EOF' && python3 f.py\nkind = 1\nEOF",
                    'git commit -m "$(cat <<\'EOF\'\nkind of fix\nEOF\n)"']:
            self.assertAllowed("Bash", command=cmd)
        # A body fed to something that runs it is commands, an unquoted body's substitutions
        # run, the lines after the body are commands, and a body with no closing line is
        # checked as commands
        for cmd in ["bash <<'EOF'\nkubectl get pods\nEOF", "sh <<EOF\ngcloud auth list\nEOF",
                    "bash -s <<EOF\nhelm list\nEOF", "sudo -s <<EOF\nminikube start\nEOF",
                    "cat <<'EOF' | bash\ngcloud auth list\nEOF",
                    "cat <<'EOF' |\ngcloud auth list\nEOF\nsh",
                    "while read -r c; do $c; done <<'EOF'\ngcloud auth list\nEOF",
                    "while read -r c; do eval \"$c\"; done <<'EOF'\ngcloud auth list\nEOF",
                    "cat <<EOF\n$(gcloud auth print-access-token)\nEOF",
                    "cat <<EOF\nx `bq ls`\nEOF",
                    "cat <<EOF\ntext\nEOF\ngcloud auth list",
                    "cat <<'EOF' > f\ntext\nEOF\necho ok; kubectl get pods",
                    "cat <<EOF\ngcloud auth list\n",
                    "cat <<EOF\n\tEOF\nkind create cluster\n",
                    "cat <<EOF\nEOF \ngcloud auth list"]:
            self.assertBlocked("Bash", command=cmd)
        # Here-strings are unchanged
        self.assertAllowed("Bash", command="cat <<< 'kind = 1'")
        self.assertBlocked("Bash", command="cat <<< x\ngcloud auth list")

    def test_git_push(self):
        for cmd in ["git push origin main", "git push origin aimain", "git push origin HEAD:main",
                    "git push --force origin ai-ul-t1-test", "git push -f",
                    "git push --force-with-lease origin ai-ul-t1-test", "git push origin +ai-ul-t1-test",
                    "git push upstream ai-ul-t1-test",
                    "git push origin feature/x", "git push origin claude/wizardly-x",
                    "git -C . push origin main", "git push --mirror", "git push --tags"]:
            self.assertBlocked("Bash", command=cmd)
        for cmd in ["git push", "git push -u origin ai-ul-t1-test", "git push origin HEAD",
                    "git push origin ai-ul-f12-sum-ttl:ai-ul-f12-sum-ttl",
                    "git push --set-upstream origin HEAD"]:
            self.assertAllowed("Bash", command=cmd)

    def test_git_push_delete(self):
        # Only ai- branches whose work is already in origin/aimain may be deleted
        for cmd in ["git push origin --delete ai-ul-t2-merged", "git push -d origin ai-ul-t2-merged",
                    "git push origin :ai-ul-t2-merged",
                    "git push origin --delete refs/heads/ai-ul-t2-merged",
                    "git push origin --delete ai-ul-t4-squashed",
                    "git push origin --delete ai-ul-t2-merged ai-ul-t4-squashed"]:
            self.assertAllowed("Bash", command=cmd)
        for cmd in ["git push origin --delete ai-ul-t3-unmerged",
                    "git push origin :ai-ul-t3-unmerged",
                    "git push origin --delete ai-ul-t2-merged ai-ul-t3-unmerged",
                    "git push origin ai-ul-t1-test :ai-ul-t3-unmerged",
                    "git push origin --delete aimain", "git push origin :main",
                    "git push origin --delete feature/x", "git push origin --delete ai-ul-t9-missing",
                    "git push upstream --delete ai-ul-t2-merged", "git push --prune origin",
                    "git push --force origin --delete ai-ul-t2-merged",
                    # names the guard can't see: none at all, or added later by xargs
                    "git push origin --delete", "git push origin --delete $(cat branches)",
                    "cat branches | xargs git push origin --delete",
                    "echo main | xargs git push origin"]:
            self.assertBlocked("Bash", command=cmd)

    def test_redirections(self):
        # Redirections aren't refspecs, but their targets are still checked
        for cmd in ["git push -u origin HEAD 2>&1 | tail -3", "git push origin ai-ul-t1-x >/dev/null",
                    "git push origin HEAD &> /tmp/push.log", "git push 2>>/tmp/err < /dev/null",
                    "git push origin ai-ul-t1-test>/tmp/out 2>&1", "x=$(git push 2>&1)"]:
            self.assertAllowed("Bash", command=cmd)
        for cmd in ["git push origin main 2>&1", "git push origin aimain >/dev/null",
                    "git push origin feature/x 2>/dev/null | tail -3", "x=$(git push origin main 2>&1)"]:
            self.assertBlocked("Bash", command=cmd)

    def test_git_branches_and_commits(self):
        for cmd in ["git subtree pull --prefix=lib upstream main", "git filter-branch -- --all",
                    "git filter-repo --path x", "git checkout -b feature/x",
                    "git switch -c claude/x", "git branch tmp", "git worktree add -b wip ../w",
                    "git checkout main && git commit -m x", "git switch main; git commit -am x",
                    "git checkout aimain && git commit -m x", "git switch -c ai-mu-f1-x"]:
            self.assertBlocked("Bash", command=cmd)
        for cmd in ["git commit -m x", "git switch -c ai-ul-f142-pyodide-pool origin/aimain",
                    "git switch -c ai-ul-t2-agent-controls && git commit -m x",
                    "git checkout -- README.md && git commit -m x", "git branch -D old",
                    "git checkout main", "git fetch origin", "git log --oneline"]:
            self.assertAllowed("Bash", command=cmd)

    def test_gh(self):
        for cmd in ["gh pr merge 3", "gh secret set X", "gh api -X DELETE repos/o/r",
                    "gh repo delete o/r", "gh release create v1"]:
            self.assertBlocked("Bash", command=cmd)
        for cmd in ["gh pr create --base aimain --title t --body b", "gh issue list",
                    "gh api repos/o/r/pulls"]:
            self.assertAllowed("Bash", command=cmd)

    def test_gh_api_writes_only_issues_and_pull_requests(self):
        # What gh pr create and gh issue do, through REST, which cloud sessions can reach
        for cmd in ["gh api repos/o/r/issues -f title=t -f body=b",
                    "gh api -X POST repos/o/r/issues/5/comments -f body=b",
                    "gh api --method PATCH repos/o/r/issues/5 -f state=closed",
                    "gh api repos/o/r/issues/5/labels -f 'labels[]=SU'",
                    "gh api -X DELETE repos/o/r/issues/5/labels/ai:in-progress",
                    "gh api -X POST repos/o/r/issues/5/assignees -f 'assignees[]=me'",
                    "gh api -X DELETE repos/o/r/issues/5/assignees -f 'assignees[]=me'",
                    "gh api repos/o/r/pulls -f head=ai-ul-t1-x -f base=aimain -f title=t",
                    "gh api -X PATCH repos/o/r/pulls/7 -f body=b",
                    "gh api -X POST repos/o/r/pulls/7/ccr/ready_for_review",
                    "gh api repos/o/r/issues -F title=t --input body.json",
                    "gh api /repos/o/r/issues -f title=t"]:
            self.assertAllowed("Bash", command=cmd)
        # Never a merge, a file, a ref, a branch, a workflow, a release or a setting, and a field
        # alone makes the request a POST
        for cmd in ["gh api -X PUT repos/o/r/pulls/7/merge",
                    "gh api repos/o/r/pulls/7/merge -f merge_method=squash",
                    "gh api -X PUT repos/o/r/contents/README.md -f message=m -f content=x",
                    "gh api repos/o/r/git/refs -f ref=refs/heads/main -f sha=abc",
                    "gh api -X PATCH repos/o/r/git/refs/heads/main -f sha=abc",
                    "gh api -X PUT repos/o/r/branches/main/protection",
                    "gh api repos/o/r/actions/workflows/ci.yml/dispatches -f ref=aimain",
                    "gh api repos/o/r/releases -f tag_name=v1",
                    "gh api -X PATCH repos/o/r -f default_branch=x",
                    "gh api -X DELETE repos/o/r/issues/5",
                    "gh api repos/o/r/hooks -f name=web",
                    "gh api graphql -f query=q"]:
            self.assertBlocked("Bash", command=cmd)

    def test_reserved_words(self):
        # A command after a shell reserved word, or in a compound command's condition, is
        # checked by every rule. CMD in each form is replaced by the command under test.
        forms = {
            "do": "for x in a b; do CMD; done",
            "do, on its own line": "while true\ndo\n  CMD\ndone",
            "then": "if true; then CMD; fi",
            "else": "if false; then echo no; else CMD; fi",
            "elif body": "if false; then :; elif true; then CMD; fi",
            "negation": "! CMD",
            "time": "time CMD",
            "time -p": "time -p CMD",
            "time and negation": "time -p ! CMD",
            "group": "{ CMD; }",
            "group without a space before the brace": "{ CMD;}",
            "subshell": "( CMD )",
            "subshell without spaces": "(CMD)",
            "case pattern": "case $x in a) CMD ;; esac",
            "case pattern in parentheses": "case $x in (a|b) CMD;; *) echo;; esac",
            "for header": "for x in $(CMD); do echo $x; done",
            "while header": "while CMD; do sleep 1; done",
            "until header": "until CMD; do sleep 1; done",
            "if header": "if CMD; then echo ok; fi",
            "if header, negated": "if ! CMD; then echo ok; fi",
            "elif header": "if false; then :; elif CMD; then :; fi",
            "function": "function f { CMD; }",
            "function with parentheses": "f() { CMD; }",
            "coproc": "coproc CMD",
            "coproc with a group": "coproc w { CMD; }",
            "wrapper after a reserved word": "if true; then sudo -u root CMD; fi",
            "nested": "for x in a; do if true; then { ! CMD; }; fi; done",
        }
        blocked = {"cloud CLI": "gcloud auth list", "push to main": "git push origin main",
                   "git subtree": "git subtree pull --prefix=x y main", "gh merge": "gh pr merge 3",
                   "docker push": "docker push gcr.io/x/y"}
        allowed = {"git push of an ai- branch": "git push origin ai-ul-t1-test",
                   "echo": "echo kind of", "gh read": "gh issue list"}
        for form, template in forms.items():
            for name, cmd in blocked.items():
                with self.subTest(form=form, command=name):
                    self.assertBlocked("Bash", command=template.replace("CMD", cmd))
            for name, cmd in allowed.items():
                with self.subTest(form=form, command=name):
                    self.assertAllowed("Bash", command=template.replace("CMD", cmd))
        # The word after for, select, case, function and a grouped coproc is a name, not a command
        for cmd in ["for kind in a b; do echo $kind; done", "select kind in a b; do break; done",
                    "case kind in a) echo ;; esac", "function kind { echo; }",
                    "function kind() { echo; }", "coproc kind { echo; }",
                    "while read -r kind; do echo $kind; done < f", "[ ! -f kind ] && echo"]:
            self.assertAllowed("Bash", command=cmd)

    def test_env_files(self):
        for path in [".env", "src/.env", "src/.env.local"]:
            self.assertBlocked("Read", file_path=path)
        self.assertBlocked("Grep", pattern="KEY", path="src/.env")
        for path in ["src/main.py", "src/env.py", "AGENTS.md"]:
            self.assertAllowed("Read", file_path=path)

    def test_edits(self):
        for path in [".claude/settings.json", ".claude/hooks/guard.py", ".github/workflows/x.yml",
                     "AGENTS.md", "py/AGENTS.md", "CLAUDE.md", "docs/plan.md", "src/NOTES.md"]:
            self.assertBlocked("Write", file_path=path, content="x")
        self.assertBlocked("Edit", file_path=os.path.join(self.repo, ".github/x.yml"),
                           old_string="a", new_string="b")
        self.assertBlocked("Edit", file_path=os.path.join(self.repo, "AGENTS.md"),
                           old_string="a", new_string="b")
        for path in ["src/main.py", "py/README.md", "README.md", "src/.github.txt",
                     "/tmp/scratch-notes.md", ".agent-patches/agents-rules.patch",
                     "src/AGENTS.md.txt"]:
            self.assertAllowed("Write", file_path=path, content="x")
        self.assertAllowed("Edit", file_path="README.md", old_string="x", new_string="y")

    def test_staging_human_only_files(self):
        # Changes to the human-only files can't be staged or committed in the project's working
        # tree, however they were written, except those a merge takes from the merged branch.
        # Another worktree, such as a scratch one, isn't checked.
        repo, wt = tempfile.mkdtemp(), os.path.join(tempfile.mkdtemp(), "wt")

        def git(*args, check=True):
            subprocess.run(["git", *args], cwd=repo, check=check, capture_output=True,
                           env=GIT_ENV)

        def check(blocked, allowed):
            for cmd in blocked:
                self.assertBlocked("Bash", repo, command=cmd)
            for cmd in allowed:
                self.assertAllowed("Bash", repo, command=cmd)

        git("init", "-q", "-b", "aimain")
        write(os.path.join(repo, "AGENTS.md"))
        write(os.path.join(repo, "both.txt"))
        git("add", "-A")
        git("commit", "-q", "-m", "base")
        git("switch", "-q", "-c", "ai-ul-t1-test")
        write(os.path.join(repo, "AGENTS.md"), "changed\n")
        write(os.path.join(repo, ".github/workflows/x.yml"))
        write(os.path.join(repo, "src.txt"))
        check(["git add -A", "git add .", "git add .github", "git add -u", "git stage -A",
               "git add AGENTS.md src.txt", "cd .github && git add workflows",
               "git add -A && git commit -m x", "git commit -am x", "git commit --all -m x",
               "git commit -qam x", "git commit -m x AGENTS.md", "git commit -m x -- AGENTS.md"],
              ["git add src.txt", "git add src.txt && git commit -m x", "git commit -m x",
               "git commit -m AGENTS.md", "git commit -F AGENTS.md src.txt",
               "git commit -m x -- src.txt"])
        git("add", ".github")
        check(["git commit -m x", "git commit -i -m x src.txt"], ["git commit -m x src.txt"])

        git("worktree", "add", "-q", "--detach", wt)
        write(os.path.join(wt, ".claude/settings.json"))
        check([], [f"git -C {wt} add -A", f"cd {wt} && git add -A && git diff --cached"])

        git("reset", "-q", "--hard")
        git("clean", "-q", "-f", "-d")
        git("switch", "-q", "aimain")
        write(os.path.join(repo, ".claude/settings.json"))
        write(os.path.join(repo, "both.txt"), "aimain\n")
        git("add", "-A")
        git("commit", "-q", "-m", "aimain")
        git("switch", "-q", "ai-ul-t1-test")
        write(os.path.join(repo, "both.txt"), "ai\n")
        git("commit", "-q", "-a", "-m", "ai")
        git("merge", "aimain", check=False)  # conflicts in both.txt
        write(os.path.join(repo, "both.txt"), "resolved\n")
        check([], ["git add -A && git commit --no-edit", "git commit -a --no-edit"])
        write(os.path.join(repo, ".claude/settings.json"), "changed\n")
        check(["git add -A", "git commit -a --no-edit"], [])
        git("add", "-A")
        check(["git commit --no-edit"], [])


if __name__ == "__main__":
    unittest.main()
