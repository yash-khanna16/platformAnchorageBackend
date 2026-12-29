#!/usr/bin/env bash
#
# Puts this version of the backend live, safely.
#
#   bash scripts/deploy.sh         build it, test it beside the live version, then swap
#   bash scripts/deploy.sh undo    go back to the version that was live before
#
# With BUILT=<image> it takes a version that GitHub has built already, instead of
# building it here. scripts/release.sh in the server's repository does that.
#
# The live version is not touched until the new one has passed its checks, and it
# comes back by itself if anything goes wrong after the swap.

set -uo pipefail
trap '' HUP                                  # keep going if the browser tab closes

NAME="${NAME:-platformAnchorageBackend}"     # the live container
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STAMP="$(date +%Y%m%d-%H%M%S)"
IMAGE="anchorage-backend:$STAMP"
TRIAL="${NAME}_trial"
BEFORE="${NAME}_before_$STAMP"
BUILD_LOG="/tmp/anchorage-build-$STAMP.log"
SETTINGS="$(umask 077 && mktemp)"            # holds passwords: deleted on exit
SWAPPING=no

if docker info >/dev/null 2>&1; then D=(docker); else D=(sudo docker); fi

say()     { printf '\n%s\n' "$*"; }
give_up() { printf '\nSTOPPED: %s\nNothing was changed. The live version is still running.\n' "$*"; exit 1; }
about()   { "${D[@]}" inspect -f "$2" "$1" 2>/dev/null; }
ports_of() { about "$1" '{{range $p, $b := .HostConfig.PortBindings}}{{range $b}}{{println .HostPort}}{{end}}{{end}}'; }

is_up() {   # waits up to 40 seconds for the app inside a container to answer
  for _ in $(seq 1 40); do
    "${D[@]}" exec "$1" node -e 'require("http").get("http://localhost:8000/",r=>process.exit(r.statusCode===200?0:1)).on("error",()=>process.exit(1))' >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 1
}

passes_checks() {   # every scripts/smoke-*.mjs has to pass
  local check
  for check in "$HERE"/scripts/smoke-*.mjs; do
    "${D[@]}" exec -e NODE_NO_WARNINGS=1 "$1" node --experimental-fetch "scripts/$(basename "$check")" http://localhost:8000 || return 1
  done
}

# Names like "...:latest" that stood for one version now stand for another.
move_names() {   # from this image, to that one
  local name
  for name in $("${D[@]}" image inspect -f '{{range .RepoTags}}{{println .}}{{end}}' "$1" 2>/dev/null); do
    case "$name" in "${IMAGE%:*}":*) ;; *) "${D[@]}" tag "$2" "$name" ;; esac
  done
}

put_back() {
  SWAPPING=no
  say "Something went wrong, so I am putting the old version back..."
  "${D[@]}" rm -f "$NAME" >/dev/null 2>&1
  "${D[@]}" rename "$BEFORE" "$NAME" >/dev/null 2>&1
  "${D[@]}" update --restart="$POLICY" "$NAME" >/dev/null 2>&1
  "${D[@]}" start "$NAME" >/dev/null
  if is_up "$NAME"; then say "The old version is live again."; else say "PROBLEM: the old version did not start. Run: ${D[*]} logs --tail 50 $NAME"; fi
}

tidy() {
  [ "$SWAPPING" = yes ] && put_back
  "${D[@]}" rm -f "$TRIAL" >/dev/null 2>&1
  rm -f "$SETTINGS"
}
trap tidy EXIT
trap 'exit 130' INT TERM

[ "$(about "$NAME" '{{.State.Running}}')" = true ] || give_up "I could not find a running container called $NAME."
POLICY="$(about "$NAME" '{{.HostConfig.RestartPolicy.Name}}')"

if [ "${1:-}" = undo ]; then
  BEFORE="$("${D[@]}" ps -a --format '{{.Names}}' | grep "^${NAME}_before_" | sort | tail -1)"
  [ -n "$BEFORE" ] || give_up "there is no earlier version from this script to go back to."
  say "Going back to $BEFORE..."
  "${D[@]}" stop -t 5 "$NAME" >/dev/null
  "${D[@]}" update --restart=no "$NAME" >/dev/null
  "${D[@]}" rename "$NAME" "${NAME}_undone_$STAMP"
  move_names "$(about "${NAME}_undone_$STAMP" '{{.Image}}')" "$(about "$BEFORE" '{{.Image}}')"
  "${D[@]}" rename "$BEFORE" "$NAME"
  "${D[@]}" update --restart="$POLICY" "$NAME" >/dev/null
  "${D[@]}" start "$NAME" >/dev/null
  is_up "$NAME" && say "DONE. The earlier version is live again." && exit 0
  say "PROBLEM: it did not start. Run: ${D[*]} logs --tail 50 $NAME"; exit 1
fi

# ---- 1. Is it safe to start? -------------------------------------------------
say "1 of 4  Checking the server..."
[ "$(about "$NAME" '{{len .Mounts}}')" = 0 ] || give_up "the live container uses extra storage that this script does not know about."
case "$(about "$NAME" '{{.HostConfig.NetworkMode}}')" in default|bridge) ;; *) give_up "the live container uses a network this script does not know about." ;; esac
[ "$(df -Pm / | awk 'NR==2{print $4}')" -ge 3000 ] || give_up "less than 3 GB of disk is free."

# The backend tidies up old bookings at 00:00 and 12:00 on its own clock. Two copies
# must not run at that moment.
read -r hour minute < <("${D[@]}" exec "$NAME" date '+%-H %-M')
for job in 0 720; do
  left=$(( (job - (hour * 60 + minute) + 1440) % 1440 ))
  if [ "$left" -le 10 ] || [ "$left" -ge 1438 ]; then give_up "the daily clean-up runs around now. Please try again in 15 minutes."; fi
done

# Copy the live container's own settings, so nothing has to be typed again.
"${D[@]}" inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$NAME" | grep -vE '^(PATH|NODE_VERSION|YARN_VERSION|HOME|HOSTNAME)=|^$' > "$SETTINGS"
# A release can add or change one setting: ADD_SETTING="NAME=value" bash scripts/deploy.sh
if [ -n "${ADD_SETTING:-}" ]; then
  others="$(grep -v "^${ADD_SETTING%%=*}=" "$SETTINGS")"
  printf '%s\n' "$others" "$ADD_SETTING" > "$SETTINGS"
fi
grep -qvE '^[A-Za-z_][A-Za-z0-9_]*=' "$SETTINGS" && give_up "one of the live settings is in a format this script cannot copy."
grep -q '^DB_HOST=' "$SETTINGS" && grep -q '^JWT_SECRET_KEY=' "$SETTINGS" || give_up "I could not read the live settings."
PORTS=(); HOST_PORT=""
while IFS='|' read -r ip host inside; do
  [ -n "$host" ] || continue
  PORTS+=(-p "${ip:+$ip:}$host:${inside%/tcp}"); HOST_PORT="$host"
done < <("${D[@]}" inspect -f '{{range $p, $b := .HostConfig.PortBindings}}{{range $b}}{{.HostIp}}|{{.HostPort}}|{{$p}}{{println}}{{end}}{{end}}' "$NAME")
[ -n "$HOST_PORT" ] || give_up "I could not tell which port the live container uses."
echo "        OK. $(wc -l < "$SETTINGS") settings copied, port $HOST_PORT."

# ---- 2. Build ----------------------------------------------------------------
if [ -n "${BUILT:-}" ]; then
  say "2 of 4  Taking the version that GitHub has built..."
  "${D[@]}" tag "$BUILT" "$IMAGE" || give_up "there is no $BUILT on this server."
  "${D[@]}" rmi "$BUILT" >/dev/null      # only the name: that one must never move to a later version
else
  say "2 of 4  Building the new version. This takes a few minutes..."
  "${D[@]}" build -t "$IMAGE" "$HERE" > "$BUILD_LOG" 2>&1 || { tail -15 "$BUILD_LOG"; give_up "the build failed."; }
fi
echo "        OK."

# ---- 3. Test it beside the live version --------------------------------------
say "3 of 4  Testing the new version. The live one is still serving everyone..."
"${D[@]}" rm -f "$TRIAL" >/dev/null 2>&1
"${D[@]}" run -d --name "$TRIAL" --env-file "$SETTINGS" -e TRIAL=1 "$IMAGE" >/dev/null || give_up "the new version did not start."
is_up "$TRIAL" || { "${D[@]}" logs --tail 15 "$TRIAL"; give_up "the new version did not answer."; }
passes_checks "$TRIAL" || give_up "the new version did not pass its checks."
"${D[@]}" rm -f "$TRIAL" >/dev/null

# ---- 4. Swap -----------------------------------------------------------------
say "4 of 4  Swapping it in. The site pauses for a few seconds..."
SWAPPING=yes
"${D[@]}" stop -t 5 "$NAME" >/dev/null || exit 1
"${D[@]}" rename "$NAME" "$BEFORE" || exit 1
"${D[@]}" update --restart=no "$BEFORE" >/dev/null || exit 1
"${D[@]}" run -d --name "$NAME" --restart "$POLICY" --env-file "$SETTINGS" "${PORTS[@]}" \
  --log-opt max-size=20m --log-opt max-file=5 "$IMAGE" >/dev/null || exit 1
is_up "$NAME" || { "${D[@]}" logs --tail 15 "$NAME"; exit 1; }
passes_checks "$NAME" || exit 1
curl -fsS -m 10 -o /dev/null "http://localhost:$HOST_PORT/" || exit 1
SWAPPING=no
move_names "$(about "$BEFORE" '{{.Image}}')" "$IMAGE"

# Old stopped copies that restart by themselves fight for the same port after a server
# reboot, and an old version can win. This covers the websites' old copies too.
busy="$(for c in $("${D[@]}" ps -q); do ports_of "$c"; done)"
changed=0
for c in $("${D[@]}" ps -aq --filter status=exited --filter status=created); do
  [ "$(about "$c" '{{.HostConfig.RestartPolicy.Name}}')" = always ] || continue
  for port in $(ports_of "$c"); do
    grep -qx "$port" <<< "$busy" || continue
    "${D[@]}" update --restart=no "$c" >/dev/null && changed=$((changed + 1))
    break
  done
done
[ "$changed" -gt 0 ] && echo "        $changed old copies would have started again after a reboot. Turned that off."

say "DONE. The new version is live."
echo "If anything looks wrong, go back with:  bash $HERE/scripts/deploy.sh undo"
