# The list of name servers of the site has one entry that is no name server but an address. Runs in CloudShell.
#   python3 name-servers.py       only shows the list
#   python3 name-servers.py do    takes out the entries that are bare addresses, nothing else
# Way back: the list as it was is printed, and "python3 name-servers.py put <entry>" adds one again.
import boto3, re, sys
SITE = "platformanchorage.com."; WHAT = (sys.argv[1:] or ["show"])[0]; r = boto3.client("route53")
zone = [z["Id"] for z in r.list_hosted_zones_by_name(DNSName=SITE)["HostedZones"] if z["Name"] == SITE and not z["Config"].get("PrivateZone")]
if len(zone) != 1: sys.exit("STOPPED: the names are not managed here.")
right = {n.rstrip(".") for n in r.get_hosted_zone(Id=zone[0])["DelegationSet"]["NameServers"]}   # what AWS itself gave this site
now = lambda: next(x for x in r.list_resource_record_sets(HostedZoneId=zone[0], StartRecordName=SITE, StartRecordType="NS")["ResourceRecordSets"] if x["Type"] == "NS" and x["Name"] == SITE)
def save(values, x): r.change_resource_record_sets(HostedZoneId=zone[0], ChangeBatch={"Changes": [{"Action": "UPSERT", "ResourceRecordSet": {**x, "ResourceRecords": [{"Value": v} for v in values]}}]})
x = now(); values = [v["Value"] for v in x["ResourceRecords"]]; print("now:", *values, f"(kept for {x['TTL']} s)")
if WHAT == "do":
    keep = [v for v in values if not re.fullmatch(r"[0-9.]+", v)]
    if keep == values: sys.exit("There is nothing to take out.")
    if {k.rstrip(".") for k in keep} != right: sys.exit("STOPPED: the rest is not the list that AWS gave this site: " + " ".join(sorted(right)))
    save(keep, x)
elif WHAT == "put": save(values + [sys.argv[2]], x)
if WHAT != "show": print("after:", *[v["Value"] for v in now()["ResourceRecords"]])
