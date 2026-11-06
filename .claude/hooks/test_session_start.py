"""Tests for session-start.sh. Run: python3 .claude/hooks/test_session_start.py"""
import os
import subprocess
import tempfile
import unittest

HOOK = os.path.join(os.path.dirname(os.path.abspath(__file__)), "session-start.sh")
GIT_ENV = dict(os.environ, GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@e.x",
               GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@e.x")


class SessionStartTest(unittest.TestCase):
    def setUp(self):
        # A clone of a bare origin holding main and aimain, aimain a commit ahead, as a cloud
        # session's checkout is
        self.repo, origin = tempfile.mkdtemp(), tempfile.mkdtemp()
        self.git("init", "-q", "--bare", origin, cwd=origin)
        for args in (["init", "-q", "-b", "main"], ["commit", "-q", "--allow-empty", "-m", "main"],
                     ["remote", "add", "origin", origin],
                     ["switch", "-q", "-c", "aimain"], ["commit", "-q", "--allow-empty", "-m", "ai"],
                     ["push", "-q", "origin", "main", "aimain"], ["fetch", "-q", "origin"]):
            self.git(*args)

    def git(self, *args, cwd=None):
        return subprocess.run(["git", *args], cwd=cwd or self.repo, check=True, env=GIT_ENV,
                              capture_output=True, text=True).stdout.strip()

    def run_hook(self, **env):
        p = subprocess.run(["sh", HOOK], capture_output=True, text=True,
                           env=dict(os.environ, CLAUDE_PROJECT_DIR=self.repo, **env))
        self.assertEqual(p.returncode, 0, p.stderr)

    def branch(self):
        return self.git("branch", "--show-current")

    def test_detaches_a_claude_branch_whose_commits_are_all_on_a_remote(self):
        # Cut from aimain, which is ahead of main: the stop hook would count aimain's commit
        self.git("switch", "-q", "-c", "claude/cut-from-aimain")
        head = self.git("rev-parse", "HEAD")
        with open(os.path.join(self.repo, "wip.txt"), "w") as f:
            f.write("not committed\n")
        self.run_hook()
        self.assertEqual(self.branch(), "")
        self.assertEqual(self.git("rev-parse", "HEAD"), head)
        # The working tree stays as it was, and so does the branch
        self.assertTrue(os.path.exists(os.path.join(self.repo, "wip.txt")))
        self.assertEqual(self.git("rev-parse", "claude/cut-from-aimain"), head)

    def test_keeps_a_claude_branch_with_a_commit_on_no_remote(self):
        self.git("switch", "-q", "-c", "claude/with-work")
        self.git("commit", "-q", "--allow-empty", "-m", "local only")
        self.run_hook()
        self.assertEqual(self.branch(), "claude/with-work")

    def test_keeps_other_branches(self):
        for name in ("aimain", "ai-ul-t1-test"):
            self.git("switch", "-q", "-C", name, "origin/aimain")
            self.run_hook()
            self.assertEqual(self.branch(), name)

    def test_does_nothing_without_a_project(self):
        self.git("switch", "-q", "-c", "claude/cut-from-aimain")
        p = subprocess.run(["sh", HOOK], cwd=self.repo, capture_output=True, text=True,
                           env={k: v for k, v in os.environ.items() if k != "CLAUDE_PROJECT_DIR"})
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertEqual(self.branch(), "claude/cut-from-aimain")


if __name__ == "__main__":
    unittest.main()
