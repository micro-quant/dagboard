#!/usr/bin/env bash
# Deploys a release of the app to Cloud Run behind IAP, as a test deployment, with no image built
# for the release: its files go to a Cloud Storage bucket, and a new revision of the static server
# (singleuser/client/release/static-server/) serves them from a read-only mount of that bucket. Run
# it from a checkout, with gcloud signed in as an account that may deploy to the project, once the
# release is built at the repository root:
#
#   npm ci && npm run build:release --workspace @microquant/app
#   ./cloud-run.sh [deploy]          uploads, deploys with no traffic, runs the smoke run, then moves traffic
#   ./cloud-run.sh rollback TAG      moves traffic back to TAG's revision, with nothing built or uploaded
#   ./cloud-run.sh cleanup           deletes the releases and shared files no kept release names
#   ./cloud-run.sh live              prints the tag of the revision that serves all the traffic, or nothing
#   ./cloud-run.sh record            keeps the record of the last smoke run that a deploy ran
#   ./cloud-run.sh --dry-run ...     prints every command that would change something, and changes nothing
#
# Every project, region, bucket, registry, service and account comes from the environment, and none
# is written here: the deploy workflow sets them from the repository's secrets. It needs gcloud,
# npm, git, curl and jq, and docker only when the static server's image isn't in the registry yet.
# Before anything else, with SMOKE=1, it checks that the smoke run's Chromium starts here, and says
# what to do when it doesn't. A deploy, in order:
#   1. builds the static server's image and pushes it, only if the registry lacks its tag, which
#      changes only when singleuser/client/release/static-server/ does;
#   2. writes the release's nginx files, its headers from vite/headers.ts, with the SENTRY_DSN and
#      PLAUSIBLE_DOMAIN the release was built with (npm run nginx:config);
#   3. uploads the release into the bucket, laid out as the static server's README says: assets/
#      and pyodide/<h>/, shared by every release, whose names hold their hashes, so only new files
#      go up and none is overwritten; then releases/APP/t-TAG/site/, the rest, seeded on the server
#      from the live release, so that only what changed is uploaded, and its nginx/ files;
#   4. deploys a revision SERVICE-t-TAG, tagged t-TAG, with RELEASE=t-TAG, and no traffic. The first
#      deploy makes the service, with IAP on it, which takes its traffic at once. The project's
#      setup lets its users through IAP, and lets SMOKE_ACCOUNT through and sign JWTs;
#   5. runs the smoke run on the revision's tag URL, through IAP as SMOKE_ACCOUNT, with a JWT it
#      signs for that URL's host: a sample computed on Pyodide in Chromium, with cross-origin
#      isolation (npm run smoke:remote). It first waits up to IAP_WAIT minutes for IAP to let the
#      account in, as new grants take minutes to apply. A failure stops it with no traffic moved;
#   6. moves all traffic to the revision, and tags its image LIVE_TAG_PREFIX-APP, which the
#      registry's cleanup policy can keep (a rollback does too);
#   7. cleans up: it keeps the live release and those of the last KEEP revisions, which a rollback
#      may go back to, and deletes the other releases/APP/ folders, the tags of the other revisions,
#      and the files under assets/ and pyodide/ that no kept release, of any app, names in its
#      release.json. With a kept release of another app that has no release.json, it leaves the
#      shared files alone.
# Run again with the same tag, it uploads what's missing, deploys nothing again, and goes on with
# the smoke run and the traffic. One deploy runs at a time, since the cleanup reads what's kept.
# The tag is the checkout's short hash, with a clean tree, and the release must be built from it.
#
# Settings, from the environment. These have no default, and it stops naming each one missing:
#   PROJECT         the Google Cloud project's ID
#   REGION          the region of the service, the registry and the bucket's mount
#   BUCKET          the bucket that holds the releases, without gs://
#   REGISTRY        the Artifact Registry repository of the static server's image, as
#                   <region>-docker.pkg.dev/<project>/<repository>
#   SERVICE         the Cloud Run service
#   STATIC_ACCOUNT  the static server's service account, by its email
#   SMOKE_ACCOUNT   the smoke run's service account, by its email, which signs its JWTs for IAP
# and these have one:
#   APP             su: the app, whose releases are in the bucket's releases/APP/, as the static
#                   server reads it
#   LIVE_TAG_PREFIX live: the live image's tag is LIVE_TAG_PREFIX-APP
#   TAG             this checkout's short hash: the release is t-TAG
#   DIST            singleuser/client/app/dist: the release, built from this checkout
#   PYODIDE         mounted: Pyodide's files from the bucket; baked: inside the image, for when the
#                   mount serves them too slowly
#   MOUNT_OPTIONS   Cloud Storage FUSE's options for the bucket's mount, at the service's making:
#                   none for a bucket with a hierarchical namespace, whose folders the mount sees,
#                   implicit-dirs for one without, and by default whichever the bucket needs
#   SMOKE           1 runs the smoke run; 0 skips it
#   SMOKE_SKIP      the smoke run's checks to skip, comma-separated, such as compute: each is
#                   reported as passed and skipped. None by default. A name that's no check's, of
#                   SMOKE_CHECKS below, stops it before anything changes
#   SMOKE_TARGET    tag: the smoke run opens the revision's tag URL before traffic moves. live: it
#                   opens the service's URL once traffic has moved, and moves it back if it fails,
#                   for a project whose IAP doesn't cover tag URLs
#   SMOKE_LOG       a Cloud Logging log that record writes a failed smoke run to, for an alert to
#                   match; none by default
#   IAP_WAIT        10: the minutes it waits for IAP to let the smoke account through, before the
#                   smoke run
#   KEEP            10: the revisions whose releases are kept, and stay ready for a rollback
#   MAX_INSTANCES   3, MEMORY 512Mi: the service's, at its making
#   OUT_DIR         ~/.dagboard-deploy/PROJECT: each release's nginx files and smoke results, in
#                   APP/releases/t-TAG
#   ASSUME_YES      1 skips the confirmation, as the workflow does
#   DRY_RUN         1, as --dry-run
#
# In GitHub Actions, whose logs a public repository shows to anyone, it masks the project, the
# bucket, the registry, the service, the accounts and the service's hosts before it prints them
# ("Masks", below).
set -euo pipefail

DRY_RUN=${DRY_RUN:-0}
if [ "${1:-}" = --dry-run ]; then
  DRY_RUN=1
  shift
fi

say() { printf '\n== %s\n' "$*"; }
note() { printf '   %s\n' "$*"; }
warn() { printf '   WARNING: %s\n' "$*" >&2; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

usage() {
  die "usage: ./cloud-run.sh [--dry-run] [deploy], rollback TAG, cleanup, live or record"
}

MODE=deploy
case ${1:-deploy} in
  deploy) [ $# -le 1 ] || usage ;;
  rollback) [ $# = 2 ] || usage; MODE=rollback; TAG=$2 ;;
  cleanup | live | record) [ $# = 1 ] || usage; MODE=$1 ;;
  *) usage ;;
esac

missing=()
for setting in PROJECT REGION BUCKET REGISTRY SERVICE STATIC_ACCOUNT SMOKE_ACCOUNT; do
  [ -n "${!setting:-}" ] || missing+=("$setting")
done
[ ${#missing[@]} = 0 ] || die "these settings are missing from the environment: ${missing[*]}"

APP=${APP:-su}
LIVE_TAG_PREFIX=${LIVE_TAG_PREFIX:-live}
TAG=${TAG:-}
DIST=${DIST:-}
PYODIDE=${PYODIDE:-mounted}
MOUNT_OPTIONS=${MOUNT_OPTIONS-auto}
SMOKE=${SMOKE:-1}
SMOKE_SKIP=${SMOKE_SKIP:-}
SMOKE_TARGET=${SMOKE_TARGET:-tag}
SMOKE_LOG=${SMOKE_LOG:-}
IAP_WAIT=${IAP_WAIT:-10}
KEEP=${KEEP:-10}
MAX_INSTANCES=${MAX_INSTANCES:-3}
MEMORY=${MEMORY:-512Mi}
OUT_DIR=${OUT_DIR:-$HOME/.dagboard-deploy/$PROJECT}
ASSUME_YES=${ASSUME_YES:-0}

STATIC_EMAIL=$STATIC_ACCOUNT
SMOKE_EMAIL=$SMOKE_ACCOUNT
GS=gs://$BUCKET

# Masks. GitHub Actions writes *** in its logs for each value that a ::add-mask:: line names, from
# that line on, in this step and every later one. It masks the workflow's secrets on its own, but
# not its variables, nor the names that gcloud reads, such as a service's URLs, which hold a hash of
# the project, or the project's number. So in GitHub Actions, the settings are masked first, and
# each name read from Google Cloud as soon as it's read. Outside GitHub Actions, nothing is masked.
# live's stdout is the tag its caller reads, so its masks go to stderr, where the runner reads them
# too.
MASK_FD=1
[ "$MODE" != live ] || MASK_FD=2

# mask VALUE... masks each value that isn't empty.
mask() {
  [ "${GITHUB_ACTIONS:-}" = true ] || return 0
  local value
  for value in "$@"; do
    [ -z "$value" ] || printf '::add-mask::%s\n' "$value" >&"$MASK_FD"
  done
}

# account_project EMAIL prints the project of a service account, from its email, or nothing for
# another kind of account.
account_project() {
  local domain=${1#*@}
  case $1 in
    *@*.iam.gserviceaccount.com) printf '%s' "${domain%.iam.gserviceaccount.com}" ;;
  esac
}

# mask_account EMAIL masks an account and, for a service account, its project.
mask_account() {
  mask "$1" "$(account_project "$1")"
}

# mask_url URL... masks each URL's host and, for a tag's URL, TAG---HOST, the host of the service
# that it holds, which is every other tag's too.
mask_url() {
  local url host
  for url in "$@"; do
    host=${url#*://}
    host=${host%%/*}
    mask "$host"
    [ "${host#*---}" = "$host" ] || mask "${host#*---}"
  done
}

# mask_service JSON masks every URL of the service in JSON, as gcloud run services describe gives
# it: its own, in each of Cloud Run's forms, and its tags'.
mask_service() {
  [ "${GITHUB_ACTIONS:-}" = true ] || return 0
  local urls url
  urls=$(jq -r '[.status.url?, (.status.traffic[]?.url),
      ((.metadata.annotations["run.googleapis.com/urls"]? // "[]") | (fromjson? // []) | .[]?)]
    | map(select(type == "string" and . != "")) | unique | .[]' <<< "$1" 2>/dev/null) || urls=
  while read -r url; do
    [ -z "$url" ] || mask_url "$url"
  done <<< "$urls"
}

mask "$PROJECT" "$BUCKET" "$REGISTRY" "$SERVICE" "$SMOKE_LOG"
mask_account "$STATIC_ACCOUNT"
mask_account "$SMOKE_ACCOUNT"

# run changes something. In a dry run it only prints the command, on stderr, so that it shows even
# where the output is captured or thrown away.
run() {
  if [ "$DRY_RUN" = 1 ]; then
    printf '   would run: %s\n' "$*" >&2
    return 0
  fi
  "$@"
}

# query only reads. In a dry run nothing is read, so it fails, and each step says what it would do.
query() {
  [ "$DRY_RUN" = 1 ] && return 1
  "$@" 2>/dev/null
}

if [ "$DRY_RUN" = 1 ]; then
  # Shadow the clients, so that a call outside run and query can't reach Google or build anything.
  gcloud() { printf 'dry run: gcloud %s was called directly\n' "$*" >&2; return 1; }
  docker() { printf 'dry run: docker %s was called directly\n' "$*" >&2; return 1; }
  npm() { printf 'dry run: npm %s was called directly\n' "$*" >&2; return 1; }
fi

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT=$(git -C "$HERE" rev-parse --show-toplevel 2>/dev/null) || die "cloud-run.sh runs from a checkout of the repository"
STATIC_SERVER=$ROOT/singleuser/client/release/static-server
DIST=${DIST:-$ROOT/singleuser/client/app/dist}

revision() { printf '%s-t-%s' "$SERVICE" "$1"; }

# The smoke run's checks, by name, as its results give them (singleuser/client/app/browser/smoke-checks.ts)
SMOKE_CHECKS='page,isolation,compute,gallery,docs,gallery redirect'

# smoke_skip checks that SMOKE_SKIP names only the smoke run's checks, and writes it again without
# the spaces around each name.
smoke_skip() {
  local given=() name kept=()
  IFS=, read -r -a given <<< "$SMOKE_SKIP"
  for name in ${given[@]+"${given[@]}"}; do
    name=${name#"${name%%[![:space:]]*}"}
    name=${name%"${name##*[![:space:]]}"}
    [ -n "$name" ] || continue
    [[ ",$SMOKE_CHECKS," == *",$name,"* ]] || die "SMOKE_SKIP: no check \"$name\": the checks are ${SMOKE_CHECKS//,/, }"
    kept+=("$name")
  done
  SMOKE_SKIP=$(IFS=,; printf '%s' "${kept[*]-}")
}

preflight() {
  say "Checking the tools and settings"
  local tool tools=(gcloud jq)
  [ "$MODE" = deploy ] && tools+=(npm git curl)
  for tool in "${tools[@]}"; do
    command -v "$tool" >/dev/null || die "$tool is missing"
  done
  [[ $IAP_WAIT =~ ^[0-9]+$ ]] || die "IAP_WAIT: minutes"
  case $PYODIDE in mounted | baked) ;; *) die "PYODIDE: mounted or baked" ;; esac
  case $SMOKE_TARGET in tag | live) ;; *) die "SMOKE_TARGET: tag or live" ;; esac
  smoke_skip
  { [[ $KEEP =~ ^[0-9]+$ ]] && [ "$KEEP" -ge 1 ]; } || die "KEEP: 1 or more"
  local build=
  if [ "$MODE" = deploy ]; then
    if [ -z "$TAG" ]; then
      [ -z "$(git -C "$ROOT" status --porcelain)" ] || die "the tree has changes: commit them, or pass TAG"
      TAG=$(git -C "$ROOT" rev-parse --short HEAD)
    fi
    { [ -f "$DIST/index.html" ] && [ -f "$DIST/release.json" ]; } ||
      die "no release in $DIST: at $ROOT, npm ci && npm run build:release --workspace @microquant/app"
    build=$(jq -r .build "$DIST/release.json")
    [ "${build##*+}" = "$(git -C "$ROOT" rev-parse HEAD | cut -c1-12)" ] ||
      die "$DIST is release $build, not built from this checkout, $(git -C "$ROOT" rev-parse --short HEAD): build it again"
    [ "$SMOKE" != 1 ] || browser
  fi
  [ "$MODE" = cleanup ] || [[ $TAG =~ ^[a-z0-9][a-z0-9-]{0,39}$ ]] ||
    die "TAG $TAG: lowercase letters, digits and hyphens, up to 40"
  if [ "$DRY_RUN" = 1 ]; then
    note "dry run: nothing changes"
  else
    local account
    account=$(command gcloud config get-value account 2>/dev/null) || account=
    mask_account "$account"
    note "gcloud account: $account"
  fi
  cat <<EOF

   Action     $MODE
   Project    $PROJECT, in $REGION
   Service    $SERVICE, from gs://$BUCKET
EOF
  [ "$MODE" = cleanup ] || note "Release    t-$TAG: revision $(revision "$TAG"), tag t-$TAG"
  if [ "$MODE" = deploy ]; then
    note "Build      $build, from $DIST"
    note "Smoke run  $([ "$SMOKE" = 1 ] && echo "on the $SMOKE_TARGET URL, as $SMOKE_EMAIL${SMOKE_SKIP:+, skipping $SMOKE_SKIP}" || echo skipped)"
  fi
  if [ "$DRY_RUN" != 1 ] && [ "$ASSUME_YES" != 1 ]; then
    local answer
    read -r -p $'\n   Go ahead? [y/N] ' answer
    [[ $answer == [yY]* ]] || die "stopped"
  fi
}

# browser checks that the smoke run's Chromium starts here, before anything is uploaded: Playwright
# has no build for some systems. It starts only a local browser, so it runs in a dry run too.
browser() {
  local error
  error=$(cd "$ROOT/singleuser/client/app" && command node -e '
    require("playwright").chromium.launch({headless: true}).then((b) => b.close())
      .catch((e) => { console.error(String(e.message).split("\n")[0]); process.exit(1); })' 2>&1) && return 0
  die "the smoke run's Chromium doesn't start here: ${error:-no message}
   Either deploy with SMOKE=0, and check the release in a browser yourself, or install Playwright's
   Chromium, at $ROOT:
     npx playwright install chromium chromium-headless-shell
   where Playwright has no build for this system, with a near one's, such as:
     PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=ubuntu24.04-x64 npx playwright install chromium chromium-headless-shell"
}

# The release's files: the nginx files and the smoke run's results. In a dry run, a temporary folder.
WORK=
SECRET=
work() {
  if [ "$DRY_RUN" = 1 ]; then
    WORK=$(mktemp -d)
  else
    WORK=$OUT_DIR/$APP/releases/t-$TAG
    mkdir -p "$WORK"
  fi
  SECRET=$(mktemp -d)
  chmod 700 "$SECRET"
}

on_exit() {
  [ -z "$SECRET" ] || rm -rf "$SECRET"
  [ "$DRY_RUN" != 1 ] || [ -z "$WORK" ] || rm -rf "$WORK"
}

EXISTS=0       # whether the service exists
LIVE_REV=      # the revision that serves, and its release
LIVE_RELEASE=
current() {
  local number
  number=$(query gcloud projects describe "$PROJECT" --format='value(projectNumber)') ||
    [ "$DRY_RUN" = 1 ] || die "can't read the project $PROJECT"
  # The project's number is in its new services' URLs, and its default accounts' emails
  mask "$number"
  local json found=
  if [ "$DRY_RUN" != 1 ]; then
    # A list, so that a failure to read isn't taken for a service to make
    found=$(command gcloud run services list --region="$REGION" --project="$PROJECT" --filter="metadata.name=$SERVICE" \
      --format='value(metadata.name)') || die "can't list the services of $PROJECT"
  fi
  if [ -n "$found" ]; then
    json=$(command gcloud run services describe "$SERVICE" --region="$REGION" --project="$PROJECT" --format=json) ||
      die "can't read $SERVICE"
    # Before gcloud prints any of them, as a deploy with a tag and a move of the traffic do
    mask_service "$json"
    EXISTS=1
    LIVE_REV=$(jq -r '[.status.traffic[]? | select(.percent == 100)][0].revisionName // empty' <<< "$json")
    [ -z "$LIVE_REV" ] || LIVE_RELEASE=$(release_of "$LIVE_REV")
    note "$SERVICE serves ${LIVE_REV:-no one revision}${LIVE_RELEASE:+, release $LIVE_RELEASE}"
  elif [ "$DRY_RUN" = 1 ]; then
    EXISTS=1
    LIVE_REV=$SERVICE-t-LIVE
    LIVE_RELEASE=t-LIVE
    note "would read what $SERVICE serves: $LIVE_REV, say"
  else
    note "$SERVICE doesn't exist yet: this deploy makes it"
  fi
}

# release_of REVISION prints the release that its RELEASE names.
release_of() {
  query gcloud run revisions describe "$1" --region="$REGION" --project="$PROJECT" --format=json |
    jq -r '[.spec.containers[0].env[]? | select(.name == "RELEASE")][0].value // empty'
}

IMAGE=
image() {
  say "The static server's image"
  local tag
  # TAG is the release's here, not the image's
  tag=$(TAG='' PYODIDE=$PYODIDE DIST=$DIST "$STATIC_SERVER/build.sh" tag) || die "can't name the image's tag"
  IMAGE=$REGISTRY/static-server:$tag
  if query gcloud artifacts docker images describe "$IMAGE" --format='value(image_summary.digest)' >/dev/null; then
    note "$IMAGE is there: nothing built"
    return 0
  fi
  [ "$DRY_RUN" = 1 ] || command -v docker >/dev/null || die "docker is missing, and $IMAGE needs building"
  run gcloud auth configure-docker "${REGISTRY%%/*}" --quiet
  if [ "$DRY_RUN" = 1 ]; then
    printf '   would run: PYODIDE=%s IMAGE=%s %s\n' "$PYODIDE" "$REGISTRY/static-server" "$STATIC_SERVER/build.sh" >&2
  else
    TAG='' CONTENT=mounted PYODIDE=$PYODIDE DIST=$DIST IMAGE=$REGISTRY/static-server "$STATIC_SERVER/build.sh" >/dev/null
  fi
  run docker push --quiet "$IMAGE"
  note "built and pushed $IMAGE"
}

nginx_files() {
  say "The release's nginx files"
  if [ "$DRY_RUN" = 1 ]; then
    printf '   would run: npm run nginx:config --workspace @microquant/app -- --out %s\n' "$WORK/nginx" >&2
    return 0
  fi
  (cd "$ROOT" && command npm run --silent nginx:config --workspace @microquant/app -- --out "$WORK/nginx") |
    sed 's/^/   /'
}

upload() {
  local release=$GS/releases/$APP/t-$TAG
  say "Uploading t-$TAG to $GS"
  # Hashed names: what's there is the same file, so nothing is overwritten or compared
  run gcloud storage rsync "$DIST/assets" "$GS/assets" --recursive --no-clobber --exclude='.*\.br$' --quiet
  if [ "$PYODIDE" = mounted ]; then
    run gcloud storage rsync "$DIST/pyodide" "$GS/pyodide" --recursive --no-clobber --exclude='.*\.br$' --quiet
  else
    note "pyodide/ is in the image (PYODIDE=baked)"
  fi
  # The rest, seeded on the server from the live release, then made the same as DIST's by hash
  if query gcloud storage ls "$release/site/index.html" >/dev/null; then
    note "$release/site/ is there from an earlier run"
  elif [ -n "$LIVE_RELEASE" ] && [ "$LIVE_RELEASE" != "t-$TAG" ]; then
    run gcloud storage rsync "$GS/releases/$APP/$LIVE_RELEASE/site" "$release/site" --recursive --quiet
    note "seeded from $LIVE_RELEASE, on the server"
  fi
  run gcloud storage rsync "$DIST" "$release/site" --recursive --checksums-only --delete-unmatched-destination-objects \
    --exclude='^(assets|pyodide)/|.*\.br$' --quiet
  run gcloud storage rsync "$WORK/nginx" "$release/nginx" --recursive --checksums-only --delete-unmatched-destination-objects --quiet
  note "$release/: site/ and nginx/"
}

# mount_options prints the mount's options: MOUNT_OPTIONS, or by default, implicit-dirs unless the
# bucket has a hierarchical namespace.
mount_options() {
  if [ "$MOUNT_OPTIONS" != auto ]; then
    printf '%s' "$MOUNT_OPTIONS"
  elif [ "$(query gcloud storage buckets describe "$GS" --format=json | jq -r '.hierarchical_namespace.enabled // false')" = true ]; then
    printf ''
  else
    printf 'implicit-dirs'
  fi
}

deploy() {
  local rev
  rev=$(revision "$TAG")
  say "Revision $rev"
  if query gcloud run revisions describe "$rev" --region="$REGION" --project="$PROJECT" --format='value(metadata.name)' >/dev/null; then
    note "$rev exists: not deployed again"
    return 0
  fi
  local common=(--region="$REGION" --project="$PROJECT" --image="$IMAGE" --revision-suffix="t-$TAG" --tag="t-$TAG"
    --update-env-vars="APP=$APP,RELEASE=t-$TAG" --quiet)
  if [ "$EXISTS" = 1 ]; then
    run gcloud run deploy "$SERVICE" "${common[@]}" --no-traffic
    note "$rev, with no traffic"
    return 0
  fi
  local options make
  options=$(mount_options)
  make=(gcloud run deploy "$SERVICE" "${common[@]}" --service-account="$STATIC_EMAIL" --no-allow-unauthenticated --iap
    --execution-environment=gen2 --port=8080 --cpu=1 --memory="$MEMORY" --min-instances=0 --max-instances="$MAX_INSTANCES"
    --add-volume="name=releases,type=cloud-storage,bucket=$BUCKET,readonly=true${options:+,mount-options=$options}"
    "--add-volume-mount=volume=releases,mount-path=/srv")
  if [ "${GITHUB_ACTIONS:-}" = true ] && [ "$DRY_RUN" != 1 ]; then
    # gcloud prints the new service's URLs, which aren't known before it's made: its output waits in
    # a file until they're masked
    local log=$SECRET/deploy.log status=0
    "${make[@]}" > "$log" 2>&1 || status=$?
    mask_service "$(command gcloud run services describe "$SERVICE" --region="$REGION" --project="$PROJECT" --format=json 2>/dev/null)"
    sed 's/^/   /' "$log" >&2
    [ "$status" = 0 ] || die "gcloud couldn't make $SERVICE"
  else
    run "${make[@]}"
  fi
  note "$SERVICE made, serving $rev"
}

# ready checks that the revision for TAG is Ready: its container started with the release.
ready() {
  local rev status
  rev=$(revision "$TAG")
  if [ "$DRY_RUN" = 1 ]; then
    note "would check that $rev is Ready"
    return 0
  fi
  status=$(command gcloud run revisions describe "$rev" --region="$REGION" --project="$PROJECT" --format=json 2>/dev/null |
    jq -r '[.status.conditions[]? | select(.type == "Ready")][0].status // "unknown"') || status=missing
  [ "$status" = True ] || die "$rev isn't Ready ($status): see its logs. No traffic moved"
  note "$rev is Ready"
}

# url_of TAG prints the service's URL, or with TAG, that tag's URL. A dry run reads nothing, so it
# prints a placeholder on a reserved domain.
url_of() {
  if [ "$DRY_RUN" = 1 ]; then
    printf 'https://%s%s.dry-run.invalid' "${1:+$1---}" "$SERVICE"
    return 0
  fi
  command gcloud run services describe "$SERVICE" --region="$REGION" --project="$PROJECT" --format=json |
    jq -r --arg t "${1:-}" 'if $t == "" then .status.url else ([.status.traffic[]? | select(.tag == $t)][0].url // empty) end'
}

# sign URL writes SECRET/header, with a JWT for IAP at URL that the smoke account signs, with no
# key. Its aud is URL's own host, then /*: IAP takes no other host's, nor a wildcard. It's never
# printed, and goes with SECRET at the end.
sign() {
  local aud="$1/*" iat
  iat=$(date +%s)
  jq -n --arg sa "$SMOKE_EMAIL" --arg aud "$aud" --argjson iat "$iat" \
    '{iss: $sa, sub: $sa, aud: $aud, iat: $iat, exp: ($iat + 3600)}' > "$SECRET/claims.json"
  if [ "$DRY_RUN" = 1 ]; then
    printf '   would run: gcloud iam service-accounts sign-jwt (aud %s) --iam-account=%s\n' "$aud" "$SMOKE_EMAIL" >&2
    return 0
  fi
  command gcloud iam service-accounts sign-jwt "$SECRET/claims.json" "$SECRET/jwt" --iam-account="$SMOKE_EMAIL" \
    --project="$PROJECT" --quiet 2>/dev/null ||
    die "can't sign a JWT as $SMOKE_EMAIL: may this account sign for it? No traffic moved"
  printf 'Authorization: Bearer %s\n' "$(< "$SECRET/jwt")" > "$SECRET/header"
  rm -f "$SECRET/jwt"
}

# iap_wait URL waits until IAP lets the smoke account through at URL, with sign's header, trying
# every 30 s for IAP_WAIT minutes, since new IAP grants take a few minutes to apply. Any answer but
# 401 or 403 means IAP let it through; the smoke run judges the rest.
iap_wait() {
  if [ "$DRY_RUN" = 1 ]; then
    note "would wait up to $IAP_WAIT minutes for IAP to let $SMOKE_EMAIL through at $1"
    return 0
  fi
  local code start=$SECONDS
  while :; do
    code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 30 -H "@$SECRET/header" "$1/" 2>/dev/null) || code=000
    case $code in
      401 | 403) ;;
      *) return 0 ;;
    esac
    [ $((SECONDS - start)) -lt $((IAP_WAIT * 60)) ] ||
      die "IAP still refuses $SMOKE_EMAIL at $1 (HTTP $code) after $IAP_WAIT minutes: does IAP let it in? No traffic moved"
    note "IAP answers HTTP $code: waiting for its grants to apply, up to $IAP_WAIT minutes"
    sleep 30
  done
}

# smoke URL runs the smoke run on URL, through IAP with sign's header, skipping SMOKE_SKIP's checks.
smoke() {
  say "The smoke run, on $1"
  local skip=()
  [ -z "$SMOKE_SKIP" ] || skip=(--skip "$SMOKE_SKIP")
  if [ "$DRY_RUN" = 1 ]; then
    printf '   would run: npm run smoke:remote --workspace @microquant/app -- --url %s --header-file <the JWT> --out %s%s\n' \
      "$1" "$WORK/smoke.json" "${SMOKE_SKIP:+ --skip $SMOKE_SKIP}" >&2
    return 0
  fi
  (cd "$ROOT" && command npm run --silent smoke:remote --workspace @microquant/app -- --url "$1" \
    --header-file "$SECRET/header" --out "$WORK/smoke.json" ${skip[@]+"${skip[@]}"})
}

# move REVISION moves all traffic to it, and tags its image LIVE_TAG_PREFIX-APP, so that a
# cleanup policy of the registry can keep what serves.
move() {
  run gcloud run services update-traffic "$SERVICE" --to-revisions="$1=100" --region="$REGION" --project="$PROJECT" --quiet
  note "$SERVICE: all traffic on $1"
  local image
  if [ "$DRY_RUN" = 1 ]; then
    image=${IMAGE:-$REGISTRY/static-server:TAG}
  else
    image=$(command gcloud run revisions describe "$1" --region="$REGION" --project="$PROJECT" --format=json |
      jq -r '.spec.containers[0].image // empty') || image=
  fi
  if [ -n "$image" ]; then
    run gcloud artifacts docker tags add "$image" "$REGISTRY/static-server:$LIVE_TAG_PREFIX-$APP" --quiet ||
      warn "$image isn't tagged $LIVE_TAG_PREFIX-$APP: the registry's cleanup may delete it"
  else
    warn "can't read $1's image to tag it $LIVE_TAG_PREFIX-$APP"
  fi
}

traffic() {
  local rev
  rev=$(revision "$TAG")
  say "Traffic to $rev"
  if [ "$EXISTS" = 1 ] && [ "$SMOKE" = 1 ] && [ "$SMOKE_TARGET" = live ]; then
    local url
    url=$(url_of)
    mask_url "$url"
    # Signed first, so that nothing between the move and the smoke run can stop it
    sign "$url"
    iap_wait "$url"
    move "$rev"
    if ! smoke "$url"; then
      [ -z "$LIVE_REV" ] || [ "$LIVE_REV" = "$rev" ] || move "$LIVE_REV"
      die "the smoke run failed on $rev: traffic is back on ${LIVE_REV:-what served before}"
    fi
    return 0
  fi
  move "$rev"
}

# cleanup deletes the releases that neither serve nor belong to the last KEEP revisions, the tags
# of the revisions it doesn't keep, and the shared files that no kept release names.
cleanup() {
  say "Cleaning up: keeping the live release and the last $KEEP revisions'"
  if [ "$DRY_RUN" = 1 ]; then
    note "would delete the releases/$APP/ folders that neither serve nor belong to the last $KEEP revisions,"
    note "the tags of the revisions before those, and the files under assets/ and pyodide/ that no kept"
    note "release names in its release.json"
    return 0
  fi
  local revisions kept=() rev release live
  revisions=$(command gcloud run revisions list --service="$SERVICE" --region="$REGION" --project="$PROJECT" \
    --sort-by=~metadata.creationTimestamp --format=json) || die "can't list $SERVICE's revisions"
  live=$(command gcloud run services describe "$SERVICE" --region="$REGION" --project="$PROJECT" --format=json |
    jq -r '[.status.traffic[]? | select(.percent > 0) | .revisionName] | join(" ")')
  # The last KEEP revisions, and any that has traffic. A failure here stops it, before it deletes.
  local selected
  selected=$(jq -r --argjson keep "$KEEP" --arg live " $live " '
    to_entries[] | .value.metadata.name as $name | select(.key < $keep or ($live | contains(" " + $name + " ")))
    | "\($name) \([.value.spec.containers[0].env[]? | select(.name == "RELEASE")][0].value // "")"' <<< "$revisions") ||
    die "can't read $SERVICE's revisions: nothing deleted"
  while read -r rev release; do
    [ -z "$release" ] || kept+=("$release")
  done <<< "$selected"
  # Never a release that serves, even if its revision's RELEASE can't be read
  for rev in $live; do
    release=$(release_of "$rev")
    { [ -n "$release" ] && [[ " ${kept[*]} " == *" $release "* ]]; } ||
      die "can't tell which release $rev serves: nothing deleted"
  done
  note "kept: ${kept[*]}"

  local folder name stale=()
  while read -r folder; do
    name=${folder%/}
    name=${name##*/}
    [[ " ${kept[*]} " == *" $name "* ]] || stale+=("$folder")
  done < <(command gcloud storage ls "$GS/releases/$APP/" 2>/dev/null | grep '/$' || true)
  if [ ${#stale[@]} -gt 0 ]; then
    run gcloud storage rm --recursive "${stale[@]}" --quiet
    note "deleted ${#stale[@]} releases"
  fi

  local tags
  tags=$(jq -r --argjson keep "$KEEP" --arg live " $live " --arg service "$SERVICE" '
    [to_entries[] | .value.metadata.name as $name | select(.key >= $keep and ($live | contains(" " + $name + " ") | not))
    | $name | ltrimstr($service + "-") | select(startswith("t-"))] | join(",")' <<< "$revisions") ||
    die "can't read $SERVICE's revisions"
  if [ -n "$tags" ]; then
    # Only the tags the service has: a revision deployed outside this script may have none
    tags=$(command gcloud run services describe "$SERVICE" --region="$REGION" --project="$PROJECT" --format=json |
      jq -r --arg drop ",$tags," '[.spec.traffic[]? | .tag // empty | . as $tag | select($drop | contains("," + $tag + ","))] | join(",")')
    [ -z "$tags" ] || run gcloud run services update-traffic "$SERVICE" --remove-tags="$tags" --region="$REGION" \
      --project="$PROJECT" --quiet >/dev/null
    [ -z "$tags" ] || note "removed the tags $tags"
  fi
  shared_cleanup
}

# shared_cleanup deletes the files under assets/ and pyodide/ that no release in the bucket names,
# once the stale releases are gone: every release left, of any app, is kept.
shared_cleanup() {
  local names=$SECRET/named app folder
  : > "$names"
  while read -r app; do
    while read -r folder; do
      if ! command gcloud storage cat "${folder}site/release.json" 2>/dev/null |
          jq -r '.files[].path | select(startswith("assets/") or startswith("pyodide/"))' >> "$names"; then
        warn "${folder} has no release.json: the shared files stay as they are"
        return 0
      fi
    done < <(command gcloud storage ls "$app" 2>/dev/null | grep '/$' || true)
  done < <(command gcloud storage ls "$GS/releases/" 2>/dev/null | grep '/$' || true)
  [ -s "$names" ] || { warn "no kept release names a shared file: the shared files stay as they are"; return 0; }
  LC_ALL=C sort -u -o "$names" "$names"

  # What's there, and of that, what no kept release names. When nothing there is named, something
  # is wrong with the listing, not the releases, since the live one's files are there: it stops.
  local listed=$SECRET/listed unnamed=$SECRET/unnamed
  { command gcloud storage ls "$GS/assets/**" 2>/dev/null || true; } | sed "s|^$GS/||" | LC_ALL=C sort -u > "$listed"
  LC_ALL=C comm -23 "$listed" "$names" > "$unnamed"
  if [ -s "$unnamed" ]; then
    [ "$(wc -l < "$unnamed")" -lt "$(wc -l < "$listed")" ] ||
      { warn "no file under assets/ is named by a kept release: the shared files stay as they are"; return 0; }
    sed "s|^|$GS/|" "$unnamed" | run gcloud storage rm --read-paths-from-stdin --quiet
    note "deleted $(wc -l < "$unnamed" | tr -d ' ') files under assets/"
  fi
  local folders=() stale=()
  while read -r folder; do
    folders+=("$folder")
    grep -qF "${folder#"$GS/"}" "$names" || stale+=("$folder")
  done < <(command gcloud storage ls "$GS/pyodide/" 2>/dev/null | grep '/$' || true)
  if [ ${#stale[@]} -gt 0 ] && [ ${#stale[@]} -lt ${#folders[@]} ]; then
    run gcloud storage rm --recursive "${stale[@]}" --quiet
    note "deleted ${stale[*]#"$GS/"}"
  elif [ ${#stale[@]} -gt 0 ] && [ "$PYODIDE" = mounted ]; then
    warn "no folder under pyodide/ is named by a kept release: they stay as they are"
  fi
}

rollback() {
  local rev
  rev=$(revision "$TAG")
  say "Rollback to $rev"
  if [ "$DRY_RUN" != 1 ]; then
    query gcloud run revisions describe "$rev" --region="$REGION" --project="$PROJECT" --format='value(metadata.name)' >/dev/null ||
      die "no revision $rev: nothing moved"
    query gcloud storage ls "$GS/releases/$APP/t-$TAG/site/index.html" >/dev/null ||
      die "the release t-$TAG is no longer in $GS: a cleanup deleted it once it was past the last KEEP revisions'. Nothing moved"
  fi
  ready
  move "$rev"
}

# live prints the tag t-TAG of the revision with all the traffic, as TAG, or nothing when the
# service doesn't exist or no one revision has it all. When that revision has no tag, as after a
# deploy at the same tag moved the tag to a revision with other settings, it reads the tag from the
# revision's name, SERVICE-t-TAG, which a hash of its settings may follow.
live() {
  if [ "$DRY_RUN" = 1 ]; then
    note "would read which revision of $SERVICE serves all the traffic" >&2
    return 0
  fi
  local found
  found=$(command gcloud run services list --region="$REGION" --project="$PROJECT" --filter="metadata.name=$SERVICE" \
    --format='value(metadata.name)') || die "can't list the services of $PROJECT"
  [ -n "$found" ] || return 0
  command gcloud run services describe "$SERVICE" --region="$REGION" --project="$PROJECT" --format=json |
    jq -r --arg prefix "$SERVICE-t-" '(.status.traffic // []) as $t
      | ([$t[] | select(.percent == 100)][0].revisionName // "") as $rev
      | ([$t[] | select(.revisionName == $rev) | .tag // empty | select(startswith("t-"))][0] // "") as $tag
      | if $rev == "" then empty
        elif $tag != "" then $tag | ltrimstr("t-")
        else $rev | select(startswith($prefix)) | ltrimstr($prefix) | sub("-[0-9a-f]{8}$"; "") end'
}

# record keeps the record of the smoke run that a deploy at TAG ran, from its results in OUT_DIR, at
# gs://BUCKET/env/APP/smoke.json: the tag, passed or failed, when, and the run that deployed, from
# GitHub Actions' variables. With SMOKE_LOG, a failed run also goes to that log, with APP in
# jsonPayload.environment, for an alert to match. It writes nothing when no smoke run ran, and only
# warns when it can't write.
record() {
  local tag=${TAG:-$(git -C "$ROOT" rev-parse --short HEAD)} results result file target payload run=
  [ -z "${GITHUB_RUN_ID:-}" ] || run=${GITHUB_SERVER_URL:-}/${GITHUB_REPOSITORY:-}/actions/runs/$GITHUB_RUN_ID
  results=$OUT_DIR/$APP/releases/t-$tag/smoke.json
  if [ ! -f "$results" ]; then
    echo "No smoke run at t-$tag: nothing to record"
    return 0
  fi
  result=$(jq -r 'if .ok == true then "passed" else "failed" end' "$results")
  file=$(mktemp)
  target=$GS/env/$APP/smoke.json
  jq -n --arg environment "$SERVICE" --arg tag "$tag" --arg result "$result" \
    --arg finished "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg run "$run" \
    '{environment: $environment, tag: $tag, result: $result, finished: $finished, run: $run}' > "$file"
  if run gcloud storage cp "$file" "$target" --content-type=application/json --quiet; then
    echo "Recorded the smoke run at t-$tag, $result, in $target"
  else
    echo "::warning::Couldn't record the smoke run in $target"
  fi
  rm -f "$file"
  if [ "$result" != failed ] || [ -z "$SMOKE_LOG" ]; then
    return 0
  fi
  payload=$(jq -nc --arg environment "$APP" --arg message "The smoke run on $SERVICE at t-$tag failed" \
    --arg tag "$tag" --arg run "$run" '{environment: $environment, message: $message, tag: $tag, run: $run}')
  if run gcloud logging write "$SMOKE_LOG" "$payload" --payload-type=json --severity=ERROR --project="$PROJECT" --quiet; then
    echo "Logged the failed smoke run to $SMOKE_LOG"
  else
    echo "::warning::Couldn't write the failed smoke run to the log $SMOKE_LOG: its alert won't fire"
  fi
}

summary() {
  say "Done"
  case $MODE in
    deploy | rollback)
      local url
      url=$(url_of)
      mask_url "$url"
      note "t-$TAG serves at $url"
      [ -z "$LIVE_RELEASE" ] || [ "$LIVE_RELEASE" = "t-$TAG" ] || note "To go back: ./cloud-run.sh rollback ${LIVE_RELEASE#t-}"
      ;;
  esac
  [ "$MODE" != deploy ] || [ "$DRY_RUN" = 1 ] || note "Files      $WORK"
}

main() {
  case $MODE in
    live) live; return ;;
    record) record; return ;;
  esac
  preflight
  work
  trap on_exit EXIT
  current
  case $MODE in
    deploy)
      [ "$EXISTS" = 1 ] || [ "$SMOKE_TARGET" = tag ] || die "SMOKE_TARGET=live needs the service: deploy it first with tag"
      image
      nginx_files
      upload
      deploy
      ready
      if [ "$SMOKE" = 1 ] && [ "$SMOKE_TARGET" = tag ]; then
        local url
        url=$(url_of "t-$TAG")
        [ -n "$url" ] || die "$SERVICE has no URL for the tag t-$TAG: no traffic moved"
        mask_url "$url"
        sign "$url"
        iap_wait "$url"
        smoke "$url" || die "the smoke run failed on t-$TAG: no traffic moved. Its results: $WORK/smoke.json"
      fi
      traffic
      cleanup
      ;;
    rollback)
      [ "$EXISTS" = 1 ] || die "no service $SERVICE"
      rollback
      ;;
    cleanup)
      [ "$EXISTS" = 1 ] || die "no service $SERVICE"
      cleanup
      ;;
  esac
  summary
}

main "$@"
