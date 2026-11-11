#!/usr/bin/env bash
# The areas of the repo that a change touches, and so the jobs of the slow suite that check it
# (ci-slow.yml, through ci-slow.sh's plan). With BASE_SHA and HEAD_SHA, only the areas that
# git diff BASE_SHA...HEAD_SHA changes; without them, or when the change is to this script, to the
# slow suite's workflow or script, or to an action its jobs use, every area.
# Prints one name=value line per area, for $GITHUB_OUTPUT, true or false. Needs git with the history
# of both commits.
set -euo pipefail

files=""
all=true
if [ -n "${BASE_SHA:-}" ] && [ -n "${HEAD_SHA:-}" ]; then
  # Without rename detection, so a moved file counts under its old path too
  files=$(git diff --name-only --no-renames "$BASE_SHA...$HEAD_SHA")
  grep -qxE '\.github/(scripts/ci-(areas|slow)\.sh|workflows/ci-slow\.yml|actions/.*)' <<< "$files" || all=false
fi
changed() { [ "$all" = true ] || grep -qE "^($1)" <<< "$files"; }

{
  # The npm workspace: its packages, the library's checks among them, and the root's package.json
  # and lockfile
  echo "workspace=$(changed 'package(-lock)?\.json$|common/|singleuser/|userlibs/checks/' && echo true || echo false)"
  echo "bridge=$(changed common/workers/py/ && echo true || echo false)"
  # test:pyodide: bridge-core, the package that boots it under Pyodide, the generated *_pb2 modules,
  # the encoder vectors with the targets that run them, the Pyodide host, the monoserver that runs
  # bricks on it, the client, whose release build carries the host's assets, and with it the pins
  # of the libraries whose wheels and R packages the host's build takes from their releases
  # (singleuser/client/app/default-sources.json), the samples, whose snapshots it records again,
  # the library's checks, which compute the pinned samples on the monoserver's Pyodide harness, in
  # userlibs/checks until they move to singleuser/library-checks, and the root's package.json and
  # lockfile.
  echo "pyodide=$(changed 'common/workers/(py|pyodide)/|common/contracts/shared/py/|common/conformance/(src/encoder|vectors/encoder)/|singleuser/(workers|monoserver|client|samples|library-checks)/|userlibs/checks/|package(-lock)?\.json$' && echo true || echo false)"
  # The app's browser tests: the pyodide area's paths, without the library's checks, and the client
  # code and contracts that the app bundles from source
  echo "appe2e=$(changed 'common/workers/(py|pyodide)/|common/(client|contracts)/|common/conformance/(src/encoder|vectors/encoder)/|singleuser/(workers|monoserver|client|samples)/|package(-lock)?\.json$' && echo true || echo false)"
  # The pinned libraries' tests and brick metadata under Pyodide: when the pins move, when the code
  # that unpacks them changes, or when what runs them does, bridge-core's command that describes
  # their bricks and common/workers/pyodide's runner
  echo "libraries=$(changed 'singleuser/client/app/default-sources\.json$|singleuser/workers/pyodide-host/build/library\.ts$|common/workers/py/bridge_core/|common/workers/pyodide/' && echo true || echo false)"
}
