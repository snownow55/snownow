"""Single-use delivery of the existing internal-only development archive."""
import json
import os
import pathlib
import runpy
import subprocess
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

BUILD = "6b2b0c9cc27e67b17a6a2552"
COMMIT = "127c51da12fc4901b50501d1e39f44f85c2b7860"
APP = "6838755262"
CM = "https://codemagic.io/api/v3/builds/" + BUILD
ASC = "https://api.appstoreconnect.apple.com/v1/"
check_ipa = runpy.run_path(str(pathlib.Path(__file__).with_name("check-auth-e2e-ipa.py")))["check_ipa"]


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def fetch(url, headers, body=None):
    req = urllib.request.Request(url, headers=headers, data=body)
    with urllib.request.build_opener(NoRedirect).open(req, timeout=30) as r:
        return json.load(r) if r.status != 204 else {}


def source(b):
    if (b["id"] != BUILD or b["app_id"] != "6b05a05769be857866fd0c04"
            or b["status"] != "finished" or b["branch"] != "release/ios-1.0.3"
            or b["workflow"]["id"] != "ios-auth-e2e" or b["commit"]["hash"] != COMMIT):
        raise ValueError("Unexpected build")
    [artifact] = [a for a in b["artifacts"] if pathlib.PurePosixPath(a["name"]).name == "App.ipa"]
    return artifact


def download(path):
    token = os.environ.pop("CM_API_TOKEN")
    a = source(fetch(CM, {"x-auth-token": token})["data"])
    url = a["short_lived_download_url"]
    if urllib.parse.urlsplit(url).scheme != "https" or not 0 < a["size_in_bytes"] <= 512*1024**2:
        raise ValueError("Unexpected artifact")
    # Only the Codemagic metadata request carries the API token.
    with urllib.request.urlopen(url, timeout=90) as r, path.open("xb") as out:
        if not r.url.startswith("https://"):
            raise ValueError("Unexpected redirect")
        while data := r.read(1024*1024):
            out.write(data)
            if out.tell() > a["size_in_bytes"]:
                raise ValueError("Oversized artifact")
    if path.stat().st_size != a["size_in_bytes"]:
        raise ValueError("Incomplete download")
    info = check_ipa(path)
    number = info["CFBundleVersion"]
    if not number.isdecimal() or int(number) <= 8 or str(a.get("version_code") or number) != number:
        raise ValueError("Unexpected version")
    print("Verified existing internal-only DEV 1.0.3 build", number, flush=True)
    return number


def apple(route, body=None):
    import jwt
    now = int(time.time())
    private = os.environ["APP_STORE_CONNECT_PRIVATE_KEY"].replace("\\n", "\n")
    token = jwt.encode({"iss": os.environ["APP_STORE_CONNECT_ISSUER_ID"], "iat": now-5,
                        "exp": now+300, "aud": "appstoreconnect-v1"},
                       private, algorithm="ES256", headers={"kid": os.environ["APP_STORE_CONNECT_KEY_IDENTIFIER"]})
    return fetch(ASC+route, {"Authorization": "Bearer "+token, "Content-Type": "application/json"},
                 json.dumps(body).encode() if body else None)


def find(version, number):
    params = urllib.parse.urlencode({"filter[app]": APP, "filter[version]": number,
        "filter[preReleaseVersion.version]": version, "filter[preReleaseVersion.platform]": "IOS"})
    rows = apple("builds?" + params)["data"]
    if not rows:
        return None
    [row] = rows
    return row


def assign(current):
    attrs = current["attributes"]
    if attrs.get("expired") or attrs.get("buildAudienceType") != "INTERNAL_ONLY":
        print("Internal audience not confirmed. Check TestFlight manually.")
        return
    previous = find("1.0.2", "7")
    if not previous:
        print("Previous internal build not found. Check TestFlight manually.")
        return
    groups = apple("apps/"+APP+"/betaGroups?limit=200")
    eligible = []
    if not groups.get("links", {}).get("next"):
        for g in groups["data"]:
            if g["attributes"].get("isInternalGroup") is not True:
                continue
            route = "betaGroups/"+g["id"]+"/relationships/builds"
            ids = apple(route+"?limit=200")
            linked = {x["id"] for x in ids["data"]}
            if previous["id"] in linked:
                eligible.append((route, linked))
    if len(eligible) != 1:
        print("No unique previous internal group. Check TestFlight manually.")
        return
    route, linked = eligible[0]
    if current["id"] not in linked:
        apple(route, {"data": [{"type": "builds", "id": current["id"]}]})
        if not any(b["id"] == current["id"] for b in apple(route+"?limit=200")["data"]):
            raise RuntimeError("Membership pending")
    print("INTERNAL_GROUP_MEMBERSHIP_VERIFIED")


def main():
    with tempfile.TemporaryDirectory() as tmp:
        path = pathlib.Path(tmp) / "App.ipa"
        number = download(path)
        try:
            if find("1.0.3", number):
                print("Already present. No upload or changes.")
                return
        except Exception:
            print("Optional Apple API precheck unavailable. Apple rejects duplicate build numbers.")
        # No --testflight, --app-store, beta review, auto-release, signing or compilation.
        subprocess.run(["app-store-connect", "publish", "--path", str(path)], check=True)
        print("UPLOAD_ACCEPTED", flush=True)
    try:
        for _ in range(12):
            time.sleep(20)
            row = find("1.0.3", number)
            if not row or row["attributes"]["processingState"] == "PROCESSING":
                continue
            if row["attributes"]["processingState"] != "VALID":
                print("Apple processing did not pass. Inspect TestFlight.")
                return
            assign(row)
            return
    except Exception as e:
        print("Automatic group check unavailable", type(e).__name__, getattr(e, "code", ""))
    print("Confirm processing and group in TestFlight. Do not upload again.")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("Transfer stopped:", type(exc).__name__, getattr(exc, "code", ""))
        raise SystemExit(1)
