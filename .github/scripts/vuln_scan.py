#!/usr/bin/env python3
"""The nightly vulnerability scan's report, run by .github/workflows/vuln-scan.yml once
OSV-Scanner has run:

  vuln_scan.py --root <checkout> --osv <osv.json> [--osv-files <list>] --pyodide <requirements.txt>
      [--allowlist .github/vuln-allowlist.yml] --out <findings.json> [--summary <file>] [--issue]

OSV-Scanner's JSON is over the npm lockfile, the requirements files, and the Pyodide packages that
the app loads, which --pyodide names. --osv-files lists what it scanned.

Each finding is tagged with where it's used, whether it ships (runtime) or is dev-only, and its
severity. A finding counts when it's in runtime code, high or critical, and no entry of the allow
list covers it. Everything else is listed, not counted.

With --issue, the findings that count go in one issue labelled ci:vulnerability: it opens one, or
rewrites the list of the one open and comments when an advisory is new to it, and it closes the
issue when a run that scanned everything finds none. A run whose scan failed only adds to the
issue. Every finding goes to --out, and to --summary by ecosystem, severity and use. Inputs (env,
with --issue): GH_TOKEN, GITHUB_REPOSITORY, GITHUB_SERVER_URL, GITHUB_RUN_ID, GITHUB_SHA.
Standard library only. Tests: python3 .github/scripts/vuln_scan_test.py
"""
import argparse
import datetime
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

LABEL = "ci:vulnerability"
TITLE = "vuln-scan: high or critical vulnerabilities in what ships"
WORKFLOW = ".github/workflows/vuln-scan.yml"
ALLOWLIST = ".github/vuln-allowlist.yml"
SEVERITIES = ("critical", "high", "moderate", "low", "unknown")
COUNTED = ("critical", "high")
# The longest an allow-list entry may stay, from the day of the run
MAX_DAYS = 90
ALLOW_FIELDS = ("id", "reason", "accepted_by", "expires")
ALLOW_OPTIONAL = ("package",)
# The issue's list of advisories, a hidden comment of their keys
MARKER = re.compile(r"<!-- vuln-scan (\{.*?\}) -->", re.S)
# Rows of a table, and places in a row, past which the rest are counted, not listed
MAX_ROWS = 150
MAX_PLACES = 6
# Folders whose dependencies are tools, which don't ship
DEV_ONLY = ("common/contracts/codegen/",)
GHSA_SEVERITY = {"CRITICAL": "critical", "HIGH": "high", "MODERATE": "moderate",
                 "MEDIUM": "moderate", "LOW": "low"}
# Version words that sort after the version they follow, as in 2.9.0.post0
POST_RELEASE = ("post",)


# --- Where a finding is used ---

def classify(path):
    """(where, runtime) of a lockfile or requirements file, by its path from the root."""
    folder = os.path.dirname(path)
    if not folder:
        return "the root workspace (the app and common/)", True
    runtime = not (path.startswith(DEV_ONLY) or "/tests/" in f"/{path}")
    return folder, runtime


def relative(path, root):
    """path from root when it's inside root, else path as it is."""
    try:
        return Path(path).resolve().relative_to(Path(root).resolve()).as_posix()
    except ValueError:
        return path


# --- Versions and severities ---

def version_key(version):
    """A sort key for versions of npm's and PyPI's: numbers in order, a pre-release (rc1, beta)
    before its release, and a post-release after it."""
    items = []
    for token in re.findall(r"\d+|[A-Za-z]+", version.removeprefix("v")):
        if token.isdigit():
            items.append((2, int(token), ""))
        elif token.lower() in POST_RELEASE:
            items.append((3, 0, token.lower()))
        else:
            items.append((0, 0, token.lower()))
    return items + [(1, 0, "")]


def normal(name):
    """A package name as the ecosystems compare them: PyPI's -, _ and . are one."""
    return re.sub(r"[-_.]+", "-", name).lower()


def fixed_version(vulns, name, version):
    """The lowest version that fixes `version` of the package `name`, from the affected ranges of
    the OSV entries `vulns`, or "" when none does."""
    have = version_key(version)
    inside, later = [], []
    for vuln in vulns:
        for affected in vuln.get("affected") or []:
            if normal((affected.get("package") or {}).get("name", "")) != normal(name):
                continue
            for span in affected.get("ranges") or []:
                if span.get("type") == "GIT":
                    continue
                start = None
                for event in span.get("events") or []:
                    if "introduced" in event:
                        start = event["introduced"]
                    elif "fixed" in event:
                        fixed = event["fixed"]
                        if have < version_key(fixed):
                            later.append(fixed)
                            if start in (None, "0") or version_key(start) <= have:
                                inside.append(fixed)
                        start = None
                    elif "last_affected" in event:
                        start = None
    found = inside or later
    return min(found, key=version_key) if found else ""


def severity_of_score(score):
    """critical, high, moderate or low for a CVSS base score, or None for none."""
    try:
        value = float(score)
    except (TypeError, ValueError):
        return None
    if value >= 9:
        return "critical"
    if value >= 7:
        return "high"
    if value >= 4:
        return "moderate"
    return "low" if value > 0 else None


def preferred_id(ids):
    """The id a finding is shown by: GitHub's, then PyPI's, then a CVE, then the first."""
    for prefix in ("GHSA-", "PYSEC-", "CVE-"):
        for advisory in ids:
            if advisory.startswith(prefix):
                return advisory
    return ids[0]


def finding(advisory, aliases, ecosystem, package, version, fixed, severity, place, summary="",
            note=""):
    """A finding, as --out lists it. place is (where, runtime)."""
    where, runtime = place
    return {
        "id": advisory, "aliases": sorted(set(aliases) | {advisory}), "ecosystem": ecosystem,
        "package": package, "version": version, "fixed": fixed, "severity": severity,
        "where": where, "runtime": runtime, "summary": summary,
        "url": f"https://osv.dev/vulnerability/{advisory}", "note": note,
        "allowed": None, "counts": False,
    }


# --- The scanners' reports ---

def npm_dev_packages(path):
    """The (name, version) of the packages that an npm lockfile installs only as dev dependencies,
    at every place it installs them, which OSV-Scanner's report doesn't say."""
    try:
        packages = json.loads(Path(path).read_text()).get("packages") or {}
    except (OSError, ValueError):
        return set()
    dev = {}
    for place, entry in packages.items():
        if "node_modules/" in place:
            key = (place.rsplit("node_modules/", 1)[1], entry.get("version", ""))
            dev[key] = dev.get(key, True) and bool(entry.get("dev"))
    return {key for key, only in dev.items() if only}


def osv_findings(report, root, pyodide=None):
    """The findings of OSV-Scanner's JSON report, one for each group of aliases of a package."""
    pyodide = os.path.realpath(pyodide) if pyodide else None
    out = []
    for result in report.get("results") or []:
        path = result["source"]["path"]
        if pyodide and os.path.realpath(path) == pyodide:
            ecosystem = "Pyodide"
            place = ("Pyodide's packages in the app (singleuser/workers/pyodide-host)", True)
        else:
            ecosystem = None
            place = classify(relative(path, root))
        dev_only = npm_dev_packages(Path(root, relative(path, root))) \
            if path.endswith("package-lock.json") else set()
        for package in result.get("packages") or []:
            pkg = package["package"]
            vulns = {v["id"]: v for v in package.get("vulnerabilities") or []}
            dev = "dev" in (pkg.get("depGroups") or []) \
                or (pkg["name"], pkg.get("version", "")) in dev_only
            for group in package.get("groups") or []:
                members = [vulns[i] for i in group["ids"] if i in vulns]
                severity = severity_of_score(group.get("max_severity"))
                for member in members:
                    severity = severity or GHSA_SEVERITY.get(
                        str((member.get("database_specific") or {}).get("severity", "")).upper())
                summary = next((m["summary"] for m in members if m.get("summary")), "")
                out.append(finding(
                    preferred_id(group["ids"]),
                    group["ids"] + (group.get("aliases") or []),
                    ecosystem or pkg.get("ecosystem", ""), pkg["name"], pkg.get("version", ""),
                    fixed_version(members, pkg["name"], pkg.get("version", "")),
                    severity or "unknown", (place[0], place[1] and not dev), summary,
                    note="a dev dependency" if dev and place[1] else ""))
    return out


# --- The allow list ---

def scalar(value, line):
    """A YAML scalar as the allow list writes one: plain, or in quotes, then maybe a comment."""
    value = value.strip()
    if value[:1] in ("'", '"'):
        end = value.find(value[0], 1)
        if end < 0 or value[end + 1:].strip()[:1] not in ("", "#"):
            raise ValueError(f"line {line}: a quote that doesn't end")
        return value[1:end]
    return re.split(r"\s+#", value, maxsplit=1)[0].strip()


def read_allowlist(text):
    """The entries of vuln-allowlist.yml: under `allow:`, a list of mappings of scalars."""
    entries, started = [], False
    for number, line in enumerate(text.splitlines(), 1):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        top = re.fullmatch(r"allow:(.*)", line)
        if top and not started:
            started = True
            if scalar(top.group(1), number) not in ("", "[]"):
                raise ValueError(f"line {number}: allow: takes a list of entries")
            continue
        item = re.fullmatch(r"\s*(- +)?([a-z_]+): *(.*)", line)
        if not started or not item or (not item.group(1) and not entries):
            raise ValueError(f"line {number}: not an entry of allow: ({line.strip()})")
        if item.group(1):
            entries.append({})
        key = item.group(2)
        if key in entries[-1]:
            raise ValueError(f"line {number}: {key} twice in one entry")
        entries[-1][key] = scalar(item.group(3), number)
    return entries


def check_allowlist(entries, today):
    """(the entries in force, the expired ones, the problems of the others), for the day today."""
    active, expired, problems = [], [], []
    for entry in entries:
        name = entry.get("id") or "an entry with no id"
        missing = [k for k in ALLOW_FIELDS if not entry.get(k)]
        unknown = [k for k in entry if k not in ALLOW_FIELDS + ALLOW_OPTIONAL]
        try:
            expires = datetime.date.fromisoformat(entry.get("expires", ""))
        except ValueError:
            expires = None
        if missing or unknown:
            problems.append(f"{name}: " + "; ".join(
                ([f"lacks {', '.join(missing)}"] if missing else [])
                + ([f"has unknown fields {', '.join(unknown)}"] if unknown else [])))
        elif expires is None:
            problems.append(f"{name}: expires isn't a date, as 2026-12-31")
        elif (expires - today).days > MAX_DAYS:
            problems.append(f"{name}: expires on {expires}, more than {MAX_DAYS} days ahead")
        elif expires < today:
            expired.append(entry)
        else:
            active.append(entry)
    return active, expired, problems


def matches(entry, found):
    """Whether the allow-list entry covers the finding: one of its ids, and its package if named."""
    if entry["id"].upper() not in {a.upper() for a in found["aliases"]}:
        return False
    return not entry.get("package") or normal(entry["package"]) == normal(found["package"])


def apply_allowlist(findings, active, expired):
    """Marks the findings that an entry in force covers, and notes the expired entries'."""
    for found in findings:
        entry = next((e for e in active if matches(e, found)), None)
        if entry:
            found["allowed"] = {k: entry.get(k, "") for k in ALLOW_FIELDS}
            continue
        old = next((e for e in expired if matches(e, found)), None)
        if old:
            found["note"] = "; ".join(filter(None, (
                found["note"], f"its allow-list entry expired on {old['expires']}")))


def counts(found):
    """Whether a finding counts, as the module's docstring says."""
    if not found["runtime"] or found["allowed"]:
        return False
    return found["severity"] in COUNTED


# --- Lists ---

def dedupe(findings):
    """The findings with one of each advisory, package, version and place."""
    seen, out = set(), []
    for found in findings:
        key = (found["id"], found["ecosystem"], found["package"], found["version"], found["where"])
        if key not in seen:
            seen.add(key)
            out.append(found)
    return out


def group(findings):
    """The findings as rows: one for each advisory of a package at a version, with its places."""
    rows = {}
    for found in findings:
        key = "|".join((found["id"], found["ecosystem"], found["package"], found["version"]))
        row = rows.setdefault(key, {
            "key": hashlib.sha1(key.encode()).hexdigest()[:12], "where": [],
            **{k: found[k] for k in ("id", "ecosystem", "package", "version", "fixed", "severity",
                                     "summary", "url", "note", "allowed")}})
        if found["where"] not in row["where"]:
            row["where"].append(found["where"])
    return sorted(rows.values(), key=lambda r: (
        SEVERITIES.index(r["severity"]), r["ecosystem"], r["package"].lower(), r["id"]))


def cell(text):
    return str(text).replace("|", "\\|").replace("\n", " ")


def places(where):
    shown = ", ".join(cell(w) for w in sorted(where)[:MAX_PLACES])
    more = len(where) - MAX_PLACES
    return shown + (f" and {more} more" if more > 0 else "")


def table(rows):
    """A Markdown table of rows, at most MAX_ROWS of them."""
    lines = ["| Advisory | Severity | Package | Version | Fixed in | Where | Note |",
             "|---|---|---|---|---|---|---|"]
    for row in rows[:MAX_ROWS]:
        title = cell(row["summary"]).replace('"', "'")[:160]
        link = f'[{row["id"]}]({row["url"]}' + (f' "{title}")' if title else ")")
        line = (f'| {link} | {row["severity"]} | {cell(row["package"])} ({row["ecosystem"]}) | '
                f'{cell(row["version"])} | {cell(row["fixed"]) or "none yet"} | '
                f'{places(row["where"])} |')
        allowed = row["allowed"]
        line += " " + cell("; ".join(filter(None, (row["note"], allowed and (
            f'allow-listed by {allowed["accepted_by"]} until {allowed["expires"]}: '
            f'{allowed["reason"]}'))))) + " |"
        lines.append(line)
    if len(rows) > MAX_ROWS:
        lines.append(f"\n…and {len(rows) - MAX_ROWS} more, in the run's findings artifact.")
    return "\n".join(lines)


def upgrades(rows):
    """The rows by package and version: what each needs, its advisories by severity, the version
    that fixes them all, and the advisories with no fix yet."""
    items = {}
    for row in rows:
        item = items.setdefault((row["ecosystem"], row["package"], row["version"]), {
            "ecosystem": row["ecosystem"], "package": row["package"], "version": row["version"],
            "rows": [], "where": []})
        item["rows"].append(row)
        item["where"] += [w for w in row["where"] if w not in item["where"]]
    for item in items.values():
        fixes = [r["fixed"] for r in item["rows"] if r["fixed"]]
        item["fixed"] = max(fixes, key=version_key) if fixes else ""
        item["unfixed"] = [r["id"] for r in item["rows"] if not r["fixed"]]
        item["severity"] = min((r["severity"] for r in item["rows"]), key=SEVERITIES.index)
    return sorted(items.values(), key=lambda i: (
        SEVERITIES.index(i["severity"]), i["ecosystem"], i["package"].lower(), i["version"]))


def upgrade_table(rows, limit=MAX_ROWS):
    """A Markdown table of the upgrades that rows need, at most limit of them."""
    items = upgrades(rows)
    lines = ["| Package | Version | Advisories | Fixed in | Where |", "|---|---|---|---|---|"]
    for item in items[:limit]:
        advisories = " · ".join(
            f"**{severity}** " + ", ".join(f"[{r['id']}]({r['url']})" for r in item["rows"]
                                          if r["severity"] == severity)
            for severity in SEVERITIES if any(r["severity"] == severity for r in item["rows"]))
        fixed = cell(item["fixed"]) or "none yet"
        if item["fixed"] and item["unfixed"]:
            fixed += " (none yet for " + ", ".join(item["unfixed"]) + ")"
        lines.append(f'| {cell(item["package"])} ({item["ecosystem"]}) | '
                     f'{cell(item["version"])} | {advisories} | {fixed} | '
                     f'{places(item["where"])} |')
    if len(items) > limit:
        lines.append(f"\n…and {len(items) - limit} more packages, in the run's summary.")
    return "\n".join(lines)


def tally(findings):
    """A Markdown table of how many findings there are by ecosystem, use and severity."""
    lines = ["| Ecosystem | Use | " + " | ".join(s.capitalize() for s in SEVERITIES) + " | Count |",
             "|---|---|" + "---|" * (len(SEVERITIES) + 1)]
    groups = {}
    for found in findings:
        use = "runtime" if found["runtime"] else "dev-only"
        groups.setdefault((found["ecosystem"], use), []).append(found)
    for (ecosystem, use), items in sorted(groups.items()):
        numbers = [str(sum(f["severity"] == s for f in items)) for s in SEVERITIES]
        lines.append(f"| {ecosystem} | {use} | " + " | ".join(numbers)
                     + f" | {sum(f['counts'] for f in items)} |")
    return "\n".join(lines)


# --- The run's summary ---

def summary(findings, scanned, context, issue_line):
    """The run's summary, in Markdown."""
    counted = [f for f in findings if f["counts"]]
    n = len(group(counted))
    out = ["## Vulnerability scan", "",
           (f"**{n} {'advisory counts' if n == 1 else 'advisories count'}**, high or critical in "
            f"what ships and not allow-listed: {issue_line}." if counted else
            "**None counts**: no high or critical finding in what ships, outside the allow list. "
            f"{issue_line}."),
           "", f"Findings by place, at `{context['sha'][:12]}`, where Count is how many count:", "",
           tally(findings) if findings else "No findings.", ""]
    if scanned["not_scanned"]:
        out += ["**Not scanned**, so this run doesn't close the issue: "
                + ", ".join(scanned["not_scanned"]) + ".", ""]
    for problem in scanned["allowlist_problems"]:
        out.append(f"- Allow-list entry ignored: {cell(problem)}")
    if scanned["allowlist_problems"]:
        out.append("")
    if counted:
        out += ["### What counts", "", upgrade_table(group(counted)), ""]
    allowed = [f for f in findings if f["allowed"]]
    if allowed:
        out += ["### Allow-listed", "", table(group(allowed)), ""]
    rest = [f for f in findings if not f["counts"] and not f["allowed"]]
    by_ecosystem = {}
    for found in rest:
        by_ecosystem.setdefault(found["ecosystem"], []).append(found)
    if rest:
        out += ["### The rest", ""]
    for ecosystem, items in sorted(by_ecosystem.items()):
        rows = group(items)
        out += [f"<details><summary>{ecosystem}: {len(rows)} advisories</summary>", "",
                table(rows), "", "</details>", ""]
    out += ["### Scanned", ""]
    out += [f"- {line}" for line in scanned["lines"]]
    return "\n".join(out) + "\n"


# --- The tracking issue ---

class GitHub:
    """The issue calls, by gh api, which signs in with GH_TOKEN."""

    def __init__(self, repo):
        self.repo = repo

    def api(self, method, path, body=None):
        cmd = ["gh", "api", "--method", method, f"repos/{self.repo}/{path}"]
        if body is not None:
            cmd += ["--input", "-"]
        out = subprocess.run(cmd, input=None if body is None else json.dumps(body),
                             capture_output=True, text=True, check=True).stdout
        return json.loads(out) if out.strip() else None

    def open_issues(self):
        issues = self.api("GET", f"issues?labels={LABEL}&state=open&per_page=100") or []
        return [i for i in issues if "pull_request" not in i]

    def create_label(self):
        try:
            self.api("POST", "labels", {"name": LABEL, "color": "B60205", "description":
                     "The nightly vulnerability scan (vuln-scan.yml) finds one in what ships"})
        except subprocess.CalledProcessError:
            pass  # it's there already

    def create_issue(self, title, body, labels):
        try:
            issue = self.api("POST", "issues", {"title": title, "body": body, "labels": labels})
            return issue["number"]
        except subprocess.CalledProcessError:
            print(f"::warning::Couldn't label the issue {labels}; opening it without labels")
            return self.api("POST", "issues", {"title": title, "body": body})["number"]

    def edit_issue(self, number, body):
        self.api("PATCH", f"issues/{number}", {"body": body})

    def comment(self, number, body):
        self.api("POST", f"issues/{number}/comments", {"body": body})

    def close(self, number):
        self.api("PATCH", f"issues/{number}", {"state": "closed", "state_reason": "completed"})


def marker(keys):
    return f'<!-- vuln-scan {json.dumps({"keys": sorted(keys)})} -->'


def issue_body(rows, context):
    """The tracking issue's text, with the list of the advisories that count: as many of their
    packages as GitHub's 65,536 characters hold."""
    limit = MAX_ROWS
    while True:
        body = issue_text(rows, context, limit)
        if len(body) < 60000 or limit <= 10:
            return body
        limit //= 2


def issue_text(rows, context, limit):
    blob = f"{context['server']}/{context['repo']}/blob/aimain"
    return "\n".join([
        f"The nightly vulnerability scan ([vuln-scan.yml]({blob}/{WORKFLOW})) "
        f"finds high or critical vulnerabilities in what ships, at `{context['sha'][:12]}` in "
        f"[this run]({context['run_url']}):", "",
        upgrade_table(rows, limit), "",
        "- **Fix:** a pull request into aimain that upgrades the package to the version in Fixed "
        "in, and closes this issue. Pyodide's packages come with its release.",
        "- **Or accept it:** a person adds it to "
        f"[{ALLOWLIST}]({blob}/{ALLOWLIST}), with the "
        f"reason, who accepted it, and an expiry at most {MAX_DAYS} days ahead.",
        "- Each nightly run rewrites this list and comments here when an advisory is new to it. "
        "The first run that scans everything and finds none left closes this issue. Moderate, low "
        "and dev-only findings are in each run's summary and its findings artifact.", "",
        marker(r["key"] for r in rows)])


def new_comment(rows, context):
    lines = [f"New at `{context['sha'][:12]}`, in [this run]({context['run_url']}):", ""]
    lines += [f"- [{r['id']}]({r['url']}), {r['severity']}: {r['package']} {r['version']} "
              f"({r['ecosystem']}) in {places(r['where'])}, "
              f"fixed in {r['fixed'] or 'no version yet'}" for r in rows[:30]]
    if len(rows) > 30:
        lines.append(f"- and {len(rows) - 30} more, in the list above")
    return "\n".join(lines)


def update_issue(github, rows, complete, context):
    """Opens, updates or closes the tracking issue for the rows that count, and says which."""
    issue = next((i for i in github.open_issues() if MARKER.search(i.get("body") or "")), None)
    old = set(json.loads(MARKER.search(issue["body"]).group(1)).get("keys", [])) if issue else set()
    if not rows:
        if issue and complete:
            github.comment(issue["number"], f"None left at `{context['sha'][:12]}`, in "
                                            f"[this run]({context['run_url']}). Closing.")
            github.close(issue["number"])
            return f"closed #{issue['number']}"
        return f"#{issue['number']} stays open" if issue else "no issue"
    if not issue:
        github.create_label()
        number = github.create_issue(TITLE, issue_body(rows, context), [LABEL])
        return f"opened #{number}"
    number = issue["number"]
    new = [r for r in rows if r["key"] not in old]
    if complete:
        body = issue_body(rows, context)
    else:
        keys = old | {r["key"] for r in rows}
        body = MARKER.sub(lambda _: marker(keys), issue["body"])
    if body != issue["body"]:
        github.edit_issue(number, body)
    if new:
        github.comment(number, new_comment(new, context))
    return f"updated #{number}" + (f", {len(new)} new" if new else "")


# --- The run ---

def collect(args, today):
    """(every finding, what was scanned): OSV-Scanner's report, checked against the allow list."""
    scanned = {"not_scanned": [], "allowlist_problems": [], "lines": []}
    findings = []
    try:
        findings = osv_findings(json.loads(Path(args.osv).read_text()), args.root, args.pyodide)
        files = Path(args.osv_files).read_text().split() if args.osv_files else []
        names = ["Pyodide's packages" if args.pyodide and os.path.realpath(f) == os.path.realpath(
            args.pyodide) else f"`{relative(f, args.root)}`" for f in files]
        scanned["lines"].append(f"OSV-Scanner: {len(files) or 'the'} files" + (
            ": " + ", ".join(names) if files else ""))
    except (OSError, ValueError, KeyError) as err:
        scanned["not_scanned"].append(f"OSV-Scanner's lockfiles ({err})")
    findings = dedupe(findings)
    try:
        entries = read_allowlist(Path(args.allowlist).read_text())
    except (OSError, ValueError) as err:
        entries = []
        scanned["allowlist_problems"].append(f"{ALLOWLIST} can't be read: {err}")
    active, expired, problems = check_allowlist(entries, today)
    scanned["allowlist_problems"] += problems
    apply_allowlist(findings, active, expired)
    for found in findings:
        found["counts"] = counts(found)
    return findings, scanned


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--root", default=".")
    parser.add_argument("--osv", required=True)
    parser.add_argument("--osv-files")
    parser.add_argument("--pyodide")
    parser.add_argument("--allowlist", default=ALLOWLIST)
    parser.add_argument("--out", required=True)
    parser.add_argument("--summary")
    parser.add_argument("--issue", action="store_true")
    parser.add_argument("--today", type=datetime.date.fromisoformat,
                        default=datetime.datetime.now(datetime.timezone.utc).date())
    args = parser.parse_args(argv)

    findings, scanned = collect(args, args.today)
    complete = not scanned["not_scanned"]
    env = os.environ
    context = {"sha": env.get("GITHUB_SHA", "local"), "repo": env.get("GITHUB_REPOSITORY", ""),
               "server": env.get("GITHUB_SERVER_URL", "https://github.com")}
    context["run_url"] = (f"{context['server']}/{context['repo']}/actions/runs/"
                          f"{env.get('GITHUB_RUN_ID', '')}")
    rows = group([f for f in findings if f["counts"]])
    issue_line = "no issue, without --issue"
    if args.issue:
        issue_line = update_issue(GitHub(context["repo"]), rows, complete, context)
    Path(args.out).write_text(json.dumps({
        "commit": context["sha"], "complete": complete, **scanned, "findings": findings}, indent=1))
    if args.summary:
        with open(args.summary, "a") as out:
            out.write(summary(findings, scanned, context, issue_line))
    print(f"{len(findings)} findings, {len(rows)} advisories count: {issue_line}")
    if scanned["allowlist_problems"]:
        print(f"::warning::{len(scanned['allowlist_problems'])} allow-list entries were ignored: "
              "see the run's summary")
    return 0


if __name__ == "__main__":
    sys.exit(main())
