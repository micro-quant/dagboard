#!/usr/bin/env bash
# The areas of the repo that a change touches, and so the jobs of the slow suite that check it
# (ci-slow.yml, through ci-slow.sh's plan). With BASE_SHA and HEAD_SHA, only the areas that
# git diff BASE_SHA...HEAD_SHA changes; without them, or when the change is to this script, to the
# slow suite's workflow or script, or to an action its jobs use, every area.
# Prints one name=value line per area, for $GITHUB_OUTPUT: python is a JSON array of folders, the
# rest true or false. Needs git with the history of both commits, and jq.
set -euo pipefail

files=""
all=true
if [ -n "${BASE_SHA:-}" ] && [ -n "${HEAD_SHA:-}" ]; then
  # Without rename detection, so a moved file counts under its old path too
  files=$(git diff --name-only --no-renames "$BASE_SHA...$HEAD_SHA")
  grep -qxE '\.github/(scripts/ci-(areas|slow)\.sh|workflows/ci-slow\.yml|actions/.*)' <<< "$files" || all=false
fi
changed() { [ "$all" = true ] || grep -qE "^($1)" <<< "$files"; }

python=()
# The Python jobs install their packages with .github/actions/python-venv, so a change to it runs
# them all.
venv='\.github/actions/python-venv/'
# Every Python library, in userlibs/py/<lib> or userlibs/<lib>/py. Their runs under Pyodide describe
# their bricks with bridge-core's command and run their tests with common/workers/pyodide's runner,
# so a change to either runs them too.
for folder in userlibs/py/*/ userlibs/*/py/; do
  [ -d "$folder" ] || continue
  folder=${folder%/}
  if changed "$folder/|$venv|common/workers/py/bridge_core/|common/workers/pyodide/"; then python+=("$folder"); fi
done
# The libraries' release script, whose tests check the libraries' versions too
if [ -d userlibs/release ] && changed "userlibs/|$venv"; then python+=("userlibs/release"); fi

{
  echo "python=$(jq -nc '$ARGS.positional' --args "${python[@]}")"
  # The npm workspace: its packages, the library's checks among them, the root's package.json and
  # lockfile, and the library's R code, dagboards and recorded answers, which its tests read
  echo "workspace=$(changed 'package(-lock)?\.json$|common/|singleuser/|userlibs/(r|[^/]+/r|dagboards|answers|checks)/' && echo true || echo false)"
  echo "bridge=$(changed common/workers/py/ && echo true || echo false)"
  # test:pyodide: bridge-core, the package that boots it under Pyodide, the generated *_pb2 modules,
  # the encoder vectors with the targets that run them, the Pyodide host, the monoserver that runs
  # bricks on it, the user libraries whose wheels it loads and the script that releases them, which
  # the host's build runs, the client, whose release build carries the host's assets, and the
  # samples, whose snapshots it records again, with their dagboards and recorded answers, the
  # library's checks, which compute those dagboards on the monoserver's Pyodide harness, and the
  # root's package.json and lockfile.
  echo "pyodide=$(changed 'common/workers/(py|pyodide)/|common/contracts/shared/py/|common/conformance/(src/encoder|vectors/encoder)/|singleuser/(workers|monoserver|client|samples)/|userlibs/(py|r|[^/]+/(py|r))/|userlibs/release/release\.py$|userlibs/(dagboards|answers|checks)/|package(-lock)?\.json$' && echo true || echo false)"
  # The app's browser tests: the pyodide area's paths, and the client code and contracts that the
  # app bundles from source
  echo "appe2e=$(changed 'common/workers/(py|pyodide)/|common/(client|contracts)/|common/conformance/(src/encoder|vectors/encoder)/|singleuser/(workers|monoserver|client|samples)/|userlibs/(py|r|[^/]+/(py|r))/|userlibs/release/release\.py$|userlibs/(dagboards|answers)/|package(-lock)?\.json$' && echo true || echo false)"
}
