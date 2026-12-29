# Reads only. Changes nothing.
import boto3, datetime as D
now, R = D.datetime.now(D.timezone.utc), "ap-south-1"
aws = lambda name, r=R: boto3.client(name, region_name=r)
ist = lambda t: (t + D.timedelta(minutes=330)).strftime("%d %b %H:%M")
def show(what, f):
    try: print(what + ":", f())
    except Exception as e: print(what + ": ? " + str(e)[:140])
def numbers(space, key, value, metric, kind, days, period):
    out, start = [], now - D.timedelta(days)
    while start < now:
        end = min(now, start + D.timedelta(seconds=period * 1400))
        out += aws("cloudwatch").get_metric_statistics(Namespace=space, MetricName=metric, Dimensions=[{"Name": key, "Value": value}], StartTime=start, EndTime=end, Period=period, Statistics=[kind])["Datapoints"]
        start = end
    return sorted(((x["Timestamp"], x[kind]) for x in out), key=lambda x: x[1])
def middle(v): return round(v[len(v) // 2][1], 1) if v else "-"
def ends(v, n=3): return "middle %s, highest %s" % (middle(v), ", ".join("%.1f (%s)" % (x[1], ist(x[0])) for x in v[::-1][:n]))
def lowest(v): return "%.1f (%s)" % (v[0][1], ist(v[0][0])) if v else "-"

e = aws("ec2")
def doors(g): return [(p.get("FromPort", "all"), p.get("ToPort", ""), [c["CidrIp"] for c in p["IpRanges"]] + [c["GroupId"] for c in p["UserIdGroupPairs"]] + [c["PrefixListId"] for c in p.get("PrefixListIds", [])]) for p in e.describe_security_groups(GroupIds=[g])["SecurityGroups"][0]["IpPermissions"]]
for m in [x for y in e.describe_instances()["Reservations"] for x in y["Instances"] if x["State"]["Name"] == "running"]:
    i = m["InstanceId"]; az = m["Placement"]["AvailabilityZone"]
    print("SERVER", i, m["InstanceType"], az, m["Architecture"], "on since", ist(m["LaunchTime"]), "key", m.get("KeyName"), "address", m.get("PublicIpAddress"), m["PrivateIpAddress"])
    print("root disk", m["RootDeviceName"], "| role", m.get("IamInstanceProfile", {}).get("Arn", "none").split("/")[-1], "| settings", {k: v for k, v in m.get("MetadataOptions", {}).items() if k in ("HttpTokens", "HttpPutResponseHopLimit")}, "| fast disk", m.get("EbsOptimized"), "| net", m.get("EnaSupport"))
    show("credit mode", lambda: e.describe_instance_credit_specifications(InstanceIds=[i])["InstanceCreditSpecifications"][0]["CpuCredits"])
    show("protection", lambda: {a: e.describe_instance_attribute(InstanceId=i, Attribute=a)[a[0].upper() + a[1:]]["Value"] for a in ("disableApiTermination", "disableApiStop", "instanceInitiatedShutdownBehavior")})
    for n in m["NetworkInterfaces"]:
        print("network card", n["NetworkInterfaceId"], "subnet", n["SubnetId"], "addresses", [(p["PrivateIpAddress"], p["Primary"], p.get("Association", {}).get("PublicIp"), p.get("Association", {}).get("IpOwnerId")) for p in n["PrivateIpAddresses"]])
    for g in m["SecurityGroups"]:
        show("doors " + g["GroupId"], lambda: doors(g["GroupId"]))
    for v in e.describe_volumes(Filters=[{"Name": "attachment.instance-id", "Values": [i]}])["Volumes"]:
        print("disk", v["VolumeId"], v["Size"], "GB", v["VolumeType"], v.get("Iops"), "encrypted" if v["Encrypted"] else "not encrypted", v["Attachments"][0]["Device"])
        for x in ("VolumeWriteBytes", "VolumeReadBytes"): show("  " + x + " MB in 5 min, 14 days", lambda: ends([(t, b / 1e6) for t, b in numbers("AWS/EBS", "VolumeId", v["VolumeId"], x, "Sum", 14, 300)]))
    show("copies of its disk", lambda: [(s["SnapshotId"], ist(s["StartTime"]), s["State"]) for s in e.describe_snapshots(OwnerIds=["self"])["Snapshots"]][:8])
    show("sizes offered in " + az, lambda: sorted(t["InstanceType"] for t in e.describe_instance_type_offerings(LocationType="availability-zone", Filters=[{"Name": "location", "Values": [az]}, {"Name": "instance-type", "Values": ["t3a.small", "t3a.medium", "t3.small", "t3.medium", "t4g.small"]}])["InstanceTypeOfferings"]))
    show("processor %, highest 5 minutes of each hour, 14 days", lambda: ends(numbers("AWS/EC2", "InstanceId", i, "CPUUtilization", "Maximum", 14, 3600), 5))
    show("processor %, average of each hour, 60 days", lambda: ends(numbers("AWS/EC2", "InstanceId", i, "CPUUtilization", "Average", 60, 3600), 5))
    show("lowest credits, 60 days", lambda: lowest(numbers("AWS/EC2", "InstanceId", i, "CPUCreditBalance", "Minimum", 60, 3600)))
    show("credits paid extra, 60 days", lambda: round(sum(x[1] for x in numbers("AWS/EC2", "InstanceId", i, "CPUSurplusCreditsCharged", "Sum", 60, 86400)), 1))
    show("sent out MB in 5 min, 14 days", lambda: ends([(t, b / 1e6) for t, b in numbers("AWS/EC2", "InstanceId", i, "NetworkOut", "Sum", 14, 300)]))
    show("failed status checks, 60 days", lambda: sum(x[1] for x in numbers("AWS/EC2", "InstanceId", i, "StatusCheckFailed", "Sum", 60, 86400)))
for b in aws("rds").describe_db_instances()["DBInstances"]:
    n = b["DBInstanceIdentifier"]
    print("DATABASE", n, b["DBInstanceClass"], b["AllocatedStorage"], "GB", b["StorageType"], b["EngineVersion"], b["AvailabilityZone"], "two places" if b["MultiAZ"] else "one place", "public" if b.get("PubliclyAccessible") else "private")
    for g in b.get("VpcSecurityGroups", []): show("  doors " + g["VpcSecurityGroupId"], lambda: doors(g["VpcSecurityGroupId"]))
    show("  processor % average of each hour", lambda: ends(numbers("AWS/RDS", "DBInstanceIdentifier", n, "CPUUtilization", "Average", 7, 3600)))
    show("  lowest free memory MB", lambda: lowest([(t, x / 1e6) for t, x in numbers("AWS/RDS", "DBInstanceIdentifier", n, "FreeableMemory", "Minimum", 7, 3600)]))
    show("  connections", lambda: ends(numbers("AWS/RDS", "DBInstanceIdentifier", n, "DatabaseConnections", "Maximum", 7, 3600)))
show("addresses kept in Mumbai", lambda: [(a["PublicIp"], a.get("InstanceId", "free")) for a in e.describe_addresses()["Addresses"]])
show("own machine images", lambda: [(x["ImageId"], x["CreationDate"][:10]) for x in e.describe_images(Owners=["self"])["Images"]])
for r in (R, "us-east-1"):
    show("image stores " + r, lambda: [(x["repositoryName"], len(aws("ecr", r).list_images(repositoryName=x["repositoryName"])["imageIds"])) for x in aws("ecr", r).describe_repositories()["repositories"]])
    show("one-year prices bought " + r, lambda: [(x["InstanceType"], x["State"], ist(x["End"])) for x in aws("ec2", r).describe_reserved_instances()["ReservedInstances"]])
show("GitHub allowed in", lambda: [x["Arn"].split("/")[-1] for x in aws("iam").list_open_id_connect_providers()["OpenIDConnectProviderList"]])
show("signed in as", lambda: aws("sts").get_caller_identity()["Arn"].split(":")[-1].split("/")[0])
