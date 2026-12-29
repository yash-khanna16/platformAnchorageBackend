# A second, smaller server beside today's one, step by step, from CloudShell. Any step can be run again.
# Before the first step:  export SERVER=<the id of today's server, i-...>
# Another one later, for example from the kept copy when a server is broken:  export NEW=anchorage-server-3
#   show        how things stand, changes nothing
#   copy        a copy of today's disk, while the server keeps running
#   start       the new server from the newest copy: cut off from everything, with a fixed address
#   open        gives the new server the same doors as today's
#   names new   the names of the sites lead to the new server; "names old" leads them back
#   old off     switches today's server off once the new one does everything alone; "old on" starts it again
#   old remove  removes today's server for good, the copy of its disk stays
#   new off     only if the new server is broken: switches it off, so that it cannot come back by itself
#   undo        the other way round: switches the new server off, and at the second run removes it
import boto3, os, socket, ssl, sys, time
from botocore.exceptions import ClientError, WaiterError

R, SITE, SIZE, OLD = "ap-south-1", "platformanchorage.com", "t3a.small", os.environ.get("SERVER", "")
NAME, COPY, CLOSED = os.environ.get("NEW", "anchorage-server-2"), "anchorage-server-copy", "anchorage-cut-off"
PAGES = {"staff app": (SITE, "/admin/login"), "guest menu": ("orders." + SITE, "/api/ordering/menu"), "server": ("api." + SITE, "/")}
WHAT = " ".join(sys.argv[1:]) or "show"
e, r53, rds = (boto3.client(x, region_name=R) for x in ("ec2", "route53", "rds"))
tag = lambda kind, name: {"ResourceType": kind, "Tags": [{"Key": "Name", "Value": name}]}
named = lambda name: [{"Name": "tag:Name", "Values": [name]}]
clean = lambda rules: [{k: v for k, v in p.items() if v or k in ("FromPort", "ToPort")} for p in rules]
def stop(why): sys.exit("STOPPED: " + why)
def one(what, found): return None if not found else found[0] if len(found) == 1 else stop(f"there are {len(found)} of {what}, not one.")

def machine(f): return one("this server", [i for x in e.describe_instances(Filters=f)["Reservations"] for i in x["Instances"] if i["State"]["Name"] not in ("terminated", "shutting-down")])
def old(): return machine([{"Name": "instance-id", "Values": [OLD]}]) or stop("today's server is gone.")
def new(): return machine(named(NAME))
def runs(m): return bool(m) and m["State"]["Name"] == "running"
def copy_(): return max(e.describe_images(Owners=["self"], Filters=named(COPY))["Images"], key=lambda x: x["CreationDate"], default=None)
def fixed(): return one("the fixed address", e.describe_addresses(Filters=named(NAME))["Addresses"])
def at(m): return m.get("PublicIpAddress") or next((a["PublicIp"] for a in e.describe_addresses(Filters=[{"Name": "instance-id", "Values": [m["InstanceId"]]}])["Addresses"]), None)
def groups(m): return [g["GroupId"] for g in m["SecurityGroups"]]
def rules(g, way="IpPermissions"): return e.describe_security_groups(GroupIds=[g])["SecurityGroups"][0][way]
def closed(): return next((g["GroupId"] for g in e.describe_security_groups(Filters=[{"Name": "group-name", "Values": [CLOSED]}])["SecurityGroups"]), None)
def is_open(): n = new(); return runs(n) and groups(n) != [closed()]
def zone(): return one("the zone", [z["Id"] for z in r53.list_hosted_zones_by_name(DNSName=SITE + ".")["HostedZones"] if z["Name"] == SITE + "." and not z["Config"].get("PrivateZone")]) or stop("the names are not managed here.")
def names(ip):
    all_ = [x for p in r53.get_paginator("list_resource_record_sets").paginate(HostedZoneId=zone()) for x in p["ResourceRecordSets"]]
    return [x for x in all_ if ip and x["Type"] == "A" and [v["Value"] for v in x.get("ResourceRecords", [])] == [ip]]
def ask(ip, name, path):   # what a visitor gets from the machine with this address, whatever the names say
    begin = time.time()
    try:
        with socket.create_connection((ip, 443), 8) as s, ssl.create_default_context().wrap_socket(s, server_hostname=name) as t:
            t.settimeout(20); t.sendall(f"GET {path} HTTP/1.1\r\nHost: {name}\r\nroom: check\r\nConnection: close\r\n\r\n".encode())
            return b"".join(iter(lambda: t.recv(65536), b"")).split()[1].decode(), time.time() - begin
    except Exception as x: return type(x).__name__, time.time() - begin
def visit(ip, tries=1):   # all three sites, True if all are fine
    for n in range(tries):
        got = {k: ask(ip, *v) for k, v in PAGES.items()}
        if all(c == "200" for c, _ in got.values()): break
        if n < tries - 1: time.sleep(4)
    print("   ", ip, "answers:", ", ".join(f"{k} {c} in {s:.2f} s" for k, (c, s) in got.items()))
    return all(c == "200" for c, _ in got.values())
def alone(ip): return ask(ip, "api." + SITE, "/who-has-the-server-app")[0] not in ("200", "502", "504")   # move.sh answers 200 there while it only passes on
def window(on):   # port 8000 between the two servers, for the time of the move
    g = groups(old())[0]; p = [{"IpProtocol": "tcp", "FromPort": 8000, "ToPort": 8000, "UserIdGroupPairs": [{"GroupId": g}]}]
    there = any(x.get("FromPort") == 8000 and g in [u["GroupId"] for u in x["UserIdGroupPairs"]] for x in rules(g))
    if on and not there: e.authorize_security_group_ingress(GroupId=g, IpPermissions=p)
    if there and not on: e.revoke_security_group_ingress(GroupId=g, IpPermissions=p)

def show():
    o, n, i, a = old(), new(), copy_(), fixed(); ip = a and a["PublicIp"]
    print("today's server:", o["State"]["Name"], o["InstanceType"], at(o), "inside", o.get("PrivateIpAddress"))
    if runs(o): visit(at(o))
    print("copy of its disk:", f"{i['ImageId']} {i['State']}, made {i['CreationDate'][:16]} UTC" if i else "none")
    print("new server:", f"{n['State']['Name']} {n['InstanceType']} {ip} inside {n.get('PrivateIpAddress')}, " + ("open" if is_open() else "CUT OFF" if runs(n) else "off") if n else "none")
    if is_open(): visit(ip)
    for who, there in (("today's server", at(o)), ("the new server", ip)):
        if names(there): print("these lead to", who + ":", ", ".join(f"{x['Name'].rstrip('.')} ({x['TTL']} s)" for x in names(there)))
    print("the database lets in:", " ".join(f"{u['GroupId']}{' (both servers)' if u['GroupId'] in groups(o) else ''}" for u in db_rules("UserIdGroupPairs")), " ".join(c["CidrIp"] for c in db_rules("IpRanges")))
def db_rules(kind):
    return [x for d in rds.describe_db_instances()["DBInstances"] for g in d["VpcSecurityGroups"] for p in rules(g["VpcSecurityGroupId"]) if p["IpProtocol"] == "-1" or p.get("FromPort", 0) <= 5432 <= p.get("ToPort", 0) for x in p[kind]]

def copy():
    if copy_() and copy_()["State"] == "pending": print("a copy is being made already, please wait")
    else: print("copy", e.create_image(InstanceId=OLD, Name=f"{COPY}-{time.strftime('%Y%m%d-%H%M%S', time.gmtime())}", NoReboot=True, TagSpecifications=[tag("image", COPY), tag("snapshot", COPY)])["ImageId"], "started, please wait")
    e.get_waiter("image_available").wait(ImageIds=[copy_()["ImageId"]], WaiterConfig={"Delay": 15, "MaxAttempts": 240})

def start():
    o, i, n = old(), copy_(), new()
    if not n:
        if not i or i["State"] != "available": stop("there is no finished copy yet.")
        g = closed() or e.create_security_group(GroupName=CLOSED, Description="New server until it is ready", VpcId=o["VpcId"])["GroupId"]
        if not rules(g): e.authorize_security_group_ingress(GroupId=g, IpPermissions=clean(p for x in groups(o) for p in rules(x) if p.get("FromPort") == 22))
        if rules(g, "IpPermissionsEgress"): e.revoke_security_group_egress(GroupId=g, IpPermissions=clean(rules(g, "IpPermissionsEgress")))
        if rules(g, "IpPermissionsEgress") or [p["FromPort"] for p in rules(g)] != [22]: stop("the new server would not be cut off.")
        size = next(b["Ebs"]["VolumeSize"] for b in i["BlockDeviceMappings"] if b["DeviceName"] == i["RootDeviceName"])
        same = {k: v for k, v in {"KeyName": o.get("KeyName"), "IamInstanceProfile": o.get("IamInstanceProfile") and {"Arn": o["IamInstanceProfile"]["Arn"]}}.items() if v}
        n = e.run_instances(ImageId=i["ImageId"], InstanceType=SIZE, MinCount=1, MaxCount=1, SubnetId=o["SubnetId"], SecurityGroupIds=[g], CreditSpecification={"CpuCredits": "unlimited"},
                            BlockDeviceMappings=[{"DeviceName": i["RootDeviceName"], "Ebs": {"VolumeSize": size, "VolumeType": "gp3", "Encrypted": True, "DeleteOnTermination": True}}], UserData="#cloud-config\nrepo_upgrade: none\n",
                            MetadataOptions={k: v for k, v in o["MetadataOptions"].items() if k in ("HttpTokens", "HttpPutResponseHopLimit")}, TagSpecifications=[tag("instance", NAME), tag("volume", NAME)], **same)["Instances"][0]
        print("new server", n["InstanceId"], "is starting, please wait")
    elif not runs(n): e.start_instances(InstanceIds=[n["InstanceId"]])
    e.get_waiter("instance_running").wait(InstanceIds=[n["InstanceId"]])
    a = fixed() or e.allocate_address(Domain="vpc", TagSpecifications=[tag("elastic-ip", NAME)])
    if a.get("InstanceId") != n["InstanceId"]: e.associate_address(AllocationId=a["AllocationId"], InstanceId=n["InstanceId"])
    e.get_waiter("instance_status_ok").wait(InstanceIds=[n["InstanceId"]])

def open_():
    o, n = old(), new()
    if not runs(n): stop("the new server is not running.")
    if not set(groups(o)) & {u["GroupId"] for u in db_rules("UserIdGroupPairs")}: print("NOTE: the database does not let the new server in by its group. Look at its list of addresses below.")
    window(True); e.modify_instance_attribute(InstanceId=n["InstanceId"], Groups=groups(o))

def turn(where):
    o, a = old(), fixed()
    ways = [at(o), a and a["PublicIp"]]; from_, to = ways if where == "new" else ways[::-1]
    if not to or (where == "new" and not is_open()): stop("that server is not ready for visitors.")
    if not visit(to): stop("not all sites answer there. The names stay as they are.")
    found = names(from_) or stop("no name leads to the other server.")
    c = r53.change_resource_record_sets(HostedZoneId=zone(), ChangeBatch={"Changes": [{"Action": "UPSERT", "ResourceRecordSet": {**x, "ResourceRecords": [{"Value": to}]}} for x in found]})
    r53.get_waiter("resource_record_sets_changed").wait(Id=c["ChangeInfo"]["Id"], WaiterConfig={"Delay": 5, "MaxAttempts": 60})

def old_off():
    o, a = old(), fixed()
    if not a or not is_open() or names(at(o)) or not names(a["PublicIp"]): stop("the names do not lead to the new server.")
    if not visit(a["PublicIp"]) or not alone(a["PublicIp"]): stop("the new server still needs today's. First: move.sh take there, move.sh give here.")
    e.stop_instances(InstanceIds=[OLD]); e.get_waiter("instance_stopped").wait(InstanceIds=[OLD])
    if not visit(a["PublicIp"], 3): old_on(); stop("without today's server not all sites answered, so I started it again.")
    window(False)
def old_on():
    e.start_instances(InstanceIds=[OLD]); e.get_waiter("instance_status_ok").wait(InstanceIds=[OLD]); window(True)
def old_remove():
    a, i = fixed(), copy_()
    if old()["State"]["Name"] != "stopped" or not a or not names(a["PublicIp"]) or not visit(a["PublicIp"]): stop("first the new server has to do everything alone, with today's one switched off.")
    if not i or i["State"] != "available": stop("there is no copy of its disk.")
    e.terminate_instances(InstanceIds=[OLD]); e.get_waiter("instance_terminated").wait(InstanceIds=[OLD])
    print("Today's server is gone. Disks left over:", " ".join(v["VolumeId"] for v in e.describe_volumes(Filters=[{"Name": "status", "Values": ["available"]}])["Volumes"]) or "none"); sys.exit()

def new_off():
    n = new() or stop("there is no new server."); e.stop_instances(InstanceIds=[n["InstanceId"]]); e.get_waiter("instance_stopped").wait(InstanceIds=[n["InstanceId"]])
    print("Now on today's server: bash move.sh take", n["PrivateIpAddress"], "alone. Then here: names old")
def undo():
    a, n, o = fixed(), new(), old()
    if a and names(a["PublicIp"]): stop("the names lead to the new server. First: names old")
    if not runs(o) or not visit(at(o)) or not alone(at(o)): stop("today's server does not do everything alone. First: move.sh take here, move.sh give there.")
    if runs(n):
        e.stop_instances(InstanceIds=[n["InstanceId"]]); e.get_waiter("instance_stopped").wait(InstanceIds=[n["InstanceId"]]); window(False)
        print("The new server is off. Run undo again to remove it."); return
    if n: e.terminate_instances(InstanceIds=[n["InstanceId"]]); e.get_waiter("instance_terminated").wait(InstanceIds=[n["InstanceId"]])
    if a: e.release_address(AllocationId=a["AllocationId"])
    if closed(): e.delete_security_group(GroupId=closed())

steps = {"show": lambda: None, "copy": copy, "start": start, "open": open_, "names new": lambda: turn("new"), "names old": lambda: turn("old"), "old off": old_off, "old on": old_on, "old remove": old_remove, "new off": new_off, "undo": undo}
if WHAT not in steps: stop("one of: " + ", ".join(steps))
if not OLD.startswith("i-"): stop("first: export SERVER=<the id of today's server>")
try: steps[WHAT](); show()
except (ClientError, WaiterError) as x: stop(f"AWS says: {x}\nRun \"show\" to see how things stand. The same step can be run again.")
