#!/usr/bin/env bash
# Builds the static server's image with docker, here, and pushes nothing:
#
#   ./build.sh            the mounted image, which reads releases from a Cloud Storage mount
#   ./build.sh tag        prints the mounted image's tag, without building it
#   PYODIDE=baked ./build.sh
#                         the mounted image with DIST's pyodide/<h>/ inside it, for when the mount
#                         serves Pyodide's files too slowly (check 4)
#   CONTENT=baked ./build.sh
#                         the baked image: DIST's release and its nginx files inside it, as RELEASE
#
# It prints the image's name on its last line. The mounted image's tag is 12 hex characters of
# this folder's tree in git, so it changes only when the server does, and a clean folder is needed
# for it; with PYODIDE=baked, -<h> follows. The baked image's is RELEASE. For baked, it needs npm,
# after npm ci at the repository root, and writes the release's nginx files with the SENTRY_DSN
# and PLAUSIBLE_DOMAIN that the release was built with (npm run nginx:config --workspace
# @microquant/app).
#
# Settings, from the environment:
#   CONTENT      mounted or baked: mounted
#   PYODIDE      mounted only: mounted, from the bucket, or baked, inside the image
#   IMAGE        the image's name, without its tag: static-server, or static-server-baked for baked
#   TAG          the image's tag: as above
#   DIST         the release, singleuser/client/app/dist by default, for baked and PYODIDE=baked
#   RELEASE      baked only: the release's name, t-<12 hex of the commit> by default
#   APP          baked only: the app, whose releases go in /srv/releases/APP: su
#   NGINX_IMAGE  an nginx image on Alpine: nginx:1.30-alpine
#   PLATFORM     linux/amd64, as Cloud Run runs
set -euo pipefail

CONTENT=${CONTENT:-mounted}
PYODIDE=${PYODIDE:-mounted}
DIST=${DIST:-}
RELEASE=${RELEASE:-}
APP=${APP:-su}
NGINX_IMAGE=${NGINX_IMAGE:-nginx:1.30-alpine}
PLATFORM=${PLATFORM:-linux/amd64}

die() { printf 'error: %s\n' "$*" >&2; exit 1; }

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT=$(git -C "$HERE" rev-parse --show-toplevel 2>/dev/null) || die "build.sh runs from a checkout of the monorepo"
FOLDER=${HERE#"$ROOT"/}
DIST=${DIST:-$ROOT/singleuser/client/app/dist}

# The release's pyodide/<h>/, as <h>
pyodide_hash() {
  local found
  found=$(cd "$DIST/pyodide" 2>/dev/null && ls -d -- */ 2>/dev/null) || true
  [[ $found =~ ^[0-9a-f]{16}/$ ]] || die "$DIST/pyodide must hold one pyodide/<h>/: build the release first"
  printf '%s' "${found%/}"
}

# The mounted image's tag: this folder's tree, which needs it committed as it is, and with Pyodide
# baked in, its <h>. Its callers run it in $(...), where bash turns set -e off and die leaves only
# that subshell, so each step's failure ends it with || exit, and its result is assigned before
# it's printed: as one of printf's arguments, a failure would print a half tag and return 0.
mounted_tag() {
  [ -z "$(git -C "$ROOT" status --porcelain -- "$FOLDER")" ] ||
    die "$FOLDER has changes: commit them, or pass TAG"
  local tree h
  tree=$(git -C "$ROOT" rev-parse "HEAD:$FOLDER" | cut -c1-12) || exit
  if [ "$PYODIDE" = baked ]; then
    h=$(pyodide_hash) || exit
    printf '%s-%s\n' "$tree" "$h"
  else
    printf '%s\n' "$tree"
  fi
}

case $PYODIDE in
  mounted | baked) ;;
  *) die "PYODIDE must be mounted or baked, not $PYODIDE" ;;
esac

case ${1:-build} in
  tag)
    [ "$CONTENT" = mounted ] || die "only the mounted image's tag is known before it's built"
    tag=${TAG:-$(mounted_tag)}
    printf '%s\n' "$tag"
    exit 0
    ;;
  build) [ $# -le 1 ] || die "usage: ./build.sh [build|tag]" ;;
  *) die "usage: ./build.sh [build|tag]" ;;
esac
command -v docker >/dev/null || die "docker is missing"

CONTEXT=$(mktemp -d)
trap 'rm -rf "$CONTEXT"' EXIT
cp "$HERE/Dockerfile" "$HERE/default.conf" "$HERE/40-mq-release.sh" "$CONTEXT/"
mkdir -p "$CONTEXT/release" "$CONTEXT/pyodide"
TARGET=$CONTENT
case $CONTENT in
  mounted)
    IMAGE=${IMAGE:-static-server}
    TAG=${TAG:-$(mounted_tag)}
    if [ "$PYODIDE" = baked ]; then
      TARGET=mounted-pyodide
      h=$(pyodide_hash)
      mkdir -p "$CONTEXT/pyodide/$h"
      (cd "$DIST/pyodide/$h" && tar --exclude='*.br' -cf - .) | (cd "$CONTEXT/pyodide/$h" && tar -xf -)
    fi
    ;;
  baked)
    IMAGE=${IMAGE:-static-server-baked}
    { [ -f "$DIST/index.html" ] && [ -f "$DIST/release.json" ]; } ||
      die "no release in $DIST: at $ROOT, npm ci && npm run build:release --workspace @microquant/app"
    RELEASE=${RELEASE:-t-$(git -C "$ROOT" rev-parse HEAD | cut -c1-12)}
    [[ $RELEASE =~ ^[A-Za-z0-9_-][A-Za-z0-9._-]*$ ]] || die "RELEASE $RELEASE: letters, digits, '.', '_' and '-'"
    TAG=${TAG:-$RELEASE}
    # The release without its .br files, which nginx doesn't serve
    mkdir -p "$CONTEXT/release/site"
    (cd "$DIST" && tar --exclude='*.br' -cf - .) | (cd "$CONTEXT/release/site" && tar -xf -)
    (cd "$ROOT" && npm run --silent nginx:config --workspace @microquant/app -- --out "$CONTEXT/release/nginx") >&2
    ;;
  *) die "CONTENT must be mounted or baked, not $CONTENT" ;;
esac
# What goes in the image must be readable by nginx's own user there
chmod -R a+rX "$CONTEXT"

docker build --platform="$PLATFORM" --target="$TARGET" --build-arg "NGINX_IMAGE=$NGINX_IMAGE" \
  --build-arg "APP=$APP" --build-arg "RELEASE=$RELEASE" -t "$IMAGE:$TAG" "$CONTEXT" >&2
printf '%s\n' "$IMAGE:$TAG"
