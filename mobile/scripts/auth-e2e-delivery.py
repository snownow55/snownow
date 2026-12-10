"""Transfer a Codemagic IPA privately and test native Auth on one device."""
import base64
import json
import os
from pathlib import Path
import re
import runpy
import signal
import sys
import tempfile
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit
from uuid import uuid4

from types import SimpleNamespace

root = Path(__file__).resolve().parent
check_ipa = runpy.run_path(str(root / "check-auth-e2e-ipa.py"))["check_ipa"]
browserstack = SimpleNamespace(**runpy.run_path(str(root / "browserstack-ios-check.py")))
CODEMAGIC = "https://api.codemagic.io"
DEVELOPMENT_AUTH = "https://viidjrhaoxcvunbfdbni.supabase.co/auth/v1"
APP_ID = r"bs://[0-9a-fA-F]{40}"


def must(name):
    value = os.getenv(name)
    if not value:
        raise RuntimeError(f"Missing configuration: {name}")
    return value


def codemagic_request(path):
    request = urllib.request.Request(CODEMAGIC + path)
    request.add_unredirected_header("x-auth-token", must("CODEMAGIC_API_TOKEN"))
    return urllib.request.urlopen(request, timeout=45)


def find_ipa(build_id):
    if not re.fullmatch(r"[A-Za-z0-9-]{10,80}", build_id):
        raise RuntimeError("Invalid Codemagic build identifier")
    with codemagic_request(f"/api/v3/builds/{build_id}") as response:
        payload = json.load(response)
    build = payload.get("build", payload)
    status = build.get("status")
    if status not in ("finished", "success", "succeeded"):
        raise RuntimeError("Codemagic build is not complete successfully")
    workflow = build.get("workflow_id") or build.get("workflowId")
    if workflow is not None and workflow != "ios-auth-e2e":
        raise RuntimeError("Codemagic build is not from the development workflow")
    entries = build.get("artifacts") or build.get("artefacts") or []
    links = [item.get("url") for item in entries if str(item.get("name", "")).lower().endswith(".ipa")]
    if len(links) != 1 or not isinstance(links[0], str):
        raise RuntimeError("Expected one private IPA artifact in the Codemagic build")
    url = urlsplit(links[0])
    if url.scheme != "https" or url.netloc != "api.codemagic.io" or not url.path.startswith("/artifacts/") or url.query or url.fragment:
        raise RuntimeError("Expected a private Codemagic artifact URL")
    return url.path


def transfer(build_id):
    path = find_ipa(build_id)
    limit = 60_000_000
    with codemagic_request(path) as response, tempfile.TemporaryDirectory() as workspace:
        final_url = urlsplit(response.url)
        if final_url.scheme != "https":
            raise RuntimeError("Invalid artifact download transport")
        ipa = Path(workspace) / "DevAuth.ipa"
        data = response.read(limit + 1)
        if len(data) > limit:
            raise RuntimeError("IPA exceeds transfer size limit")
        ipa.write_bytes(data)
        check_ipa(ipa)
        auth = base64.b64encode(f"{must('BROWSERSTACK_USERNAME')}:{must('BROWSERSTACK_ACCESS_KEY')}".encode()).decode()
        boundary = uuid4().hex
        body = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="DevAuth.ipa"\r\n'
                'Content-Type: application/octet-stream\r\n\r\n').encode() + data + f"\r\n--{boundary}--\r\n".encode()
        request = urllib.request.Request(browserstack.API + "/upload", method="POST", data=body,
            headers={"Content-Type": f"multipart/form-data; boundary={boundary}"})
        request.add_unredirected_header("Authorization", f"Basic {auth}")
        with urllib.request.urlopen(request, timeout=60) as uploaded:
            app_url = json.load(uploaded).get("app_url", "")
        if not re.fullmatch(APP_ID, app_url):
            raise RuntimeError("BrowserStack did not return a valid app URL")
    print(f"Development IPA uploaded privately to App Automate: {app_url}")
    return app_url


def verify_development_captcha():
    # One known-invalid CAPTCHA must fail before password validation. No accounts are written.
    body = json.dumps({"email": "invalid-email", "password": "development-probe-only"}).encode()
    request = urllib.request.Request(DEVELOPMENT_AUTH + "/token?grant_type=password", data=body,
        headers={"Content-Type": "application/json", "apikey": must("DEV_SUPABASE_PUBLISHABLE_KEY"),
                 "X-Supabase-Api-Version": "2024-01-01"})
    try:
        with urllib.request.urlopen(request, timeout=10):
            pass
    except urllib.error.HTTPError as error:
        result = json.load(error)
        if error.code == 400 and result.get("code", result.get("error_code")) == "captcha_failed":
            print("Development Auth CAPTCHA enforcement confirmed")
            return
    raise RuntimeError("Development Auth CAPTCHA enforcement could not be confirmed")


def wait_for_auth(endpoint):
    for _ in range(12):
        source = browserstack.request(endpoint + "/source")["value"]
        if "ログアウト" in source:
            return "signed_in"
        if re.search(r"verify you are human|select all (?:images|squares)|画像を選択|人間であること", source, re.I):
            return "challenge"
        if "認証できません" in source:
            return "rejected"
        time.sleep(1)
    return "unknown"


def native_login(app_url):
    email, password = must("DEV_TEST_EMAIL"), must("DEV_TEST_PASSWORD")
    verify_development_captcha()
    plan = browserstack.request(browserstack.API + "/plan.json")
    if not re.search(r"\b(free|trial)\b", str(plan.get("automate_plan", "")), re.I) or (
        plan.get("paid_overage_enabled") not in (None, False)
        or plan.get("parallel_sessions_running", 0) != 0
        or (type(plan.get("trial_minutes_remaining")) is int and plan["trial_minutes_remaining"] < 5)
        or not 5 <= int(os.getenv("CONFIRMED_BROWSERSTACK_FREE_MINUTES", "0")) <= 100
    ):
        raise RuntimeError("A confirmed free App Automate balance and no active session are required")
    capabilities = {
        "platformName": "iOS", "appium:automationName": "XCUITest",
        "appium:app": app_url, "appium:deviceName": "iPhone 15", "appium:newCommandTimeout": 30,
        "bstack:options": {
            "projectName": "SNOW VIKING development Auth E2E", "sessionName": "Native login and retry",
            "video": False, "debug": False, "networkLogs": False, "deviceLogs": False,
            "appiumLogs": False, "maskCommands": "setValues,getValues,screenshot",
        },
    }
    signal.signal(signal.SIGALRM, browserstack.deadline_reached)
    signal.alarm(130)
    endpoint = None
    try:
        data = browserstack.request(browserstack.HUB + "/session", "POST", {"capabilities": {"alwaysMatch": capabilities}}, timeout=60)
        session_id = data["value"]["sessionId"]
        if not re.fullmatch(r"[0-9A-Za-z-]+", session_id):
            raise RuntimeError("Unexpected Appium session identifier")
        endpoint = f"{browserstack.HUB}/session/{session_id}"
        tap = lambda xpath: browserstack.request(browserstack.element(endpoint, xpath) + "/click", "POST", {})
        tap("//*[@name='ログイン' or @label='ログイン']")
        email_field = browserstack.element(endpoint, "//XCUIElementTypeTextField")
        browserstack.request(email_field + "/value", "POST", {"text": email})
        login = "//XCUIElementTypeButton[@name='ログイン' or @label='ログイン']"

        def submit(value):
            field = browserstack.element(endpoint, "//XCUIElementTypeSecureTextField")
            browserstack.request(field + "/value", "POST", {"text": value})
            tap(login)
            return wait_for_auth(endpoint)

        def cancel_if_visible(outcome):
            if outcome != "challenge":
                return
            tap("//XCUIElementTypeButton[@name='Cancel' or @name='Close' or @name='キャンセル' or @name='閉じる']")
            browserstack.element(endpoint, "//XCUIElementTypeSecureTextField")
            print("Visible challenge cancelled; sign-in form found again")
            raise RuntimeError("Human hCaptcha challenge required; automated login result unverified")

        first = submit(uuid4().hex)
        cancel_if_visible(first)
        if first != "rejected":
            raise RuntimeError(f"Expected rejection before retry, observed {first}")
        print("Invalid password attempt ended on the sign-in form")
        second = submit(password)
        cancel_if_visible(second)
        if second != "signed_in":
            raise RuntimeError(f"Development account retry not verified: {second}")
        print("PASS: native password retry signed in to CAPTCHA-protected development Auth")
    finally:
        signal.alarm(0)
        if endpoint:
            browserstack.request(endpoint, "DELETE")
            print("BrowserStack acknowledged session termination")


def main():
    mode = os.getenv("AUTH_E2E_MODE", "preflight")
    required = ("CODEMAGIC_API_TOKEN", "BROWSERSTACK_USERNAME", "BROWSERSTACK_ACCESS_KEY",
                "DEV_SUPABASE_PUBLISHABLE_KEY", "DEV_TEST_EMAIL", "DEV_TEST_PASSWORD")
    for name in required:
        print(f"{name} configured: {bool(os.getenv(name))}")
    if mode == "preflight":
        return
    if mode not in ("transfer", "native"):
        raise RuntimeError("Unknown test mode")
    for name in required[:3]:
        must(name)
    if mode == "native":
        for name in required[3:]:
            must(name)
    app_url = transfer(must("CODEMAGIC_BUILD_ID"))
    if mode == "native":
        native_login(app_url)


if __name__ == "__main__":
    try:
        main()
    except (urllib.error.URLError, RuntimeError, ValueError, KeyError, OSError) as error:
        print(f"Stopped: {error if isinstance(error, RuntimeError) else type(error).__name__}", file=sys.stderr)
        sys.exit(1)
