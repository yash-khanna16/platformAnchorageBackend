#!/usr/bin/env bash
#
# Puts a version live that GitHub has built. Runs on the server, for all three apps.
#
#   bash ~/release.sh server 1a2b3c4          fetch it, test it beside the live version, then swap
#   bash ~/release.sh server 1a2b3c4 fetch    only fetch and unpack it, for example for its database scripts
#   bash ~/release.sh server undo             go back to the version that was live before
#
# The app is server, staff or guest. The number is the first 7 characters of the commit.
# The work itself is done by scripts/deploy.sh of that version. It goes on when the browser
# window closes, and writes to ~/release.log.

set -uo pipefail
stop() { printf '\nSTOPPED: %s\nNothing was changed. The live version is still running.\n' "$*"; exit 1; }

case "${1:-}" in
  server) APP=anchorage-backend;   LIVE=platformAnchorageBackend ;;
  staff)  APP=anchorage-staff-app; LIVE=platform_anchorage ;;
  guest)  APP=anchorage-guest-app; LIVE=platformAnchorageCOS ;;
  *) stop "which app? server, staff or guest." ;;
esac
WHAT="${2:-}"
[[ "$WHAT" =~ ^([0-9a-f]{7}|undo)$ ]] || stop "which version? The first 7 characters of its commit, or undo."

if [ -z "${LOGGED:-}" ]; then
  exec 9> /tmp/anchorage-release.lock
  if ! flock -n 9 || pgrep -f scripts/deploy.sh > /dev/null; then stop "another release is running. See it with: tail -n 30 -f ~/release.log"; fi
  LOGGED=yes nohup setsid -w bash "$0" "$@" > ~/release.log 2>&1 < /dev/null &
  tail --pid=$! -n +1 -f ~/release.log
  exit
fi

if docker info > /dev/null 2>&1; then D=(docker); else D=(sudo docker); fi
FOLDER=~/releases/"$APP-$WHAT"
rm -rf "$FOLDER"; mkdir -p "$FOLDER"

if [ "$WHAT" = undo ]; then
  "${D[@]}" cp "$LIVE:/app/scripts" - | tar -xf - -C "$FOLDER" || stop "I could not read the live version's own release script."
  exec bash "$FOLDER/scripts/deploy.sh" undo
fi

echo "Fetching $APP $WHAT..."
# The server's own role signs in, not a stored key.
export AWS_DEFAULT_REGION=ap-south-1 AWS_SHARED_CREDENTIALS_FILE=/dev/null AWS_CONFIG_FILE=/dev/null
STORE="$(aws sts get-caller-identity --query Account --output text)" || stop "the server may not sign in to AWS."
STORE="$STORE.dkr.ecr.$AWS_DEFAULT_REGION.amazonaws.com"
aws ecr get-login-password | "${D[@]}" login --username AWS --password-stdin "$STORE" > /dev/null 2>&1 || stop "the server may not open the store of built versions."
"${D[@]}" pull -q "$STORE/$APP:$WHAT" > /dev/null || stop "there is no built version $WHAT. Has GitHub finished building it?"
"${D[@]}" run --rm --network none --entrypoint tar "$STORE/$APP:$WHAT" --exclude=./node_modules --exclude=./.next -cf - . | tar -xf - -C "$FOLDER" || stop "I could not unpack it."
[ -f "$FOLDER/scripts/deploy.sh" ] || stop "it has no release script."
echo "        OK. Its files are in $FOLDER"
[ "${3:-}" = fetch ] && exit

BUILT="$STORE/$APP:$WHAT" exec bash "$FOLDER/scripts/deploy.sh"
