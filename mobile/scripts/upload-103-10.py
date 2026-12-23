"""Single-use delivery of the existing distribution archive."""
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

BUILD = "6b2bd18f2ec2fb6a1d43ab34"
COMMIT = "2d6a18aeb6055046cb8bd7719a07de5d139c89af"
APP = "6838755262"
CM = "https://codemagic.io/api/v3/builds/" + BUILD
ASC = "https://api.appstoreconnect.apple.com/v1/"
check_ipa = runpy.run_path(str(pathlib.Path(__file__).with_name("check-release-ipa.py")))["check"]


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
            or b["workflow"]["id"] != "ios-testflight" or b["commit"]["hash"] != COMMIT):
        raise ValueError("Unexpected build")
    files = [a for a in b["artifacts"] if a["name"].lower().endswith(".ipa")]
    if len(files) != 1:
        raise ValueError("Expected exactly one IPA")
    return files[0]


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
    check_ipa(path, "10")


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
    print("ASC 1.0.3 (10) matches", len(rows), flush=True)
    if not rows:
        return None
    [row] = rows
    return row


def main():
    row = find("1.0.3", "10")
    if row is None:
        with tempfile.TemporaryDirectory() as tmp:
            path = pathlib.Path(tmp) / "App.ipa"
            download(path)
            row = find("1.0.3", "10")
            if row is None:
                subprocess.run(["app-store-connect", "publish", "--path", str(path)], check=True)
                print("UPLOAD_ACCEPTED", flush=True)
    else:
        print("ALREADY_REGISTERED")
    for _ in range(18):
        if row is not None:
            state = row["attributes"]["processingState"]
            print("ASC 1.0.3 (10)", state, flush=True)
            if state == "VALID":
                return
            if state != "PROCESSING":
                raise ValueError("Apple processing failed")
        time.sleep(20)
        row = find("1.0.3", "10")
    raise TimeoutError("Registration pending")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        import traceback
        for frame in traceback.extract_tb(exc.__traceback__):
            if pathlib.Path(frame.filename).name in ("upload-103-10.py", "check-release-ipa.py"):
                print("Transfer step", frame.name, "line", frame.lineno)
        print("Transfer stopped", type(exc).__name__, getattr(exc, "code", ""))
        raise SystemExit(1)
