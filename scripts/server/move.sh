#!/usr/bin/env bash
#
# Moves the apps to a second server without a break. Runs on both servers.
#
#   bash move.sh check          can this machine reach all the server app needs? Sends and writes nothing.
#   bash move.sh first          on the new one, while it is still cut off: puts the copied server app to sleep,
#                               makes 2 GB of reserve memory and reads the whole disk once (the first reading is slow)
#   bash move.sh ready <other>  on the new one: passes port 8000 on to the server app of the other machine, then checks
#   bash move.sh take <other>   on the one that gets the server app: waits until the other one has let go, then starts it
#   bash move.sh give <other>   on the one that has it: lets go, waits for the other one, and passes port 8000 on
#   bash move.sh take <other> alone   only if the other machine is broken and switched off: starts it here at once
#   bash move.sh show           who does what here
#
# <other> is the private address of the other machine. The server app sends emails and tidies up
# by itself, so it must never run on both machines at once. "take" is started first, then "give".
# The same two lines with the roles swapped bring it back.

set -uo pipefail
APP=platformAnchorageBackend; PASS=${APP}_pass_on; WEB="platform_anchorage platformAnchorageCOS"; READING=~/move-disk.log
if docker info > /dev/null 2>&1; then D=(docker); else D=(sudo docker); fi
stop()    { printf 'STOPPED: %s\n' "$*"; exit 1; }
runs()    { [ "$("${D[@]}" inspect -f '{{.State.Running}}' "$1" 2>/dev/null)" = true ]; }
code()    { curl -s -o /dev/null -m "${2:-3}" -w '%{http_code}' "$1" 2>/dev/null; }
answers() { [ "$(code "http://$1:8000/" 2)" = 200 ]; }
wait_for() { local end=$((SECONDS + $2)); while [ $SECONDS -lt $end ]; do answers "$1" && return 0; sleep 0.2; done; return 1; }
clock()   { TZ=Asia/Kolkata date +%H:%M:%S; }
sleep_app() { "${D[@]}" update --restart=no $APP > /dev/null; "${D[@]}" stop -t 5 $APP > /dev/null; }
wake_app()  { "${D[@]}" start $APP > /dev/null && "${D[@]}" update --restart=always $APP > /dev/null; }
no_pass_on() { "${D[@]}" rm -f $PASS > /dev/null 2>&1; }
pass_on() {   # everything that comes in on port 8000 goes to the other machine and back
  "${D[@]}" run -d --name $PASS --restart always -p 8000:8000 --log-opt max-size=1m "$("${D[@]}" inspect -f '{{.Image}}' $APP)" node -e '
    const net = require("net"), other = process.argv[1];
    net.createServer((a) => { a.on("error", () => a.destroy()); a.setNoDelay(); a.once("data", (first) => {
      if (first.includes("GET /who-has-the-server-app")) return a.end("HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 14\r\n\r\nI only pass on");
      const b = net.connect(8000, other); b.setNoDelay(); b.write(first); a.pipe(b); b.pipe(a);
      for (const [x, y] of [[a, b], [b, a]]) { x.on("error", () => y.destroy()); x.on("close", () => y.destroy()); } }); }).listen(8000)' "$1" > /dev/null
}
check() {   # the same connections as the server app, with its own settings, from a container that starts nothing else
  local set; set="$(umask 077 && mktemp)"; trap 'rm -f "'"$set"'"' EXIT
  "${D[@]}" inspect -f '{{range .Config.Env}}{{println .}}{{end}}' $APP | grep -vE '^(PATH|NODE_VERSION|YARN_VERSION|HOME|HOSTNAME)=|^$' > "$set"
  "${D[@]}" run --rm -i --env-file "$set" "$("${D[@]}" inspect -f '{{.Image}}' $APP)" node - 2>/dev/null <<'EOF'
const e = process.env, mail = (host, user, pass) => require("nodemailer").createTransport({ host, port: 587, auth: { user, pass }, connectionTimeout: 8000 }).verify();
const tries = {
  "database": async () => {
    const db = new (require("pg").Pool)({ user: e.DB_USER, password: e.DB_PASSWORD, host: e.DB_HOST, port: e.DB_PORT, database: e.DB_DATABASE, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 8000 });
    await db.query("select 1"); const start = process.hrtime.bigint(); for (let n = 0; n < 50; n++) await db.query("select 1"); await db.end();
    return (Number(process.hrtime.bigint() - start) / 50e6).toFixed(1) + " ms per question"; },
  "emails about stays": () => mail("smtp.mailgun.org", e.NODE_MAIL_USER, e.NODEMAILER_PASSWORD),
  "emails about orders": () => mail("us3.smtp.mailhostbox.com", e.COS_EMAIL_USER, e.COS_EMAIL_PASSWORD),
  "ID photos": () => new (require("aws-sdk").S3)({ region: e.AWS_REGION, accessKeyId: e.AWS_ACCESS_KEY_ID, secretAccessKey: e.AWS_SECRET_ACCESS_KEY, maxRetries: 0, httpOptions: { connectTimeout: 8000, timeout: 8000 } })
    .headObject({ Bucket: e.AWS_BUCKET_NAME, Key: "no-such-photo" }).promise().catch((x) => { if (x.statusCode !== 404 && x.statusCode !== 403) throw x; return "answers " + x.statusCode; }),
};
(async () => { let bad = 0;
  for (const [what, go] of Object.entries(tries)) await go().then((r) => console.log(what.padEnd(20), "OK", typeof r === "string" ? r : ""), (x) => { bad = 1; console.log(what.padEnd(20), "NO", x.code || x.message); });
  process.exit(bad); })();
EOF
}
show() {
  runs $APP && echo "The server app runs HERE."; runs $PASS && echo "The server app runs on the other machine, port 8000 is passed on to $("${D[@]}" inspect -f '{{index .Config.Cmd 3}}' $PASS)."
  for c in $WEB; do runs $c && echo "$c runs here and finds the server at $("${D[@]}" exec $c node -e 'require("dns").lookup(new URL(process.env.BACKEND_URL || process.env.NEXT_PUBLIC_BACKEND_URL).hostname, (e, a) => console.log(e ? e.code : a))')."; done
  echo "server $(code http://localhost:8000/), staff $(code http://localhost:3000/admin/login 20), guest $(code 'http://localhost:3001/home?room=check' 20), menu $(curl -s -m 20 -H 'room: check' http://localhost:8000/api/ordering/menu | head -c 16)..."
  [ ! -f $READING ] || echo "disk: $(cat $READING)"
}
quiet_time() {   # the clock of the server app: daily jobs at 5:30 am and pm in India, welcome emails mostly at full and half hours
  local m=$(( ( $(date -u +%-H) * 60 + $(date -u +%-M) ) % 720 )); [ $m -ge 15 ] && [ $m -le 705 ] || stop "the daily jobs run around now. Please wait half an hour."
  [ $((m % 30)) -ge 1 ] && [ $((m % 30)) -le 28 ] || stop "an email may be due at the full or half hour. Please wait two minutes."
}
OTHER="${2:-}"
case "${1:-}" in ready|take|give) [[ "$OTHER" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || stop "the private address of the other machine is missing." ;; esac

case "${1:-}" in
  check) check ;;
  first)
    [ "$(code http://1.1.1.1/ 4)" = 000 ] || stop "this machine can reach the internet, so it is not the new one, or its doors are open already. Nothing was changed."
    sleep_app; runs $APP && stop "the server app still runs."
    for c in $("${D[@]}" ps -aq --filter status=exited --filter status=created); do "${D[@]}" update --restart=no "$c" > /dev/null; done
    for c in $("${D[@]}" ps --format '{{.Names}}' | grep -vxF -e ${WEB// / -e }); do "${D[@]}" update --restart=no "$c" > /dev/null; "${D[@]}" stop -t 2 "$c" > /dev/null; echo "$c had started here too and sleeps now."; done
    if [ -z "$(swapon --show)" ]; then
      sudo dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none && sudo chmod 600 /swapfile && sudo mkswap /swapfile > /dev/null && sudo swapon /swapfile || stop "I could not make the reserve memory."
      echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab > /dev/null; echo 'vm.swappiness=10' | sudo tee /etc/sysctl.d/90-reserve-memory.conf > /dev/null; sudo sysctl -q -p /etc/sysctl.d/90-reserve-memory.conf
    fi
    echo "being read since $(clock)" > $READING; nohup bash "$0" read-disk > /dev/null 2>&1 < /dev/null &
    echo "The copied server app sleeps and stays asleep after a restart. Reserve memory: $(swapon --show=SIZE --noheadings | tr -d ' ')."
    echo "The disk is being read once now, about 10 to 30 minutes. \"bash move.sh show\" says when it is done."
    ;;
  read-disk)
    disk=/dev/$(lsblk -no PKNAME "$(findmnt -no SOURCE /)" | head -1); part=$(( $(sudo blockdev --getsize64 "$disk") / 4194304 + 1 ))
    for n in 0 1 2 3; do sudo dd if="$disk" of=/dev/null bs=1M iflag=direct skip=$((n * part)) count=$part status=none & done; wait
    echo "read once, done at $(clock)" > $READING
    ;;
  ready)
    runs $APP && stop "the server app runs on this machine. This line is for the other one."
    answers "$OTHER" || stop "the server app of $OTHER does not answer here."
    no_pass_on; pass_on "$OTHER" || stop "I could not pass port 8000 on."
    # The web apps look for the server under its public name. Here they take this machine, also before the name leads here.
    for c in $WEB; do
      name="$("${D[@]}" exec $c node -p 'new URL(process.env.BACKEND_URL || process.env.NEXT_PUBLIC_BACKEND_URL).hostname')"; own="$("${D[@]}" inspect -f '{{range .NetworkSettings.Networks}}{{.Gateway}}{{end}}' $c)"
      [[ "$name $own" =~ ^[a-z0-9.-]+\ [0-9.]+$ ]] && "${D[@]}" exec -u 0 $c sh -c 'grep -v " $1\$" /etc/hosts > /tmp/hosts; echo "$2 $1" >> /tmp/hosts; cat /tmp/hosts > /etc/hosts; rm /tmp/hosts' x "$name" "$own" || stop "I could not point $c to this machine."
    done
    wait_for localhost 15; show; check
    ;;
  take)
    runs $APP && stop "the server app runs here already."
    if [ "${3:-}" = alone ]; then
      answers "$OTHER" && stop "$OTHER is working. Switch it off first, or leave out the word alone."
      no_pass_on; wake_app; wait_for localhost 40 || stop "PROBLEM: it did not start. Look at: ${D[*]} logs --tail 50 $APP"
      echo "$(clock) DONE. The server app runs here now."; exit 0
    fi
    quiet_time
    runs $PASS || stop "run \"move.sh ready $OTHER\" first."
    answers "$OTHER" || stop "the server app of $OTHER does not answer."
    check || stop "this machine does not reach everything the server app needs. Nothing was changed."
    echo "$(clock) Ready. Now run on the other machine:  bash move.sh give <private address of this one>"
    for n in $(seq 3000); do answers "$OTHER" || { sleep 0.3; answers "$OTHER" || break; }; sleep 0.2; [ $n = 3000 ] && stop "nothing happened for a long time. Nothing was changed."; done
    echo "$(clock) The other one has let go. Starting here..."
    no_pass_on
    if wake_app && wait_for localhost 25; then echo "$(clock) DONE. The server app runs here now."; exit 0; fi
    sleep_app; pass_on "$OTHER"; stop "it did not start here. It sleeps again, and the other machine takes it back by itself."
    ;;
  give)
    quiet_time; runs $APP || stop "the server app does not run here."
    [ "$(code "http://$OTHER:8000/")" = 200 ] || stop "$OTHER is not ready."
    echo "$(clock) Letting go..."
    sleep_app
    if wait_for "$OTHER" 40; then pass_on "$OTHER"; wait_for localhost 15; echo "$(clock) DONE. The server app runs on $OTHER, and whoever still comes here is passed on."; exit 0; fi
    echo "$(clock) $OTHER did not take over, so I start it here again..."
    wake_app; wait_for localhost 40 && stop "nothing was moved. The server app runs here as before."
    stop "PROBLEM: it did not start here either. Look at: ${D[*]} logs --tail 50 $APP"
    ;;
  show|"") show ;;
  *) stop "check, first, ready, take, give or show?" ;;
esac
