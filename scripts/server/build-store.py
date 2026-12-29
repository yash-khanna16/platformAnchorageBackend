# The place where GitHub keeps the built apps and the server fetches them. Runs in CloudShell.
#   python3 build-store.py         only shows what is there
#   python3 build-store.py do      sets it up; running it again changes nothing
#   python3 build-store.py undo    takes it away again (built versions included)
# Before that:  export SERVER=<the id of the server, i-...>
# No password or key is created: GitHub and the server prove who they are.
import boto3, json, os, sys, time
from botocore.exceptions import ClientError

R, DO = "ap-south-1", (sys.argv[1:] or ["show"])[0]
APPS = ["anchorage-backend", "anchorage-staff-app", "anchorage-guest-app"]
OWNER = ("yash-khanna16", "118649315")
REPOS = [("platformAnchorageBackend", "806995739"), ("platformAnchorage", "750306450"), ("platformAnchorageCOS", "834459338")]
SERVER = os.environ.get("SERVER", "")
if not SERVER.startswith("i-"): sys.exit("STOPPED: first: export SERVER=<the id of the server>")
GITHUB, BUILD, PULL = "token.actions.githubusercontent.com", "anchorage-github-build", "anchorage-server"
KEEP = 10   # built versions per app

ecr, iam, ec2 = (boto3.client(x, region_name=R) for x in ("ecr", "iam", "ec2"))
account = boto3.client("sts", region_name=R).get_caller_identity()["Account"]
provider = f"arn:aws:iam::{account}:oidc-provider/{GITHUB}"
stores = [f"arn:aws:ecr:{R}:{account}:repository/{a}" for a in APPS]
read = ["ecr:BatchCheckLayerAvailability", "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer"]
write = ["ecr:InitiateLayerUpload", "ecr:UploadLayerPart", "ecr:CompleteLayerUpload", "ecr:PutImage"]
policy = lambda actions: {"Version": "2012-10-17", "Statement": [
    {"Effect": "Allow", "Action": "ecr:GetAuthorizationToken", "Resource": "*"},
    {"Effect": "Allow", "Action": actions, "Resource": stores}]}
# Only branches called release/... of these three repositories, in GitHub's older and newer way of writing it.
who = [f"repo:{o}/{r}:ref:refs/heads/release/*" for name, i in REPOS for o, r in ((OWNER[0], name), ("@".join(OWNER), f"{name}@{i}"))]
roles = {
    BUILD: ({"Version": "2012-10-17", "Statement": [{"Effect": "Allow", "Principal": {"Federated": provider}, "Action": "sts:AssumeRoleWithWebIdentity",
             "Condition": {"StringEquals": {GITHUB + ":aud": "sts.amazonaws.com"}, "StringLike": {GITHUB + ":sub": who}}}]}, policy(read + write)),
    PULL: ({"Version": "2012-10-17", "Statement": [{"Effect": "Allow", "Principal": {"Service": "ec2.amazonaws.com"}, "Action": "sts:AssumeRole"}]}, policy(read)),
}

def there(f, *gone):   # the answer, or None if the thing does not exist
    try: return f()
    except ClientError as e:
        if e.response["Error"]["Code"] in ("RepositoryNotFoundException", "NoSuchEntity", "LifecyclePolicyNotFoundException") + gone: return None
        raise
def step(what, f):
    print("  " + what); f()
def attached():
    return [a for a in ec2.describe_iam_instance_profile_associations(Filters=[{"Name": "instance-id", "Values": [SERVER]}])["IamInstanceProfileAssociations"] if a["State"] in ("associating", "associated")]
def show():
    for a in APPS:
        n = there(lambda: ecr.list_images(repositoryName=a)["imageIds"])
        print(f"store {a}:", "not there" if n is None else f"{len({i['imageDigest'] for i in n})} built versions, rule to keep {KEEP}: {'yes' if there(lambda: ecr.get_lifecycle_policy(repositoryName=a)) else 'NO'}")
    print("GitHub is known to AWS:", "yes" if there(lambda: iam.get_open_id_connect_provider(OpenIDConnectProviderArn=provider)) else "no")
    for r, (trust, rights) in roles.items():
        x = there(lambda: iam.get_role(RoleName=r)); p = there(lambda: iam.get_role_policy(RoleName=r, PolicyName="store"))
        right = x and p and x["Role"]["AssumeRolePolicyDocument"] == trust and p["PolicyDocument"] == rights
        print(f"role {r}:", "as planned" if right else "DIFFERENT from the plan" if x else "not there")
    print("server", SERVER, "uses:", [a["IamInstanceProfile"]["Arn"].split("/")[-1] for a in attached()] or "no role")

def set_up():
    known = there(lambda: iam.get_open_id_connect_provider(OpenIDConnectProviderArn=provider))
    if known and "sts.amazonaws.com" not in known["ClientIDList"]: sys.exit("STOPPED: GitHub is set up in AWS for something else already. Nothing was changed.")
    if other: sys.exit("STOPPED: the server has another role already. Nothing was changed.")
    print("SETTING UP")
    for a in APPS:
        if there(lambda: ecr.describe_repositories(repositoryNames=[a])) is None: step("store " + a, lambda: ecr.create_repository(repositoryName=a))
        ecr.put_lifecycle_policy(repositoryName=a, lifecyclePolicyText=json.dumps({"rules": [{"rulePriority": 1, "description": f"keep the {KEEP} newest", "selection": {"tagStatus": "any", "countType": "imageCountMoreThan", "countNumber": KEEP}, "action": {"type": "expire"}}]}))
    if known is None: step("GitHub", lambda: iam.create_open_id_connect_provider(Url="https://" + GITHUB, ClientIDList=["sts.amazonaws.com"], Tags=[{"Key": "made-for", "Value": "anchorage-builds"}]))
    for r, (trust, rights) in roles.items():
        if there(lambda: iam.get_role(RoleName=r)) is None: step("role " + r, lambda: iam.create_role(RoleName=r, AssumeRolePolicyDocument=json.dumps(trust)))
        iam.update_assume_role_policy(RoleName=r, PolicyDocument=json.dumps(trust))
        iam.put_role_policy(RoleName=r, PolicyName="store", PolicyDocument=json.dumps(rights))
    if there(lambda: iam.get_instance_profile(InstanceProfileName=PULL)) is None: step("card for the server", lambda: iam.create_instance_profile(InstanceProfileName=PULL))
    if not iam.get_instance_profile(InstanceProfileName=PULL)["InstanceProfile"]["Roles"]: iam.add_role_to_instance_profile(InstanceProfileName=PULL, RoleName=PULL)
    for n in range(12):   # a new role needs a few seconds until a machine can take it
        if attached(): break
        try: ec2.associate_iam_instance_profile(IamInstanceProfile={"Name": PULL}, InstanceId=SERVER); print("  the server may fetch, nothing else")
        except ClientError as e:
            if n == 11 or "nvalid IAM Instance Profile" not in str(e): raise
            time.sleep(5)
def take_away():
    print("TAKING AWAY")
    for a in attached():
        if a not in other: step("the server's role", lambda: ec2.disassociate_iam_instance_profile(AssociationId=a["AssociationId"]))
    if there(lambda: iam.get_instance_profile(InstanceProfileName=PULL)):
        there(lambda: iam.remove_role_from_instance_profile(InstanceProfileName=PULL, RoleName=PULL)); iam.delete_instance_profile(InstanceProfileName=PULL)
    for r in roles:
        there(lambda: iam.delete_role_policy(RoleName=r, PolicyName="store"))
        if there(lambda: iam.get_role(RoleName=r)): step("role " + r, lambda: iam.delete_role(RoleName=r))
    p = there(lambda: iam.get_open_id_connect_provider(OpenIDConnectProviderArn=provider))
    if p and {"Key": "made-for", "Value": "anchorage-builds"} in p.get("Tags", []): step("GitHub", lambda: iam.delete_open_id_connect_provider(OpenIDConnectProviderArn=provider))
    for a in APPS:
        if there(lambda: ecr.describe_repositories(repositoryNames=[a])): step("store " + a, lambda: ecr.delete_repository(repositoryName=a, force=True))

print("BEFORE"); show()
other = [a for a in attached() if a["IamInstanceProfile"]["Arn"].split("/")[-1] != PULL]
if DO in ("do", "undo"):
    try: (set_up if DO == "do" else take_away)()
    except ClientError as e: print("STOPPED half way:", str(e)[:200], "\nThe same line can be run again. To take it back: python3 build-store.py undo")
    print("AFTER"); show()
if DO == "do": print("For GitHub, variable AWS_BUILD_ROLE in all three repositories:", f"arn:aws:iam::{account}:role/{BUILD}")
