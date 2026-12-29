# Writes one line a minute about the server: free memory, load, memory and answer time of each app.
# It only looks: nothing in the apps, the database or the settings changes.
#   sudo nohup bash measure.sh run >/dev/null 2>&1 &     writes measure.log beside this file, stops by itself after 21 days
#   bash measure.sh report [from] [to]                   sums it up, from and to look like 2026-12-30T10:00 (India)
#   sudo bash measure.sh stop
cd "$(dirname "$0")" || exit 1
LOG=measure.log; LOCK=/tmp/anchorage-measure.lock; PART=/tmp/anchorage-measure.$$; export LC_ALL=C
if [ "$1" = run ]; then
  exec 9>> "$LOCK"; flock -n 9 || { echo "It is running already."; exit 0; }
  echo $$ > "$LOCK"; end=$(( $(date +%s) + 21 * 86400 )); every=${EVERY:-60}
  ms() { curl -s -o /dev/null -m 20 -w '%{http_code} %{time_total}' "$@" | awk '{print ($1 == 200) ? int($2 * 1000 + 0.5) : "FAIL"}'; }
  mb() { docker top "$1" -eo pid,rss 2>/dev/null | awk 'NR > 1 {s += $2} END {print int(s / 1024)}'; }
  free() { while read -r k v _; do [ "$k" = MemAvailable: ] && { echo $((v / 1024)); return; }; done < /proc/meminfo; }
  ticks() { read -r _ u n s i w q x st _ < /proc/stat; all=$((u + n + s + i + w + q + x + st)); idle=$((i + w)); }
  ticks; a=$all; b=$idle; c=$st; low=$(free)
  while now=$(date +%s); [ "$now" -lt "$end" ]; do
    next=$(( (now / every + 1) * every ))
    while [ "$(date +%s)" -lt "$next" ]; do f=$(free); [ "$f" -lt "$low" ] && low=$f; sleep 4; done
    ticks; d=$((all - a)); [ "$d" -gt 0 ] || d=1
    line="$(TZ=Asia/Kolkata date +%FT%H:%M) free=$low swap=$(awk '/^SwapTotal/ {t = $2} /^SwapFree/ {print int((t - $2) / 1024)}' /proc/meminfo) busy=$((100 - 100 * (idle - b) / d)) steal=$((100 * (st - c) / d))"
    a=$all; b=$idle; c=$st; low=$(free)
    line="$line server=$(mb platformAnchorageBackend) staff=$(mb platform_anchorage) guest=$(mb platformAnchorageCOS) copies=$(docker ps -q | wc -l)"
    line="$line t_server=$(ms -H 'room: check' http://localhost:8000/api/ordering/menu) t_staff=$(ms http://localhost:3000/admin/login) t_guest=$(ms 'http://localhost:3001/home?room=check')"
    echo "$line" >> "$LOG"
  done
elif [ "$1" = stop ]; then
  kill "$(cat "$LOCK")" && echo "stopped"
elif [ "$1" = report ]; then
  trap 'rm -f "$PART"' EXIT
  awk -v from="${2:-0}" -v to="${3:-9}" '$1 >= from && $1 <= to "~"' "$LOG" > "$PART"; n=$(wc -l < "$PART"); [ "$n" -gt 0 ] || { echo "no lines"; exit 1; }
  echo "$n minutes, $(head -1 "$PART" | cut -d' ' -f1) to $(tail -1 "$PART" | cut -d' ' -f1)"
  one() { grep -oE " $1=[0-9]+" "$PART" | cut -d= -f2 | sort -n; }
  at() { awk -v p="$1" '{v[NR] = $1} END {k = int(NR * p + 0.9999); print v[k < 1 ? 1 : k]}'; }
  sum() { echo "$1: middle $(one "$1" | at 0.5), 95 of 100 below $(one "$1" | at 0.95), highest $(one "$1" | tail -1)$2"; }
  echo "free memory in MB: lowest $(sort -t= -k2 -n "$PART" | head -3 | awk '{sub("free=", "", $2); printf "%s at %s, ", $2, $1}')middle $(one free | at 0.5)"
  echo "MB:"; for k in swap server staff guest; do sum $k; done
  echo "percent of the processor:"; for k in busy steal; do sum $k; done
  echo "milliseconds:"; for k in t_server t_staff t_guest; do sum $k ", failed $(grep -c "$k=FAIL" "$PART")"; done
fi
