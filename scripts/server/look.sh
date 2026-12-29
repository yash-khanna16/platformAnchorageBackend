# Reads only. Changes nothing. Prints no settings, no names of guests, no visitors' addresses.
part() { printf '\n== %s\n' "$*"; }
D="sudo docker"; SITE=platformanchorage.com
T=$(curl -s -m 3 -X PUT http://169.254.169.254/latest/api/token -H "X-aws-ec2-metadata-token-ttl-seconds: 60")
meta() { curl -s -f -m 3 -H "X-aws-ec2-metadata-token: $T" "http://169.254.169.254/latest/meta-data/$1" | tr -s '\n ' ' ' | cut -c1-200; echo; }
part machine
for k in instance-type placement/availability-zone public-ipv4 local-ipv4 iam/info; do printf '%s: ' "$k"; meta $k; done
. /etc/os-release; echo "$PRETTY_NAME, kernel $(uname -r), on since $(uptime -s), load $(cut -d' ' -f1-3 /proc/loadavg), $(nproc) processors"
part memory in MB; free -m; echo "pressure: $(head -1 /proc/pressure/memory 2>/dev/null)"; swapon --show
part disk; df -hT / | tail -1; $D system df
part apps now; $D stats --no-stream --format '{{.Name}}  {{.MemUsage}}  {{.CPUPerc}}'
for c in $($D ps -q --no-trunc); do
  n=$($D inspect -f '{{.Name}} up since {{.State.StartedAt}}' $c | cut -c1-60)
  own=$($D exec $c sh -c 'awk "/^(VmRSS|VmHWM)/{a[\$1]+=\$2} END{print int(a[\"VmRSS:\"]/1024), \"MB now, highest\", int(a[\"VmHWM:\"]/1024), \"MB\"}" /proc/[0-9]*/status 2>/dev/null')
  echo "$n: $own"
done
part biggest programs in MB; ps -eo rss,comm --sort=-rss | awk 'NR>1 && NR<16{printf "%d %s, ", $1/1024, $2} END{print ""}'
part what starts after a restart
for s in docker containerd nginx certbot-renew.timer snap.certbot.renew.timer crond; do echo "$s: $(systemctl is-enabled $s 2>/dev/null || true) $(systemctl is-active $s 2>/dev/null || true)"; done
$D ps -a --format '{{.Names}}' | while read -r c; do $D inspect -f '{{.HostConfig.RestartPolicy.Name}} {{.State.Status}} {{.Name}}' "$c" </dev/null; done | awk '{k=$1" "$2; n[k]++; if ($1=="always" || $1=="unless-stopped") l[k]=l[k]" "$3} END{for (k in n) print n[k], k, l[k]}'
echo "failed: $(systemctl --failed --no-legend | awk '{print $1, $2}' | tr '\n' ' ')"
echo "disk table: $(sudo findmnt --verify 2>&1 | tail -1)"; echo "timed jobs: $(sudo sh -c 'cat /var/spool/cron/* 2>/dev/null' | grep -vcE '^#|^$') own ($(sudo sh -c 'cat /var/spool/cron/* 2>/dev/null' | grep -oE 'certbot|logrotate|docker|[a-zA-Z0-9_-]+\.(sh|js|py)' | sort -u | tr '\n' ' ')), $(ls /etc/cron.d 2>/dev/null | tr '\n' ' ')"
part network; ip -4 -br addr | grep -v docker | grep -v '^br-'; echo "helpers: $(rpm -qa 2>/dev/null | grep -E 'net-utils|dhcp|networkd' | tr '\n' ' ')"
echo "doors open: $(sudo ss -ltnH | awk '{print $4}' | sort -u | tr '\n' ' ')"; echo "docker: $(sudo cat /etc/docker/daemon.json 2>/dev/null | tr -d '\n')"
part how the apps find each other, and names of settings that hold this server\'s address
A=$(meta public-ipv4 | tr -d ' ')
for c in $($D ps --format '{{.Names}}'); do e=$($D inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$c"); echo "$c: $(grep -E '^(NEXT_PUBLIC_)?BACKEND_URL=' <<< "$e" | sed 's#//[^/@]*@#//#' | tr '\n' ' ') own address in: $([ -n "$A" ] && grep -F "$A" <<< "$e" | cut -d= -f1 | tr '\n' ' ')"; done
part web server; sudo nginx -T 2>/dev/null | grep -E '^\s*(server_name|proxy_pass|listen|ssl_certificate |access_log|limit_req|proxy_read_timeout|keepalive)' | tr -s ' ' | sort | uniq -c
for f in $(sudo nginx -T 2>/dev/null | grep -oE 'ssl_certificate [^;]+' | awk '{print $2}' | sort -u); do echo "$f $(sudo openssl x509 -in "$f" -noout -enddate) $(sudo openssl x509 -in "$f" -noout -text | grep -oE 'DNS:[^,]+' | tr '\n' ' ')"; done
part names; N=$(dig +short NS $SITE | head -1); echo "managed at: $(dig +short NS $SITE | tr '\n' ' ')"
for h in "" www. orders. api. test. admin.; do dig +noall +answer "$h$SITE" "@${N:-8.8.8.8}" | awk '{print $1, "kept for", $2, "s:", $4, $5}'; done
part visits per hour of the day, India, newest full log
L=$(sudo sh -c 'ls -t /var/log/nginx/access.log-* /var/log/nginx/access.log.1* 2>/dev/null' | head -1); echo "$L"
sudo sh -c "zcat -f '${L:-/var/log/nginx/access.log}'" | awk '{split($4,t,":"); h=t[2]; z=$5; m=h*60+t[3]; if (z ~ /^\+0000/) m+=330; n[int(m/60)%24]++} END{for (i=0;i<24;i++) printf "%02d:%d ", i, n[i]; print ""}'
part tools; { command -v aws >/dev/null && aws --version || echo "no aws program"; } 2>&1 | cut -c1-40; $D version --format '{{.Server.Version}}'; $D buildx version 2>/dev/null | cut -c1-60; python3 --version
part end
