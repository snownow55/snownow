"""Manual BrowserStack inventory and guarded iOS device smoke."""
import base64
import json
import os
import re
import sys
import urllib.error
import urllib.request

API = "https://api-cloud.browserstack.com/app-automate"
HUB = "https://hub-cloud.browserstack.com/wd/hub"


def request(url, method="GET", data=None):
    auth = base64.b64encode(
        f'{os.environ["BROWSERSTACK_USERNAME"]}:{os.environ["BROWSERSTACK_ACCESS_KEY"]}'.encode()
    ).decode()
    headers = {"Authorization": f"Basic {auth}", "Content-Type": "application/json"}
    body = json.dumps(data).encode() if data is not None else None
    req = urllib.request.Request(url, data=body, method=method, headers=headers)
    with urllib.request.urlopen(req, timeout=50) as response:
        payload = response.read()
        return json.loads(payload) if payload else {}


def read(label, path):
    try:
        return request(API + path)
    except urllib.error.HTTPError as error:
        print(f"{label} HTTP {error.code}")
        return None


def inventory(apps):
    matches = []
    for app in apps:
        filename = str(app.get("app_name", ""))
        if not filename.lower().endswith(".ipa"):
            continue
        version = app.get("app_version")
        # Only explicit build metadata is accepted. The App Automate list
        # contract documents app_version, but does not guarantee a build field.
        build = app.get("app_build_number")
        version_ok = version == "1.0.2"
        build_ok = str(build) == "6"
        print(f"IPA record: version_1_0_2={version_ok}; build_6={build_ok}; build_metadata_present={build is not None}")
        if version_ok and build_ok and re.fullmatch(r"bs://[0-9a-fA-F]+", str(app.get("app_url", ""))):
            matches.append(app["app_url"])
    return matches


def smoke(app):
    caps = {
        "platformName": "iOS",
        "appium:automationName": "XCUITest",
        "appium:app": app,
        "appium:deviceName": "iPhone 15",
        "appium:newCommandTimeout": 30,
        "bstack:options": {
            "projectName": "SNOW VIKING",
            "buildName": "iOS 1.0.2 build 6",
            "sessionName": "Launch and verify app UI",
        },
    }
    session = request(HUB + "/session", "POST", {"capabilities": {"alwaysMatch": caps}})
    session_id = session["value"]["sessionId"]
    if not re.fullmatch(r"[0-9A-Za-z-]+", session_id):
        raise RuntimeError("Invalid session identifier")
    endpoint = f"{HUB}/session/{session_id}"
    try:
        source = request(endpoint + "/source")["value"]
        if not re.search(r"SNOW\s*VIKING|朝のコンディション|ゲレンデの今|Morning conditions", source, re.I):
            raise RuntimeError("SNOW VIKING UI not visible")
        print("PASS: the uploaded IPA started and SNOW VIKING UI was visible")
    finally:
        request(endpoint, "DELETE")


def main():
    for key in ("BROWSERSTACK_USERNAME", "BROWSERSTACK_ACCESS_KEY"):
        print(f"{key} available: {bool(os.getenv(key))}")
    if not all(os.getenv(key) for key in ("BROWSERSTACK_USERNAME", "BROWSERSTACK_ACCESS_KEY")):
        raise RuntimeError("BrowserStack credentials unavailable")

    plan = read("App Automate plan", "/plan.json")
    apps = read("App Automate inventory", "/recent_apps?limit=30")
    print(f"Plan response shape: {type(plan).__name__}; inventory response shape: {type(apps).__name__}")
    if isinstance(apps, dict):
        print("Inventory response fields present:", ", ".join(
            name for name in ("apps", "data", "message", "error", "app_url") if name in apps
        ))
        if isinstance(apps.get("apps"), list):
            apps = apps["apps"]
        elif isinstance(apps.get("data"), list):
            apps = apps["data"]
    plan = plan if isinstance(plan, dict) else {}
    plan_name = plan.get("automate_plan", "")
    print(f"Plan name present: {bool(plan_name)}; trial balance field present: {'trial_minutes_remaining' in plan}")
    is_trial = isinstance(plan_name, str) and bool(re.search(r"\b(trial|free)\b", plan_name, re.I))
    print(f"App Automate plan API reachable; free_or_trial_label={is_trial}")
    inventory_ready = isinstance(apps, list)
    matches = inventory(apps) if inventory_ready else []
    print(f"IPA inventory readable: {inventory_ready}; records: {len(apps) if inventory_ready else 0}; verified version/build matches: {len(matches)}")
    # App Automate's documented plan endpoint reports concurrency, not minutes,
    # so an unknown plan balance must not permit a device session.
    remaining = plan.get("trial_minutes_remaining")
    no_overage = plan.get("paid_overage_enabled") is False
    quota_ok = is_trial and type(remaining) is int and remaining >= 5 and no_overage
    print(f"Free device minutes and no paid overage verified: {quota_ok}")
    if os.getenv("RUN_IOS_DEVICE") != "true":
        print("Preflight only: no BrowserStack device session created")
        return
    if not quota_ok or len(matches) != 1:
        raise RuntimeError("Device run blocked: free quota or exact IPA build could not be verified")
    smoke(matches[0])


if __name__ == "__main__":
    try:
        main()
    except (urllib.error.URLError, RuntimeError, ValueError, KeyError) as error:
        # Never print HTTP bodies, request headers or an Authorization URL.
        print(f"Stopped safely: {error if isinstance(error, RuntimeError) else type(error).__name__}", file=sys.stderr)
        sys.exit(1)
