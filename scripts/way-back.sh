#!/usr/bin/env bash
#
# Puts earlier, stable versions live again, and later the newest ones. The versions that were live
# before still lie on this server, so nothing has to be built and it takes about a minute.
#
#   bash way-back.sh prepare   finds them, and gives each a second name, so that a clean-up can't
#                              take the last one away. Nothing that runs is touched.
#   bash way-back.sh fetch     builds the ones that "prepare" calls MISSING. 5 to 10 minutes each.
#   bash way-back.sh buffet    all three apps from before the buffet
#   bash way-back.sh logins    all three apps from before the staff logins
#   bash way-back.sh forward   what was live before the first step back
#
# Every version starts beside the live one first and has to pass its checks. If something goes wrong
# after the swap, the one that was live comes back by itself. The word "anyway" at the end swaps
# although a check fails. The database is never touched.

set -uo pipefail
trap '' HUP                                  # keep going if the browser tab closes

WHAT="${1:-}"; ANYWAY="${2:-}"
STAMP="$(date +%Y%m%d-%H%M%S)"
KNOWN="$HOME/.way-back.known"                # the fingerprint of every image, asked once
FROM="$HOME/.way-back.from"                  # what was live before the first step back
SETTINGS=""                                  # a file with passwords: deleted on exit
SWAPPING=""; BEFORE=""; POLICY=""; STARTED=""; BUILDING=""

declare -A CALLED=([server]="server   " [staff]="staff app" [guest]="guest app")
declare -A NAME=([server]=platformAnchorageBackend [staff]=platform_anchorage [guest]=platformAnchorageCOS)
declare -A KIND=([server]=anchorage-backend [staff]=anchorage-staff-app [guest]=anchorage-guest-app)
declare -A INSIDE=([server]=8000 [staff]=3000 [guest]=3000)
declare -A PAGE=([server]="/" [staff]="/admin/login" [guest]="/home?room=check")
declare -A CODE=(
  [server]="index.ts socket.ts controllers migrations models routes scripts service types"
  [staff]="app scripts middleware.ts"
  [guest]="app lib scripts"
)
declare -A BUFFET=([server]=924d790520 [staff]=68339ef29a [guest]=8b01a378d7)
declare -A LOGINS=([server]=641c170067 [staff]=0abec6efba [guest]=8b01a378d7)
declare -A SOURCE=([server]=platformAnchorageBackend [staff]=platformAnchorage [guest]=platformAnchorageCOS)
whole_commit() {
  case "$1" in
    641c170067) echo 55e29c030293bc1ee735a5608b874ff11a7d65d2 ;; 924d790520) echo c2fb1ae7d8e11d9206656179d79a65e0e019bd79 ;;
    0abec6efba) echo f35471ce06259b1052b44bd8feaf7491c78cfdf2 ;; 68339ef29a) echo b10fe14e876ed1eee95fd0abe6a779912c671a33 ;;
    8b01a378d7) echo aa847ab57ff42751782664747bba348e1578af82 ;;
  esac
}

commit_of() {
  case "$1" in
    641c170067) echo 55e29c0 ;; 924d790520) echo c2fb1ae ;; d540d4a4de) echo 2835047 ;; b8cc256d7b) echo 2feb1f6 ;; 151f8f244f) echo c1890a2 ;; 731f6165ce) echo f2cb634 ;;
    0abec6efba) echo f35471c ;; 68339ef29a) echo b10fe14 ;; 8b61980218) echo bfb6e54 ;; d474ca27bc) echo 2be8a3d ;; f1ac0edf16) echo 2aa7f79 ;; 409b31f94c) echo 6ca2939 ;;
    8b01a378d7) echo aa847ab ;; 55a7e1061b) echo 5da25f2 ;; 1b882f5dfb) echo e338fff ;; 3a86e089d9) echo df9d0dd ;;
    *) echo "with the fingerprint $1" ;;
  esac
}

if docker info >/dev/null 2>&1; then D=(docker); else D=(sudo docker); fi
say()     { printf '\n%s\n' "$*"; }
give_up() { printf '\nSTOPPED: %s\n' "$*"; exit 1; }
about()   { "${D[@]}" inspect -f "$2" "$1" 2>/dev/null; }
image_id() { "${D[@]}" image inspect -f '{{.Id}}' "$1" 2>/dev/null; }

print_of() {   # app, image: the fingerprint of the code inside
  local print; print="$(awk -v image="$2" '$1 == image { print $2; exit }' "$KNOWN" 2>/dev/null)"
  if [ -z "$print" ]; then
    print="$("${D[@]}" run --rm --network none --entrypoint sh "$2" -c "find ${CODE[$1]} -type f | LC_ALL=C sort | xargs cat | sha256sum" 2>/dev/null | cut -c1-10)"
    [ -n "$print" ] && echo "$2 $print" >> "$KNOWN"
  fi
  echo "$print"
}

images_of() {   # app: all its versions on this server, the newest first
  { "${D[@]}" images -q --no-trunc "${KIND[$1]}"
    for one in $("${D[@]}" ps -a --format '{{.Names}}' | grep -E "^${NAME[$1]}(_|$)"); do about "$one" '{{.Image}}'; done
  } | awk '!seen[$0]++'
}

find_version() {   # app, fingerprint
  local image
  for image in $(images_of "$1"); do
    [ "$(print_of "$1" "$image")" = "$2" ] && { echo "$image"; return 0; }
  done
  return 1
}

live_image() { about "${NAME[$1]}" '{{.Image}}'; }

is_up() {   # container, app: waits up to a minute for an answer
  local n
  for n in $(seq 1 60); do
    "${D[@]}" exec "$1" node -e 'require("http").get("http://localhost:'"${INSIDE[$2]}${PAGE[$2]}"'",r=>process.exit(r.statusCode===200?0:1)).on("error",()=>process.exit(1))' >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 1
}

# The staff app's own check has a made-up login, and a server with real logins refuses that.
STAFF_CHECK='
const token = process.env.CHECK_LOGIN || require("jsonwebtoken").sign({ email: "release-check", role: "admin" }, process.env.Secret_Key, { expiresIn: "3m" });
const get = (path, cookie) => fetch("http://localhost:3000" + path, { redirect: "manual", headers: cookie ? { cookie } : {}, signal: AbortSignal.timeout(20000) });
const check = (name, ok) => { if (!ok) process.exitCode = 1; console.log((ok ? "PASS  " : "FAIL  ") + name); };
(async () => {
  check("the login page opens", (await get("/admin/login")).status === 200);
  check("orders need a login", (await get("/admin/live-orders")).status !== 200);
  const orders = await get("/admin/live-orders", "admin=" + token);
  check("staff can load the orders", orders.status === 200 && Array.isArray((await orders.json()).orders));
})().catch((error) => check("the staff app answers (" + error.message + ")", false));'

passes_checks() {   # container, app
  local check failed=0 login
  if [ "$2" = staff ]; then
    login="$("${D[@]}" exec "${NAME[server]}" node scripts/check-login.mjs 2>/dev/null)" || login=""
    "${D[@]}" exec -e CHECK_LOGIN="$login" "$1" node -e "$STAFF_CHECK" || failed=1
  else
    for check in $("${D[@]}" exec "$1" sh -c 'ls scripts/smoke-*.mjs'); do
      if [ "$2" = server ]; then "${D[@]}" exec -e NODE_NO_WARNINGS=1 "$1" node --experimental-fetch "$check" http://localhost:8000 || failed=1
      else "${D[@]}" exec "$1" node "$check" http://localhost:3000 || failed=1; fi
    done
  fi
  [ "$failed" = 0 ] && return 0
  [ "$ANYWAY" = anyway ] && { echo "        A check failed. I go on, as you asked."; return 0; }
  return 1
}

# Names like "...:latest" that stood for one version now stand for another.
move_names() {   # from this image, to that one, app
  local name
  for name in $("${D[@]}" image inspect -f '{{range .RepoTags}}{{println .}}{{end}}' "$1" 2>/dev/null); do
    case "$name" in "${KIND[$3]}":*) ;; *) "${D[@]}" tag "$2" "$name" ;; esac
  done
}

put_back() {
  local app="$SWAPPING" name="${NAME[$SWAPPING]}"; SWAPPING=""
  say "Something went wrong, so I am putting back what was live..."
  if [ -n "$(about "$BEFORE" '{{.Id}}')" ]; then   # otherwise it still has its own name
    "${D[@]}" rm -f "$name" >/dev/null 2>&1
    "${D[@]}" rename "$BEFORE" "$name" >/dev/null 2>&1
  fi
  "${D[@]}" update --restart="$POLICY" "$name" >/dev/null 2>&1
  "${D[@]}" start "$name" >/dev/null
  if is_up "$name" "$app"; then echo "It is live again."; else echo "PROBLEM: it did not start. Run: ${D[*]} logs --tail 50 $name"; fi
}
tidy() {
  local app
  [ -n "$SWAPPING" ] && put_back
  for app in server staff guest; do "${D[@]}" rm -f "${NAME[$app]}_trial" >/dev/null 2>&1; done
  rm -f "$SETTINGS"
  [ -z "$BUILDING" ] || rm -rf "$BUILDING"
  [ -z "$STARTED" ] || { say "NOT FINISHED. Live now:"; show_live; }
}

swap() {   # app, image
  local app="$1" image="$2" name="${NAME[$1]}" tag trial=() ports=() ip host inside
  local title="${CALLED[$app]} $(commit_of "$(print_of "$app" "$image")")"
  if [ "$(live_image "$app")" = "$image" ] && [ "$(about "$name" '{{.State.Running}}')" = true ]; then echo "ok     $title is live already"; return 0; fi
  say "$title: starting it beside the live one..."
  tag="$("${D[@]}" image inspect -f '{{range .RepoTags}}{{println .}}{{end}}' "$image" | grep "^${KIND[$app]}:" | sort | head -n 1)"
  [ -n "$tag" ] || tag="$image"

  # The live container's own settings, also those that are newer than this version.
  "${D[@]}" inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$name" | grep -vE '^(PATH|NODE_VERSION|YARN_VERSION|HOME|HOSTNAME)=|^$' > "$SETTINGS"
  [ -s "$SETTINGS" ] && ! grep -qvE '^[A-Za-z_][A-Za-z0-9_]*=' "$SETTINGS" || give_up "I could not read the settings of $name. Nothing was changed."
  while IFS='|' read -r ip host inside; do
    [ -n "$host" ] && ports+=(-p "${ip:+$ip:}$host:${inside%/tcp}")
  done < <("${D[@]}" inspect -f '{{range $p, $b := .HostConfig.PortBindings}}{{range $b}}{{.HostIp}}|{{.HostPort}}|{{$p}}{{println}}{{end}}{{end}}' "$name")
  [ "${#ports[@]}" -gt 0 ] || give_up "I could not tell which port $name uses. Nothing was changed."
  POLICY="$(about "$name" '{{.HostConfig.RestartPolicy.Name}}')"

  [ "$app" = server ] && trial=(-e TRIAL=1)
  "${D[@]}" rm -f "${name}_trial" >/dev/null 2>&1
  "${D[@]}" run -d --name "${name}_trial" --env-file "$SETTINGS" ${trial[@]+"${trial[@]}"} "$tag" >/dev/null || give_up "$title did not start. It was not swapped in."
  is_up "${name}_trial" "$app" || { "${D[@]}" logs --tail 15 "${name}_trial"; give_up "$title did not answer. It was not swapped in."; }
  passes_checks "${name}_trial" "$app" || give_up "$title did not pass its checks. It was not swapped in."
  "${D[@]}" rm -f "${name}_trial" >/dev/null

  BEFORE="${name}_before_$STAMP"
  SWAPPING="$app"
  "${D[@]}" stop -t 5 "$name" >/dev/null || exit 1
  "${D[@]}" rename "$name" "$BEFORE" || exit 1
  "${D[@]}" update --restart=no "$BEFORE" >/dev/null || exit 1
  "${D[@]}" run -d --name "$name" --restart "$POLICY" --env-file "$SETTINGS" "${ports[@]}" \
    --log-opt max-size=20m --log-opt max-file=5 "$tag" >/dev/null || exit 1
  is_up "$name" "$app" || { "${D[@]}" logs --tail 15 "$name"; exit 1; }
  passes_checks "$name" "$app" >/dev/null || exit 1
  SWAPPING=""
  move_names "$(about "$BEFORE" '{{.Image}}')" "$image" "$app"
  echo "ok     $title is live"
}

show_live() { local app; for app in server staff guest; do echo "       ${CALLED[$app]} $(commit_of "$(print_of "$app" "$(live_image "$app")")")"; done; }

# ---- What to do
exec 9> "$HOME/.way-back.lock"; flock -n 9 || give_up "this script is running already."
trap tidy EXIT                               # only now, or a second one would tidy up under the first
trap 'exit 130' INT TERM
SETTINGS="$(umask 077 && mktemp)"
pgrep -f '^([^ ]*/)?bash ([^ ]*/)?scripts/deploy[.]sh' >/dev/null && give_up "a release is running. Nothing was changed."
for app in server staff guest; do
  [ -n "$(live_image "$app")" ] && continue
  last="$("${D[@]}" ps -a --format '{{.Names}}' | grep -E "^${NAME[$app]}_(before|undone)_" | head -n 1)"   # the newest first
  give_up "there is no container called ${NAME[$app]}. Nothing was changed.${last:+ This brings the last one back: ${D[*]} rename $last ${NAME[$app]} && ${D[*]} start ${NAME[$app]}}"
done

fetch() {   # app, fingerprint, name for the image: builds a version that isn't here any more
  local app="$1" print="$2" name="$3" folder log="/tmp/way-back-build-$STAMP.log"
  [ "$(df -Pm / | awk 'NR==2{print $4}')" -ge 5000 ] || give_up "less than 5 GB of disk is free. Nothing was built."
  [ "$(awk '/^(MemAvailable|SwapFree):/{sum += $2} END{print int(sum / 1024)}' /proc/meminfo)" -ge 1500 ] || give_up "less than 1500 MB of memory is free. Nothing was built."
  folder="$(mktemp -d "$HOME/way-back-build.XXXXXX")"; BUILDING="$folder"
  say "Building ${CALLED[$app]} $(commit_of "$print")..."
  curl -fsSL "https://github.com/yash-khanna16/${SOURCE[$app]}/archive/$(whole_commit "$print").tar.gz" | tar -xz --strip-components=1 -C "$folder" || give_up "I could not load the code. Nothing was built."
  [ "$(cd "$folder" && find ${CODE[$app]} -type f | LC_ALL=C sort | xargs cat | sha256sum | cut -c1-10)" = "$print" ] || give_up "this is not the code I expected. Nothing was built."
  "${D[@]}" build -t "$name" "$folder" > "$log" 2>&1 || { tail -n 15 "$log"; give_up "the build failed. Nothing that runs was touched."; }
  rm -rf "$folder" "$log"; BUILDING=""
  [ "$(print_of "$app" "$(image_id "$name")")" = "$print" ] || give_up "the new image does not hold the code I expected."
}

declare -A TO=()
missing=0
want() {   # way, the words for it: finds its three versions
  local app image print name
  for app in server staff guest; do
    if [ "$1" = buffet ]; then print="${BUFFET[$app]}"; else print="${LOGINS[$app]}"; fi
    name="${KIND[$app]}:stable-before-$1"
    if image="$(image_id "$name")" && [ "$(print_of "$app" "$image")" = "$print" ] || image="$(find_version "$app" "$print")"; then
      "${D[@]}" tag "$image" "$name"
      TO[$app]="$image"
      case "$WHAT" in prepare | fetch) echo "ok     ${CALLED[$app]} $(commit_of "$print") from before the $2 is here" ;; esac
    elif [ "$WHAT" = fetch ]; then
      fetch "$app" "$print" "$name"
      echo "ok     ${CALLED[$app]} $(commit_of "$print") from before the $2 is here again"
    else
      echo "MISSING ${CALLED[$app]} $(commit_of "$print") from before the $2 is not on this server"
      missing=1
    fi
  done
}

case "$WHAT" in
  prepare | fetch)
    echo "Live now:"; show_live; echo
    want buffet "buffet"
    want logins "staff logins"
    [ "$missing" = 0 ] && say "READY. Nothing that runs was touched." && exit 0
    give_up "not everything is here. Nothing that runs was touched. This builds what is missing: bash ~/way-back.sh fetch" ;;
  buffet) want buffet "buffet" ;;
  logins) want logins "staff logins" ;;
  forward)
    [ -s "$FROM" ] || give_up "nothing was taken back with this script, so I don't know where to go. Nothing was changed."
    for app in server staff guest; do
      TO[$app]="$(awk -v app="$app" '$1 == app { print $2 }' "$FROM")"
      [ -n "${TO[$app]}" ] && image_id "${TO[$app]}" >/dev/null || { echo "MISSING ${CALLED[$app]}, the version that was live before"; missing=1; }
    done ;;
  *) give_up "please say prepare, fetch, buffet, logins or forward." ;;
esac
[ "$missing" = 0 ] || give_up "so I changed nothing."

# The server tidies up old bookings at 00:00 and 12:00 on its own clock, 5:30 in India.
if [ "$(live_image server)" != "${TO[server]}" ]; then
  now=$(( $(date -u +%-H) * 60 + $(date -u +%-M) ))
  for job in 0 720; do
    left=$(( (job - now + 1440) % 1440 ))
    if [ "$left" -le 10 ] || [ "$left" -ge 1438 ]; then give_up "the daily clean-up runs around now. Please try again in 15 minutes. Nothing was changed."; fi
  done
fi

age_of() { case "$(print_of server "$1")" in "${LOGINS[server]}") echo 1 ;; "${BUFFET[server]}") echo 2 ;; *) echo 3 ;; esac; }
now="$(age_of "$(live_image server)")"; aim="$(age_of "${TO[server]}")"

# What is live now is what "forward" brings back. An app that went back before keeps what is written
# down for it, also when the way back stopped half-way.
is_stable() { case "$(print_of "$1" "$(live_image "$1")")" in "${BUFFET[$1]}" | "${LOGINS[$1]}") return 0 ;; *) return 1 ;; esac; }
if [ "$WHAT" != forward ]; then
  for app in server staff guest; do
    kept="$(awk -v app="$app" '$1 == app { print $2 }' "$FROM" 2>/dev/null)"
    if [ -z "$kept" ] || ! is_stable "$app"; then kept="$(live_image "$app")"; fi
    "${D[@]}" tag "$kept" "${KIND[$app]}:newest-before-way-back" 2>/dev/null   # so that no clean-up takes it
    echo "$app $kept"
  done > "$FROM.new" && mv "$FROM.new" "$FROM"
fi

# The old apps work with the new server, but never the other way round. A server that doesn't answer
# goes first in any case: without it the apps can't show that they work.
answers() { local n; for n in 1 2 3; do "${D[@]}" exec "${NAME[server]}" node -e 'require("http").get("http://localhost:8000/",r=>process.exit(r.statusCode===200?0:1)).on("error",()=>process.exit(1))' >/dev/null 2>&1 && return 0; sleep 1; done; return 1; }
if [ "$aim" -gt "$now" ]; then order="server staff guest"
elif ! answers; then echo "The live server doesn't answer, so it goes first."; order="server staff guest"
else order="staff guest server"; fi
STARTED=yes
for app in $order; do swap "$app" "${TO[$app]}"; done
STARTED=""

say "DONE. Live now:"; show_live
