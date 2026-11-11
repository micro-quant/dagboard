"""Tests for vuln_scan.py, with no scanner and no GitHub: OSV-Scanner's report to findings, where
each is used, what counts, the allow list, and the one tracking issue that a run opens, updates
and closes. Run: python3 .github/scripts/vuln_scan_test.py"""
import contextlib
import datetime
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import vuln_scan  # noqa: E402

ROOT = "/work/repo"
TODAY = datetime.date(2026, 10, 23)
CONTEXT = {"sha": "0123456789abcdef", "repo": "o/r", "server": "https://github.com",
           "run_url": "https://github.com/o/r/actions/runs/1"}
# A folder whose Python requirements would ship, as a place the fixtures name
HOST = ("singleuser/workers/pyodide-host", True)
# What comes before an issue's number in the report's lines
ISSUE = "#"


def osv_package(name, version, ecosystem, ids, score, fixed, dev=False, aliases=()):
    """A package of OSV-Scanner's JSON report, with one advisory, fixed in `fixed`."""
    package = {"name": name, "version": version, "ecosystem": ecosystem}
    if dev:
        package["depGroups"] = ["dev"]
    events = [{"introduced": "0"}] + ([{"fixed": fixed}] if fixed else [])
    return {
        "package": package,
        "groups": [{"ids": list(ids), "aliases": list(aliases), "max_severity": score}],
        "vulnerabilities": [{
            "id": i, "aliases": list(aliases), "summary": f"A flaw in {name}",
            "affected": [{"package": {"name": name, "ecosystem": ecosystem},
                          "ranges": [{"type": "ECOSYSTEM", "events": events}]}],
        } for i in ids],
    }


def osv_report(sources):
    """OSV-Scanner's JSON report: {path from ROOT, or an absolute path: [packages]}."""
    return {"results": [{"source": {"path": p if p.startswith("/") else f"{ROOT}/{p}",
                                    "type": "lockfile"}, "packages": packages}
                        for p, packages in sources.items()]}


class ClassifyTest(unittest.TestCase):
    def test_places(self):
        cases = {
            "package-lock.json": ("the root workspace (the app and common/)", True),
            "singleuser/workers/pyodide-host/requirements.txt": HOST,
            "common/workers/py/requirements.txt": ("common/workers/py", True),
            "common/contracts/codegen/requirements.txt": ("common/contracts/codegen", False),
            "common/workers/py/tests/analysis/projects/p/requirements.txt":
                ("common/workers/py/tests/analysis/projects/p", False),
        }
        for path, expected in cases.items():
            self.assertEqual(vuln_scan.classify(path), expected, path)


class VersionTest(unittest.TestCase):
    def test_order(self):
        ordered = ["1.0.0rc1", "1.0.0", "1.0.0.post1", "1.0.1", "1.10.0", "v2.0.0", "3.2.2",
                   "2026.4.22"]
        keys = [vuln_scan.version_key(v) for v in ordered]
        self.assertEqual(keys, sorted(keys))

    def test_fixed_in_the_range_that_holds_the_version(self):
        events = [{"introduced": "0"}, {"fixed": "5.29.6"},
                  {"introduced": "6.30.0rc1"}, {"fixed": "6.33.5"}]
        vuln = {"affected": [{"package": {"name": "protobuf"},
                              "ranges": [{"type": "ECOSYSTEM", "events": events}]}]}
        self.assertEqual(vuln_scan.fixed_version([vuln], "protobuf", "6.31.1"), "6.33.5")
        self.assertEqual(vuln_scan.fixed_version([vuln], "protobuf", "5.28.0"), "5.29.6")
        self.assertEqual(vuln_scan.fixed_version([vuln], "protobuf", "6.34.0"), "")

    def test_no_fix(self):
        events = [{"introduced": "0"}, {"last_affected": "1.2.0"}]
        vuln = {"affected": [{"package": {"name": "a_b"},
                              "ranges": [{"type": "SEMVER", "events": events}]}]}
        self.assertEqual(vuln_scan.fixed_version([vuln], "a-b", "1.0.0"), "")

    def test_severity(self):
        scores = ("9.8", "7.0", "5.3", "1.0", "", None)
        self.assertEqual([vuln_scan.severity_of_score(s) for s in scores],
                         ["critical", "high", "moderate", "low", None, None])


class OsvTest(unittest.TestCase):
    def test_findings(self):
        report = osv_report({
            "package-lock.json": [
                osv_package("zod", "3.24.1", "npm", ["GHSA-aaaa"], "8.2", "3.25.0"),
                osv_package("elliptic", "6.5.0", "npm", ["GHSA-bbbb"], "9.1", "6.6.1", dev=True)],
            "/tmp/scan/pyodide/requirements.txt": [
                osv_package("certifi", "2024.1.1", "PyPI", ["PYSEC-1", "GHSA-cccc"], "",
                            "2024.7.4")],
        })
        certifi_vulns = report["results"][1]["packages"][0]["vulnerabilities"]
        certifi_vulns[1]["database_specific"] = {"severity": "HIGH"}
        zod, elliptic, certifi = vuln_scan.osv_findings(
            report, ROOT, "/tmp/scan/pyodide/requirements.txt")
        self.assertEqual((zod["id"], zod["severity"], zod["fixed"], zod["runtime"]),
                         ("GHSA-aaaa", "high", "3.25.0", True))
        self.assertEqual((elliptic["severity"], elliptic["runtime"], elliptic["note"]),
                         ("critical", False, "a dev dependency"))
        self.assertEqual((certifi["id"], certifi["ecosystem"], certifi["severity"]),
                         ("GHSA-cccc", "Pyodide", "high"))
        self.assertEqual(certifi["aliases"], ["GHSA-cccc", "PYSEC-1"])

    def test_npm_dev_dependencies_from_the_lockfile(self):
        with tempfile.TemporaryDirectory() as root:
            lockfile = Path(root, "singleuser/tool/package-lock.json")
            lockfile.parent.mkdir(parents=True)
            lockfile.write_text(json.dumps({"packages": {
                "": {"name": "tool"},
                "node_modules/swagger-typescript-api": {"version": "13.0.23", "dev": True},
                "node_modules/zod": {"version": "3.24.1"},
                "node_modules/@scope/tool": {"version": "1.0.0", "dev": True},
                "node_modules/a/node_modules/qs": {"version": "6.0.0", "dev": True},
                "node_modules/qs": {"version": "6.0.0"},
            }}))
            self.assertEqual(vuln_scan.npm_dev_packages(lockfile),
                             {("swagger-typescript-api", "13.0.23"), ("@scope/tool", "1.0.0")})
            found = vuln_scan.osv_findings(osv_report({str(lockfile): [
                osv_package("swagger-typescript-api", "13.0.23", "npm", ["GHSA-ffff"], "8.0",
                            "13.1.0"),
                osv_package("qs", "6.0.0", "npm", ["GHSA-gggg"], "7.5", "6.2.0")]}), root)
        self.assertEqual([(f["package"], f["runtime"], f["where"]) for f in found],
                         [("swagger-typescript-api", False, "singleuser/tool"),
                          ("qs", True, "singleuser/tool")])

    def test_advisories_go_by_github_ids(self):
        self.assertEqual(vuln_scan.preferred_id(["PYSEC-1", "GHSA-cccc"]), "GHSA-cccc")
        self.assertEqual(vuln_scan.preferred_id(["CVE-1", "PYSEC-1"]), "PYSEC-1")


class UpgradesTest(unittest.TestCase):
    def test_one_row_a_package(self):
        host, bridge = HOST, ("common/workers/py", True)
        found = [
            vuln_scan.finding("PYSEC-1", [], "PyPI", "lxml", "5.0", "5.1", "unknown", host),
            vuln_scan.finding("PYSEC-2", [], "PyPI", "lxml", "5.0", "5.3", "high", host),
            vuln_scan.finding("PYSEC-3", [], "PyPI", "lxml", "5.0", "", "high", bridge),
            vuln_scan.finding("GHSA-1", [], "npm", "zod", "3.24.1", "3.25.0", "critical", host)]
        items = vuln_scan.upgrades(vuln_scan.group(found))
        self.assertEqual(
            [(i["package"], i["severity"], i["fixed"], i["unfixed"], sorted(i["where"]))
             for i in items],
            [("zod", "critical", "3.25.0", [], ["singleuser/workers/pyodide-host"]),
             ("lxml", "high", "5.3", ["PYSEC-3"],
              ["common/workers/py", "singleuser/workers/pyodide-host"])])
        osv = "https://osv.dev/vulnerability"
        self.assertIn(
            f"| lxml (PyPI) | 5.0 | **high** [PYSEC-2]({osv}/PYSEC-2), "
            f"[PYSEC-3]({osv}/PYSEC-3) · **unknown** [PYSEC-1]({osv}/PYSEC-1) "
            "| 5.3 (none yet for PYSEC-3) | common/workers/py, singleuser/workers/pyodide-host |",
            vuln_scan.upgrade_table(vuln_scan.group(found)))


class AllowlistTest(unittest.TestCase):
    TEXT = """# The allow list
allow:
  - id: GHSA-aaaa   # zod
    package: zod
    reason: "the parser never sees user input # of any kind"
    accepted_by: someone
    expires: 2026-12-01
  - id: CVE-2
    reason: dev only
    accepted_by: someone
    expires: '2026-10-01'
"""

    def test_read(self):
        self.assertEqual(vuln_scan.read_allowlist(self.TEXT), [
            {"id": "GHSA-aaaa", "package": "zod",
             "reason": "the parser never sees user input # of any kind", "accepted_by": "someone",
             "expires": "2026-12-01"},
            {"id": "CVE-2", "reason": "dev only", "accepted_by": "someone", "expires": "2026-10-01"}])
        self.assertEqual(vuln_scan.read_allowlist("# none yet\nallow: []\n"), [])
        for bad in ("allow:\n  id: X\n", "id: X\n", "allow: [X]\n", "allow:\n  - id: 'X\n",
                    "allow:\n  - id: X\n    id: Y\n"):
            with self.assertRaises(ValueError, msg=bad):
                vuln_scan.read_allowlist(bad)

    def test_the_repository_allow_list_reads(self):
        path = Path(__file__).resolve().parents[1] / "vuln-allowlist.yml"
        entries = vuln_scan.read_allowlist(path.read_text())
        _, _, problems = vuln_scan.check_allowlist(entries, TODAY)
        self.assertEqual(problems, [])

    def test_check(self):
        entries = vuln_scan.read_allowlist(self.TEXT) + [
            {"id": "X", "reason": "r", "accepted_by": "a", "expires": "2027-06-01"},
            {"id": "Y", "reason": "r", "expires": "2026-11-01"},
            {"id": "Z", "reason": "r", "accepted_by": "a", "expires": "soon"},
            {"id": "W", "reason": "r", "accepted_by": "a", "expires": "2026-11-01", "packge": "p"}]
        active, expired, problems = vuln_scan.check_allowlist(entries, TODAY)
        self.assertEqual([e["id"] for e in active], ["GHSA-aaaa"])
        self.assertEqual([e["id"] for e in expired], ["CVE-2"])
        self.assertEqual(problems, ["X: expires on 2027-06-01, more than 90 days ahead",
                                    "Y: lacks accepted_by",
                                    "Z: expires isn't a date, as 2026-12-31",
                                    "W: has unknown fields packge"])

    def test_apply(self):
        zod = vuln_scan.finding("GHSA-aaaa", ["CVE-9"], "npm", "zod", "3.24.1", "3.25.0", "high",
                                HOST)
        other = vuln_scan.finding("CVE-9", ["GHSA-aaaa"], "npm", "zod-other", "1.0", "1.1",
                                  "high", HOST)
        old = vuln_scan.finding("CVE-2", [], "PyPI", "lxml", "1.0", "1.1", "critical", HOST)
        entries = vuln_scan.read_allowlist(self.TEXT)
        active, expired, _ = vuln_scan.check_allowlist(entries, TODAY)
        vuln_scan.apply_allowlist([zod, other, old], active, expired)
        self.assertEqual([vuln_scan.counts(f) for f in (zod, other, old)], [False, True, True])
        self.assertEqual(zod["allowed"]["accepted_by"], "someone")
        self.assertEqual(old["note"], "its allow-list entry expired on 2026-10-01")


class FakeGitHub:
    """GitHub's issues in memory, with the calls vuln_scan.GitHub makes."""

    def __init__(self):
        self.issues, self.comments, self.labels_created = {}, [], 0

    def open_issues(self):
        return [json.loads(json.dumps(i)) for i in self.issues.values() if i["state"] == "open"]

    def create_label(self):
        self.labels_created += 1

    def create_issue(self, title, body, labels):
        number = len(self.issues) + 100
        self.issues[number] = {"number": number, "title": title, "body": body, "state": "open",
                               "labels": [{"name": label} for label in labels]}
        return number

    def edit_issue(self, number, body):
        self.issues[number]["body"] = body

    def comment(self, number, body):
        self.comments.append((number, body))

    def close(self, number):
        self.issues[number]["state"] = "closed"


def rows(*specs):
    """The rows that count, for findings (id, package, folder)."""
    found = [vuln_scan.finding(i, [], "npm", p, "1.0", "1.1", "high", (folder, True))
             for i, p, folder in specs]
    return vuln_scan.group(found)


class IssueTest(unittest.TestCase):
    def update(self, github, found, complete=True):
        return vuln_scan.update_issue(github, found, complete, CONTEXT)

    def test_one_issue_for_the_life_of_a_finding(self):
        github = FakeGitHub()
        first = rows(("GHSA-1", "zod", "a"))
        self.assertEqual(self.update(github, first), f"opened {ISSUE}100")
        issue = github.issues[100]
        self.assertEqual([label["name"] for label in issue["labels"]], ["ci:vulnerability"])
        self.assertIn("GHSA-1", issue["body"])

        # The same finding the next night: no other issue, and no comment
        self.assertEqual(self.update(github, first), f"updated {ISSUE}100")
        self.assertEqual((len(github.issues), github.comments), (1, []))

        # A new advisory, in another folder: a comment
        second = rows(("GHSA-1", "zod", "a"), ("GHSA-2", "grpc", "b"))
        self.assertEqual(self.update(github, second), f"updated {ISSUE}100, 1 new")
        self.assertEqual(len(github.comments), 1)
        self.assertIn("GHSA-2", github.comments[0][1])
        self.assertNotIn("GHSA-1", github.comments[0][1])
        self.assertIn("GHSA-2", issue["body"])

        # A run whose scan failed neither closes it nor drops what it lists
        self.assertEqual(self.update(github, [], complete=False), f"{ISSUE}100 stays open")
        self.assertEqual(self.update(github, rows(("GHSA-3", "x", "c")), complete=False),
                         f"updated {ISSUE}100, 1 new")
        self.assertIn("GHSA-2", issue["body"])
        self.assertNotIn("GHSA-3", issue["body"])
        keys = json.loads(vuln_scan.MARKER.search(issue["body"]).group(1))["keys"]
        self.assertEqual(len(keys), 3)

        # None left in a run that scanned everything: closed, and the next finding opens another
        self.assertEqual(self.update(github, []), f"closed {ISSUE}100")
        self.assertEqual(issue["state"], "closed")
        self.assertIn("None left", github.comments[-1][1])
        self.assertEqual(self.update(github, []), "no issue")
        self.assertEqual(self.update(github, first), f"opened {ISSUE}101")

    def test_an_issue_without_the_marker_is_not_the_tracking_issue(self):
        github = FakeGitHub()
        github.create_issue("Someone's own", "about a CVE", ["ci:vulnerability"])
        self.assertEqual(self.update(github, rows(("GHSA-1", "zod", "a"))), f"opened {ISSUE}101")


class MainTest(unittest.TestCase):
    def test_report(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            (path / "osv.json").write_text(json.dumps(osv_report({
                "package-lock.json": [
                    osv_package("zod", "3.24.1", "npm", ["GHSA-aaaa"], "8.2", "3.25.0")],
                "common/contracts/codegen/requirements.txt": [
                    osv_package("grpcio", "1.0.0", "PyPI", ["GHSA-dddd"], "9.0", "1.2.1")],
                "singleuser/workers/pyodide-host/requirements.txt": [
                    osv_package("lxml", "5.0", "PyPI", ["GHSA-eeee"], "5.0", "5.1")],
            })))
            (path / "allow.yml").write_text("allow: []\n")
            out, summary = path / "findings.json", path / "summary.md"
            with contextlib.redirect_stdout(io.StringIO()) as printed:
                code = vuln_scan.main([
                    "--root", ROOT, "--osv", str(path / "osv.json"),
                    "--allowlist", str(path / "allow.yml"),
                    "--out", str(out), "--summary", str(summary), "--today", "2026-10-23"])
            self.assertEqual(code, 0)
            self.assertEqual(printed.getvalue(),
                             "3 findings, 1 advisories count: no issue, without --issue\n")
            report = json.loads(out.read_text())
            text = summary.read_text()
        self.assertTrue(report["complete"])
        self.assertEqual([(f["id"], f["counts"]) for f in report["findings"]],
                         [("GHSA-aaaa", True), ("GHSA-dddd", False), ("GHSA-eeee", False)])
        self.assertIn("**1 advisory counts**", text)
        self.assertIn("| PyPI | dev-only | 1 | 0 | 0 | 0 | 0 | 0 |", text)
        self.assertIn("| PyPI | runtime | 0 | 0 | 1 | 0 | 0 | 0 |", text)
        self.assertIn("| npm | runtime | 0 | 1 | 0 | 0 | 0 | 1 |", text)

    def test_a_failed_scan_leaves_the_run_incomplete(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "findings.json"
            with contextlib.redirect_stdout(io.StringIO()):
                vuln_scan.main(["--root", ROOT, "--osv", str(Path(tmp) / "missing.json"),
                                "--allowlist", str(Path(tmp) / "missing.yml"),
                                "--out", str(out), "--today", "2026-10-23"])
            report = json.loads(out.read_text())
        self.assertFalse(report["complete"])


if __name__ == "__main__":
    unittest.main()
