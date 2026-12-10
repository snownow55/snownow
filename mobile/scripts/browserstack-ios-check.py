"""Manual BrowserStack inventory and guarded iOS device smoke."""
import base64
import json
from io import BytesIO
import os
from pathlib import Path
import re
import signal
import subprocess
import struct
import tempfile
import sys
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit

API = "https://api-cloud.browserstack.com/app-automate"
HUB = "https://hub-cloud.browserstack.com/wd/hub"


def request(url, method="GET", data=None, timeout=20, as_text=False):
    auth = base64.b64encode(
        f'{os.environ["BROWSERSTACK_USERNAME"]}:{os.environ["BROWSERSTACK_ACCESS_KEY"]}'.encode()
    ).decode()
    headers = {"Authorization": f"Basic {auth}", "Content-Type": "application/json"}
    body = json.dumps(data).encode() if data is not None else None
    req = urllib.request.Request(url, data=body, method=method, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as response:
        if as_text:
            return response.read(2_000_000).decode(errors="replace")
        payload = response.read()
        return json.loads(payload) if payload else {}


def read(label, path):
    try:
        return request(API + path)
    except urllib.error.HTTPError as error:
        print(f"{label} HTTP {error.code}")
        return None


def read_inventory(label, path):
    response = read(label, path)
    if isinstance(response, list):
        return response
    if isinstance(response, dict):
        for key in ("apps", "data"):
            if isinstance(response.get(key), list):
                return response[key]
        message = str(response.get("message", ""))
        no_uploads = bool(re.search(
            r"no (?:uploaded )?apps?|apps? not found|(?:haven.t|not) uploaded", message, re.I
        ))
        # Classify without emitting account identifiers or provider text.
        reasons = {
            "access_or_entitlement": r"permission|unauthori[sz]|forbidden|not .{0,25}access|entitlement|not allowed",
            "trial_or_subscription": r"trial|subscri|plan|upgrad|expir|activation|valid license",
            "account_or_group": r"group|team|organization|account|user",
            "no_inventory": r"not found|does not exist|no record|no app|no upload|empty|haven.t uploaded",
            "request_or_service": r"parameter|invalid|malformed|service|unavailable|limit|try again",
        }
        categories = ",".join(key for key, pattern in reasons.items() if re.search(pattern, message, re.I))
        print(f"{label}: message returned; no_uploads={no_uploads}; categories={categories or 'unclassified'}")
        if no_uploads:
            return []
    return None


def inventory(apps, app_url):
    matches = []
    for app in apps:
        if app.get("app_url") != app_url:
            continue
        print("Exact App URL found in App Automate inventory")
        filename = str(app.get("app_name", ""))
        if not filename.lower().endswith(".ipa"):
            continue
        version = app.get("app_version")
        # Only explicit build metadata is accepted. The App Automate list
        # contract documents app_version, but does not guarantee a build field.
        build_fields = ("app_build_number", "build_number", "app_build", "bundle_version", "app_build_version", "build_version", "CFBundleVersion")
        records = [app] + [value for key, value in app.items() if key in ("metadata", "app_metadata", "app_info") and isinstance(value, dict)]
        builds = [str(record[key]) for record in records for key in build_fields if record.get(key) is not None]
        print("IPA build metadata keys present:", ",".join(key for key in build_fields if any(key in record for record in records)) or "none")
        build = builds[0] if builds else None
        version_ok = version == "1.0.2"
        expected = "8" if os.getenv("RELEASE_IOS_BUILD_8") == "true" else "6"
        build_ok = bool(builds) and all(value == expected for value in builds)
        print(f"Version field: {version if re.fullmatch(r'[0-9.]+', str(version)) else 'unreported'}")
        print(f"Build field: {build if re.fullmatch(r'[0-9]+', str(build)) else 'unreported'}")
        print(f"IPA record: version_1_0_2={version_ok}; build_{expected}={build_ok}; build_metadata_present={build is not None}")
        reported_build_ok = not builds and os.getenv("REPORTED_BUILD_8" if expected == "8" else "REPORTED_BUILD_6") == "true"
        if version_ok and reported_build_ok:
            print(f"Operator identifies this IPA as build {expected}; build number independently unverified")
        if version_ok and (build_ok or reported_build_ok) and re.fullmatch(r"bs://[0-9a-fA-F]+", str(app.get("app_url", ""))):
            matches.append(app["app_url"])
    return matches


def element(endpoint, xpath):
    value = request(endpoint + "/element", "POST", {"using": "xpath", "value": xpath})["value"]
    element_id = value["element-6066-11e4-a52e-4f735466cecf"]
    if not re.fullmatch(r"[0-9A-Za-z-]+", element_id):
        raise RuntimeError("Invalid element identifier")
    return f"{endpoint}/element/{element_id}"


def check_challenge(endpoint):
    sign_in = "//*[@name='ログイン' or @label='ログイン']"
    request(element(endpoint, sign_in) + "/click", "POST", {})
    email = element(endpoint, "//XCUIElementTypeTextField")
    password = element(endpoint, "//XCUIElementTypeSecureTextField")
    # A reserved, nonexistent address ensures that even a silent CAPTCHA
    # success cannot authenticate or change a real production account.
    request(email + "/value", "POST", {"text": "snow-device-smoke@example.invalid"})
    request(password + "/value", "POST", {"text": "dummy-password-only"})
    request(element(endpoint, "//XCUIElementTypeButton[@name='ログイン' or @label='ログイン']") + "/click", "POST", {})
    challenge = r"hcaptcha|verification challenge|select all (?:images|squares)|画像を選択"
    for _ in range(8):
        source = request(endpoint + "/source")["value"]
        if re.search(challenge, source, re.I):
            print("PASS: a CAPTCHA challenge was visible in the device accessibility tree")
            break
        time.sleep(1)
    else:
        raise RuntimeError("No visible challenge detected; CAPTCHA cancellation was not verified")
    close = "//XCUIElementTypeButton[@name='Cancel' or @name='Close' or @name='キャンセル' or @name='閉じる']"
    request(element(endpoint, close) + "/click", "POST", {})
    for _ in range(8):
        source = request(endpoint + "/source")["value"]
        if not re.search(challenge, source, re.I) and "ログイン" in source:
            print("PASS: cancelled the CAPTCHA challenge and returned to sign-in")
            return
        time.sleep(1)
    raise RuntimeError("Return to sign-in after CAPTCHA cancellation was not verified")


class DeviceDeadline(BaseException):
    pass


def webview_navigation(endpoint):
    context_endpoint = endpoint + "/context"
    webview = None
    for _ in range(4):
        contexts = request(endpoint + "/contexts", timeout=10)["value"]
        webview = next((name for name in contexts if isinstance(name, str) and name.startswith("WEBVIEW")), None)
        if webview:
            break
        time.sleep(1)
    print(f"iOS WebView context available: {bool(webview)}")
    if not webview:
        raise RuntimeError("Appium did not expose an inspectable WebView in this IPA")
    request(context_endpoint, "POST", {"name": webview}, timeout=15)

    def execute(script, args=None):
        return request(endpoint + "/execute/sync", "POST", {"script": script, "args": args or []}, timeout=12)["value"]

    def click_link(path, label):
        clicked = execute("""
          const [path, label] = arguments;
          if (location.hostname !== 'localhost') return false;
          const matching = [...document.querySelectorAll('a[href]')].filter(a =>
            a.pathname.startsWith(path) && a.textContent.includes(label));
          if (matching.length !== 1) return false;
          matching[0].click();
          return true;
        """, [path, label])
        if not clicked:
            raise RuntimeError("Expected app WebView link was not uniquely present")

    def wait_for_dom(path, selectors):
        for _ in range(8):
            if execute("""
              const [path, selectors] = arguments;
              return location.hostname === 'localhost' && location.pathname.startsWith(path) &&
                selectors.every(selector => !!document.querySelector(selector));
            """, [path, selectors]):
                return
            time.sleep(.5)
        raise RuntimeError("Expected destination DOM was not observed in the app WebView")

    try:
        if not execute("return location.hostname === 'localhost' && !!document.querySelector('#resort-search');"):
            raise RuntimeError("Appium WebView did not match the local resort list")
        if not execute("""
          const input = document.querySelector('#resort-search');
          input.value = '札幌国際';
          input.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        """):
            raise RuntimeError("Could not set the WebView resort search")
        wait_for_dom("/", ['a[href^="/resort/"]'])
        for _ in range(8):
            if execute("return document.querySelectorAll('a[href^=\"/resort/\"]').length === 1;"):
                break
            time.sleep(.5)
        click_link("/resort/", "コンディションを見る")
        wait_for_dom("/resort/", ["h1", 'a[href^="/post"]'])
        print("PASS: resort detail reached through the installed app WebView")
        click_link("/post", "このスキー場の情報を投稿")
        wait_for_dom("/post", ["textarea", "select"])
        print("PASS: signed-in posting form rendered in the installed app WebView; no report submitted")
    finally:
        request(context_endpoint, "POST", {"name": "NATIVE_APP"}, timeout=10)


def release_checks(endpoint):
    def source():
        return request(endpoint + "/source")["value"]

    def wait_for(predicate, message, seconds=8):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            if predicate(source()):
                return
            time.sleep(.5)
        raise RuntimeError(message)

    def tap(xpath):
        request(element(endpoint, xpath) + "/click", "POST", {})

    def named(text):
        return f"//*[@name='{text}' or @label='{text}']"

    def enter(xpath, value):
        request(element(endpoint, xpath) + "/value", "POST", {"text": value})

    failures = []
    guest = os.getenv("RELEASE_IOS_NAVIGATION_ONLY") == "true"

    def inspect_public_screen():
        ui = source()
        if not guest or "ログアウト" in ui or "ログイン中" in ui or re.search(r"[\w.+-]+@[\w-]+\.[A-Za-z]{2,}", ui):
            return
        raw = request(endpoint + "/screenshot")["value"]
        result = subprocess.run(
            ["tesseract", "stdin", "stdout", "-l", "jpn+eng", "--psm", "11"],
            input=base64.b64decode(raw), capture_output=True, timeout=10, check=True,
        )
        visual = re.sub(r"\s+", "", result.stdout.decode(errors="replace"))
        for marker in ("札幌国際", "全エリアのスキー場", "最新投稿", "スキー場一覧",
                       "コンディションを見る", "報を投稿", "ログインが必要", "現地コメント"):
            print(f"Public screen marker {marker}: accessibility={marker in ui}; screenshot_ocr={marker in visual}")

    def verify(label, check):
        try:
            check()
        except (RuntimeError, urllib.error.URLError, KeyError):
            print(f"NOT VERIFIED: {label}")
            if guest:
                try:
                    inspect_public_screen()
                except (subprocess.SubprocessError, urllib.error.URLError, KeyError, ValueError):
                    print("Public screenshot diagnostics unavailable")
            failures.append(label)
        else:
            print(f"PASS: {label}")

    def login(open_form=True):
        if open_form:
            tap(named("ログイン"))
        enter("//XCUIElementTypeTextField", email)
        enter("//XCUIElementTypeSecureTextField", password)
        tap("//XCUIElementTypeButton[@name='ログイン' or @label='ログイン']")
        wait_for(lambda ui: "ログアウト" in ui and "ログイン中" in ui, "Signed-in state not observed")

    def logout():
        tap(named("ログアウト"))
        wait_for(lambda ui: "ログイン" in ui and "ログアウト" not in ui, "Signed-out state not observed")

    def restart():
        for command in ("terminateApp", "activateApp"):
            request(endpoint + "/execute/sync", "POST",
                    {"script": "mobile: " + command, "args": [{"bundleId": "jp.snowviking.app"}]})
        wait_for(lambda ui: "ログアウト" in ui and "ログイン中" in ui, "Restored session not observed")

    email, password = os.getenv("IOS_TEST_EMAIL"), os.getenv("IOS_TEST_PASSWORD")
    if os.getenv("RELEASE_IOS_VISUAL") == "true":
        if not email or not password:
            raise RuntimeError("Missing dedicated test account for the final form check")

        def pointer(start, end=None):
            command = "tap" if end is None else "dragFromToForDuration"
            args = {"x": start[0], "y": start[1]} if end is None else {
                "duration": .4, "fromX": start[0], "fromY": start[1], "toX": end[0], "toY": end[1]}
            try:
                request(endpoint + "/execute/sync", "POST", {"script": "mobile: " + command, "args": [args]})
            except urllib.error.HTTPError as error:
                raise RuntimeError(f"Native {command} command failed (HTTP {error.code})") from None

        def tap_visible_text(pattern, tries=6, accent_button=False):
            try:
                window = request(endpoint + "/window/rect")["value"]
            except urllib.error.HTTPError as error:
                raise RuntimeError(f"Could not read the device viewport (HTTP {error.code})") from None
            w, h = window["width"], window["height"]
            for _ in range(tries):
                tree = source()
                if ("ログアウト" in tree or "ログイン中" in tree or "XCUIElementTypeSecureTextField" in tree
                        or re.search(r"[\w.+-]+@[\w-]+\.[A-Za-z]{2,}", tree)):
                    raise RuntimeError("Screen capture refused outside the signed-out navigation")
                try:
                    raw = base64.b64decode(request(endpoint + "/screenshot")["value"])
                except urllib.error.HTTPError as error:
                    raise RuntimeError(f"Signed-out screenshot unavailable (HTTP {error.code})") from None
                if not raw.startswith(b"\x89PNG\r\n\x1a\n"):
                    raise RuntimeError("BrowserStack screenshot format not supported")
                pixels_w, pixels_h = struct.unpack(">II", raw[16:24])
                if accent_button:
                    from PIL import Image
                    frame = Image.open(BytesIO(raw)).convert("RGB").resize((w, h))
                    groups = []
                    for y in range(65, h - 30):
                        xs = [x for x in range(w) if all(abs(a - b) < 15
                              for a, b in zip(frame.getpixel((x, y)), (185, 71, 19)))]
                        if len(xs) < w * .52 or xs[-1] - xs[0] - len(xs) > w * .16:
                            continue
                        if not groups or groups[-1][-1][0] != y - 1:
                            groups.append([])
                        groups[-1].append((y, xs[0], xs[-1]))
                    buttons = [group for group in groups if 20 <= len(group) <= 90]
                    if len(buttons) == 1:
                        y, left, right = buttons[0][len(buttons[0]) // 2]
                        pointer(((left + right) // 2, y))
                        return
                    pointer((int(w * .51), int(h * .82)), (int(w * .51), int(h * .31)))
                    time.sleep(.4)
                    continue
                result = subprocess.run(["tesseract", "stdin", "stdout", "-l", "jpn+eng", "--psm", "11", "tsv"],
                                        input=raw, capture_output=True, timeout=10, check=True)
                lines = {}
                for row in result.stdout.decode(errors="replace").splitlines()[1:]:
                    cells = row.split("\t", 11)
                    if len(cells) == 12 and cells[0] == "5" and cells[11].strip():
                        lines.setdefault(tuple(cells[1:5]), []).append(cells)
                for line in sorted(lines.values(), key=lambda rows: int(rows[0][7]), reverse=True):
                    if re.search(pattern, "".join(word[11].strip() for word in line)):
                        left, top, width, height = map(int, line[len(line) // 2][6:10])
                        x = int((left + width / 2) * w / pixels_w)
                        y = int((top + height / 2) * h / pixels_h)
                        if 8 < x < w - 8 and 45 < y < h - 34:
                            pointer((x, y))
                            return
                pointer((int(w * .51), int(h * .78)), (int(w * .51), int(h * .34)))
                time.sleep(.4)
            raise RuntimeError("Expected link was not found in the visible signed-out screen")

        live_post = os.getenv("RELEASE_IOS_VISUAL_LIVE_POST") == "true"
        if live_post:
            tap_visible_text(r"ゲレンデの今", tries=3)
            wait_for(lambda ui: "ユーザー現地投稿（無料公開）" in ui or "最新投稿順" in ui,
                     "Live resort list was not shown")
        wait_for(lambda ui: "札幌国際" in ui and "スキー場名・読み仮名" in ui,
                 "Resort data or the Japanese search field did not load", 20)
        field = "//*[@type='XCUIElementTypeSearchField' or @placeholderValue='スキー場名・読み仮名']"
        try:
            tap(field)
            enter(field, "札幌国際")
        except urllib.error.HTTPError as error:
            raise RuntimeError(f"Search field was not ready (HTTP {error.code})") from None
        wait_for(lambda ui: 'value="札幌国際"' in ui and "検索をクリア" in ui, "Search not applied")
        try:
            request(endpoint + "/execute/sync", "POST", {"script": "mobile: hideKeyboard", "args": [{}]})
        except urllib.error.HTTPError:
            pointer((190, 115))
        print("Signed-out facility search applied")
        if live_post:
            tap_visible_text(r"投稿する")
        else:
            tap_visible_text(r"コンディションを見る|詳細を見る")
            print("Screenshot-derived resort link coordinate tapped")
            wait_for(lambda ui: "最新投稿" in ui and "札幌国際" in ui, "Visual tap did not reach resort detail")
            print("PASS: resort detail reached with a screenshot-derived touch coordinate")
            locator = "//*[contains(@name,'このスキー場の情報を投稿') or contains(@label,'このスキー場の情報を投稿')]"
            try:
                cta = element(endpoint, locator)
                request(endpoint + "/execute/sync", "POST", {
                    "script": "mobile: scroll",
                    "args": [{"elementId": cta.rsplit("/", 1)[1], "toVisible": True}],
                })
                rect = request(cta + "/rect")["value"]
                screen = request(endpoint + "/window/rect")["value"]
                x, y = int(rect["x"] + rect["width"] / 2), int(rect["y"] + rect["height"] / 2)
                if not (8 < x < screen["width"] - 8 and 75 < y < screen["height"] - 45):
                    raise RuntimeError("Posting CTA remained outside the viewport")
                pointer((x, y))
                print("Tapped the posting CTA coordinate after native scroll-to-visible")
            except (urllib.error.HTTPError, RuntimeError, KeyError):
                html = source()
                print("Posting link label in accessibility: " + str("このスキー場の情報を投稿" in html))
                tap_visible_text(r"このスキー場の情報を投稿|情報を投稿", accent_button=True)
                print("Tapped the full-width accent button on the signed-out resort detail")
        wait_for(lambda ui: "投稿にはログインが必要です" in ui, "Visual tap did not reach the posting gate")
        print("PASS: resort post link reached the signed-out posting gate")
        tap_visible_text(r"^ログイン$", tries=3, accent_button=True)
        wait_for(lambda ui: "XCUIElementTypeSecureTextField" in ui, "Posting login form was not shown")
        login(open_form=False)
        wait_for(lambda ui: "現地コメント" in ui and "雪質" in ui, "Posting form did not render after login")
        print("PASS: signed-in posting form rendered on device; no report submitted")
        return

    if os.getenv("RELEASE_IOS_BUILD_8") == "true":
        request(endpoint + "/execute/sync", "POST", {"script": "mobile: activateApp",
                "args": [{"bundleId": "jp.snowviking.app"}]})
        if not email or not password:
            raise RuntimeError("Existing production test account secrets unavailable")

        def localized(ja, en):
            return f"//*[@name='{ja}' or @label='{ja}' or @name='{en}' or @label='{en}']"

        def morning():
            wait_for(lambda ui: re.search(r"朝のコンディション|Morning conditions", ui, re.I)
                     and re.search(r"札幌国際|Sapporo Kokusai|キロロ|Kiroro", ui, re.I),
                     "Morning conditions or resort data not observed", 13)
        verify("morning conditions and downloaded resort list", morning)

        def guest_diagnostics():
            ui = source()
            if ("XCUIElementTypeSecureTextField" in ui or "ログアウト" in ui or "Sign out" in ui
                    or re.search(r"[\w.+-]+@[\w-]+\.[A-Za-z]{2,}", ui)):
                return
            screenshot = base64.b64decode(request(endpoint + "/screenshot")["value"])
            result = subprocess.run(["tesseract", "stdin", "stdout", "-l", "jpn+eng", "--psm", "11"],
                                    input=screenshot, capture_output=True, timeout=10, check=True)
            screen = re.sub(r"\s+", "", result.stdout.decode(errors="replace"))
            indicators = {"home": r"朝のコンディション|Morningconditions",
                          "sign_in": r"ログイン|Signin", "post": r"投稿|Post",
                          "missing_config": r"接続設定が未完了|Authenticationisnotconfigured",
                          "empty": r"読み込み中|Loading", "launcher": r"Search|AppLibrary",
                          "native_webview": r"XCUIElementTypeWebView"}
            print("Signed-out UI diagnostic: " + str({name: bool(re.search(pattern, ui if name == "native_webview" else screen, re.I))
                                                       for name, pattern in indicators.items()}))

        if failures:
            try:
                guest_diagnostics()
            except (subprocess.SubprocessError, urllib.error.HTTPError, KeyError, ValueError):
                print("Signed-out screenshot could not be analyzed")

        def guest_gate():
            tap(localized("投稿", "Post"))
            wait_for(lambda ui: re.search(r"現在、匿名投稿を利用できません|Anonymous posting is (?:currently )?unavailable", ui, re.I),
                     "Production signed-out posting state not observed", 12)
        verify("signed-out posting unavailable in the production configuration", guest_gate)

        def member_check():
            tap(localized("ログイン", "Sign in"))
            enter("//XCUIElementTypeTextField", email)
            enter("//XCUIElementTypeSecureTextField", password)
            tap("//XCUIElementTypeButton[@name='ログイン' or @label='ログイン']")
            wait_for(lambda ui: "XCUIElementTypeSecureTextField" not in ui and re.search(r"マイページ|My page", ui, re.I),
                     "Return from the member login screen not observed", 14)
            print("PASS: production test member login completed")
            tap(localized("マイページ", "My page"))
            wait_for(lambda ui: re.search(r"自分の投稿履歴|My reports", ui, re.I)
                     and re.search(r"ログアウト|Sign out", ui, re.I), "Signed-in member page not observed", 12)
        verify("signed-in My Page and report history", member_check)

        def live_check():
            tap(localized("ホーム", "Home"))
            live_tab = "//*[starts-with(@name,'ゲレンデの今') or starts-with(@label,'ゲレンデの今') or " \
                       "starts-with(@name,'Live conditions') or starts-with(@label,'Live conditions') or @name='tab-live']"
            try:
                tap(live_tab)
            except (KeyError, urllib.error.HTTPError):
                window = request(endpoint + "/window/rect")["value"]
                request(endpoint + "/execute/sync", "POST", {"script": "mobile: tap",
                        "args": [{"x": int(window["width"] * .73), "y": 154}]})
            wait_for(lambda ui: re.search(r"最新投稿順|Latest reports|ユーザー現地投稿（無料公開）|User reports \(free access\)", ui, re.I),
                     "Live conditions view not observed", 10)
        verify("live conditions view", live_check)
        if failures:
            raise RuntimeError("One or more production screens could not be verified")
        return

    signed_in = False
    if guest:
        pass
    elif email and password:
        verify("existing test account login", login)
        if not failures and os.getenv("RELEASE_IOS_FORM_ONLY") != "true":
            verify("logout", logout)
            verify("login again", login)
        signed_in = not failures
        if signed_in and os.getenv("RELEASE_IOS_FORM_ONLY") != "true":
            verify("session retained on app relaunch", restart)
    else:
        print("SKIP: existing account login, logout, re-login and restart persistence (test account secrets unavailable)")

    if os.getenv("RELEASE_IOS_WEBVIEW") == "true":
        if not signed_in:
            raise RuntimeError("Signed-in setup failed before the WebView check")
        webview_navigation(endpoint)
        return

    resort = "札幌国際"
    if os.getenv("RELEASE_IOS_NAVIGATION_ONLY") != "true":
        verify("resort list", lambda: wait_for(
            lambda ui: "全エリアのスキー場" in ui and resort in ui, "Resort list not found", 18))

    def search():
        field = "//*[@type='XCUIElementTypeSearchField' or @placeholderValue='スキー場名・読み仮名']"
        tap(field)
        enter(field, resort)
        wait_for(lambda ui: f'value="{resort}"' in ui and "検索をクリア" in ui
                 and resort in ui and "キロロスノーワールド" not in ui, "Filtered Japanese search not observed")
    if not guest:
        verify("Japanese text entry and search filtering (direct input)", search)

    def japanese_ime():
        field = "//*[@type='XCUIElementTypeSearchField' or @placeholderValue='スキー場名・読み仮名']"
        tap(field)
        keyboard = "//XCUIElementTypeKeyboard"
        try:
            globe = element(endpoint, keyboard + "//*[contains(@name,'Next keyboard') or contains(@label,'Next keyboard') or contains(@label,'次のキーボード')]")
            request(endpoint + "/execute/sync", "POST", {"script": "mobile: touchAndHold",
                    "args": [{"elementId": globe.rsplit("/", 1)[1], "duration": 1}]})
            tap("//*[(@name='日本語かな' or @label='日本語かな' or contains(@name,'Japanese Kana') or contains(@label,'Japanese Kana'))]")
        except (KeyError, urllib.error.URLError):
            pass
        try:
            tap(keyboard + "//*[@name='あ' or @label='あ']")
        except (KeyError, urllib.error.URLError):
            print("Japanese kana key was not exposed by the device keyboard")
            raise RuntimeError("Japanese kana keyboard not available through Appium") from None
        candidate = "//*[(@name='亜' or @label='亜' or @name='阿' or @label='阿')]"
        tap(candidate)
        wait_for(lambda ui: bool(re.search(r'value="[亜阿]"', ui)), "Japanese conversion candidate not committed")

    if guest:
        verify("Japanese IME kana to kanji conversion", japanese_ime)
        try:
            tap(named("検索をクリア"))
        except (urllib.error.URLError, KeyError):
            pass
        search()

    def tap_visible_link(locator):
        window = request(endpoint + "/window/rect")["value"]
        width, height = int(window["width"]), int(window["height"])

        def gesture(command, args):
            return request(endpoint + "/execute/sync", "POST", {"script": "mobile: " + command, "args": [args]})

        for _ in range(5):
            try:
                link = element(endpoint, locator)
                rect = request(link + "/rect")["value"]
                center_x = int(rect["x"] + rect["width"] / 2)
                center_y = int(rect["y"] + rect["height"] / 2)
                if 10 < center_x < width - 10 and 105 < center_y < height - 90:
                    gesture("tap", {"x": center_x, "y": center_y})
                    return
                direction = 1 if center_y <= 105 and rect["height"] > 0 else -1
            except (KeyError, urllib.error.HTTPError):
                direction = -1
            gesture("dragFromToForDuration", {"duration": .25, "fromX": width // 2, "toX": width // 2,
                    "fromY": int(height * (.42 if direction == 1 else .74)),
                    "toY": int(height * (.73 if direction == 1 else .35))})
        raise RuntimeError("Link did not reach the visible viewport")

    def detail():
        try:
            request(endpoint + "/execute/sync", "POST", {"script": "mobile: hideKeyboard", "args": [{}]})
        except urllib.error.HTTPError:
            tap(named("朝のコンディション"))
        tap_visible_link("//XCUIElementTypeLink[contains(@name,'コンディションを見る') or "
                         "contains(@label,'コンディションを見る') or contains(@name,'詳細を見る') or "
                         "contains(@label,'詳細を見る')]")
        wait_for(lambda ui: "最新投稿" in ui and resort in ui, "Resort details not found")
    verify("resort detail", detail)

    def post():
        tap_visible_link("//XCUIElementTypeLink[contains(@name,'このスキー場の情報を投稿') or "
                         "contains(@label,'このスキー場の情報を投稿')]")
        if signed_in:
            wait_for(lambda ui: "現地コメント" in ui and "雪質" in ui, "Posting form not found")
        else:
            wait_for(lambda ui: "投稿にはログインが必要です" in ui, "Posting login gate not found")
    verify("posting form shown without submission" if signed_in else "signed-out posting login gate", post)
    if failures:
        raise RuntimeError("One or more release checks could not be verified")


def smoke(app):
    caps = {
        "platformName": "iOS",
        "appium:automationName": "XCUITest",
        "appium:app": app,
        "appium:deviceName": "iPhone 15",
        "appium:newCommandTimeout": 30,
        **({"appium:autoAcceptAlerts": True} if os.getenv("RELEASE_IOS_BUILD_8") == "true" else {}),
        "bstack:options": {
            "projectName": "SNOW VIKING",
            "buildName": "iOS 1.0.2 build 8" if os.getenv("RELEASE_IOS_BUILD_8") == "true" else "iOS 1.0.2 build 6",
            "sessionName": "Launch and verify app UI",
            **({"video": False, "debug": False, "networkLogs": False, "deviceLogs": False,
                "appiumLogs": False, "maskCommands": "setValues,getValues,screenshot"}
               if os.getenv("RELEASE_IOS_SMOKE") == "true" else {}),
        },
    }
    session = request(HUB + "/session", "POST", {"capabilities": {"alwaysMatch": caps}}, timeout=60)
    session_id = session["value"]["sessionId"]
    if not re.fullmatch(r"[0-9A-Za-z-]+", session_id):
        raise RuntimeError("Invalid session identifier")
    endpoint = f"{HUB}/session/{session_id}"
    try:
        source = request(endpoint + "/source")["value"]
        if not re.search(r"SNOW\s*VIKING|朝のコンディション|ゲレンデの今|Morning conditions", source, re.I):
            raise RuntimeError("SNOW VIKING UI not visible")
        print("PASS: the uploaded IPA started and SNOW VIKING UI was visible")
        if os.getenv("RELEASE_IOS_SMOKE") == "true":
            release_checks(endpoint)
        else:
            check_challenge(endpoint)
    finally:
        # Leave enough time for termination even if a remote command stalled.
        signal.alarm(0)
        request(endpoint, "DELETE")
        print("BrowserStack acknowledged ending the session")
        try:
            record = request(f"{API}/sessions/{session_id}.json")["automation_session"]
        except (urllib.error.URLError, KeyError, ValueError):
            print("Session summary API unavailable")
        else:
            duration = str(record.get("duration", ""))
            status = record.get("status")
            if duration.isdecimal():
                print(f"BrowserStack-reported duration: {duration} seconds")
            if status in ("running", "done", "timeout", "failed", "passed"):
                print(f"BrowserStack-reported session status: {status}")


def summarize_recording(record):
    address = record.get("video_url")
    if not isinstance(address, str):
        print("Recorded video URL absent")
        return
    location = urlsplit(address)
    if location.scheme != "https" or location.hostname != "app-automate.browserstack.com" or location.username:
        print("Recorded video URL unrecognized; did not fetch")
        return
    with tempfile.TemporaryDirectory() as temporary:
        path = Path(temporary)
        video = path / "recording.mp4"
        try:
            with urllib.request.urlopen(address, timeout=30) as response:
                if urlsplit(response.url).scheme != "https":
                    raise RuntimeError("Untrusted recording redirect")
                data = response.read(30 * 1024 * 1024 + 1)
        except urllib.error.URLError as error:
            print(f"Recorded video unavailable ({type(error).__name__})")
            return
        if len(data) > 30 * 1024 * 1024:
            print("Recorded video exceeds diagnostic download limit")
            return
        video.write_bytes(data)
        result = subprocess.run(
            ["ffmpeg", "-nostdin", "-v", "error", "-i", str(video),
             "-vf", "fps=1,scale=800:-1", "-frames:v", "60", str(path / "%03d.png")],
            capture_output=True, timeout=45,
        )
        if result.returncode:
            print("Recorded video could not be decoded")
            return
        markers = {
            "app_home": r"SNOWVIKING|ゲレンデの今|朝のコンディション",
            "login_form": r"メールアドレス|パスワードを忘れ",
            "dummy_email": r"snow.device.smoke|example.invalid",
            "processing": r"処理中",
            "account_error": r"認証できません|認証できま|接続設定をご確認",
            "visible_challenge": r"hcaptcha|selectall|verifyyouarehuman|画像をすべて|画像を選択|人間であること",
            "keyboard": r"space|return|スペース|改行",
        }
        hits = {name: [] for name in markers}
        for frame in sorted(path.glob("*.png")):
            result = subprocess.run(
                ["tesseract", str(frame), "stdout", "-l", "jpn+eng", "--psm", "11"],
                capture_output=True, timeout=5,
            )
            screen = re.sub(r"\s+", "", result.stdout.decode(errors="replace"))
            for name, pattern in markers.items():
                if re.search(pattern, screen, re.I):
                    hits[name].append(int(frame.stem) - 1)
        print(f"Recorded video decoded; one frame per second, frames={len(list(path.glob('*.png')))}")
        for name, seconds in hits.items():
            print(f"Video OCR {name}: {','.join(map(str, seconds)) or 'none'}")


def summarize_device_log(build_id, session_id):
    try:
        trace = request(f"{API}/builds/{build_id}/sessions/{session_id}/devicelogs", as_text=True)
    except urllib.error.URLError as error:
        code = error.code if isinstance(error, urllib.error.HTTPError) else type(error).__name__
        print(f"Recorded device log unavailable: {code}")
        return
    print(f"Recorded device log retrieved; bytes={len(trace.encode())}")
    signals = {
        "captcha_or_bridge_named": r"HCaptcha|AuthCaptchaPlugin|AuthCaptcha",
        "captcha_start_error": r"CAPTCHA could not start|Invalid CAPTCHA configuration|CAPTCHA is unavailable|AuthCaptcha.*not implemented",
        "captcha_result_error": r"CAPTCHA verification did not complete|invalid.sitekey|invalid.domain",
        "webview_navigation_error": r"didFailProvisionalNavigation|NSURLErrorDomain",
    }
    for name, pattern in signals.items():
        print(f"Device log {name}={bool(re.search(pattern, trace, re.I))}")


def inspect_session(app_url):
    build_rows = request(API + "/builds.json?limit=10")
    builds = [
        row["automation_build"] for row in build_rows
        if row.get("automation_build", {}).get("name") == "iOS 1.0.2 build 6"
    ]
    if not builds:
        raise RuntimeError("No matching BrowserStack build record found")
    build_id = builds[0]["hashed_id"]
    if not re.fullmatch(r"[0-9A-Za-z-]+", build_id):
        raise RuntimeError("Invalid build identifier")
    rows = request(f"{API}/builds/{build_id}/sessions.json?limit=10")
    sessions = [
        row["automation_session"] for row in rows
        if row.get("automation_session", {}).get("app_details", {}).get("app_url") == app_url
    ]
    print(f"Matching sessions in BrowserStack build: {len(sessions)}")
    if os.getenv("RELEASE_IOS_SMOKE") == "true":
        for session in sessions:
            status, duration = session.get("status"), session.get("duration")
            if status in ("running", "done", "timeout", "failed", "passed"):
                duration = str(duration)
                print(f"Matching IPA session: {status}; seconds={duration if duration.isdecimal() else 'unreported'}")
        if not sessions or any(session.get("status") not in ("done", "timeout", "failed", "passed") for session in sessions):
            raise RuntimeError("Terminal state not confirmed for every matching session")
        return
    if len(sessions) != 1:
        raise RuntimeError("Expected exactly one session for the app and build label")
    session_id = sessions[0]["hashed_id"]
    if not re.fullmatch(r"[0-9A-Za-z-]+", session_id):
        raise RuntimeError("Invalid session identifier")
    record = request(f"{API}/sessions/{session_id}.json")["automation_session"]
    if record.get("app_details", {}).get("app_url") != app_url:
        raise RuntimeError("Recorded session app URL differs from input")
    status = record.get("status")
    if status in ("running", "done", "timeout", "failed", "passed"):
        print(f"Recorded BrowserStack session status: {status}")
    duration = str(record.get("duration", ""))
    if duration.isdecimal():
        print(f"Recorded BrowserStack duration seconds: {duration}")
    print(f"Client-requested termination recorded: {record.get('reason') == 'CLIENT_STOPPED_SESSION'}")
    try:
        trace = request(f"{API}/builds/{build_id}/sessions/{session_id}/appiumlogs", as_text=True)
    except urllib.error.URLError:
        print("Recorded Appium log not available")
    else:
        print("Recorded Appium log available")
        print(f"Appium recorded a source request: {bool(re.search(r'/(?:source)\b', trace))}")
        print(f"Appium log contains hCaptcha domain: {bool(re.search(r'[a-z.]*hcaptcha\.com', trace, re.I))}")
        print(f"Appium log contains the app authentication error: {'認証できませんでした' in trace}")
        for command in ("click", "value"):
            pattern = rf"POST /(?:wd/hub/)?session/[^\s/]+/element/[^\s/]+/{command}\b"
            print(f"Appium {command} command lines: {len(re.findall(pattern, trace, re.I))}")
        print(f"Appium screenshot command recorded: {bool(re.search(r'GET /[^ ]+/screenshot', trace))}")
        print(f"Appium recorded dummy login email: {'snow-device-smoke@example.invalid' in trace}")
    if os.getenv("ANALYZE_IOS_RECORDING") == "true":
        summarize_device_log(build_id, session_id)
        print(f"Standalone screenshot metadata present: {any('screenshot' in key.lower() and bool(value) for key, value in record.items())}")
        try:
            summarize_recording(record)
        except subprocess.TimeoutExpired:
            print("Recording analysis timed out")
    if status not in ("done", "timeout", "failed", "passed"):
        raise RuntimeError("Terminal session status not confirmed")


def deadline_reached(*_):
    raise DeviceDeadline("Device test reached its 130-second deadline")


def main():
    for key in ("BROWSERSTACK_USERNAME", "BROWSERSTACK_ACCESS_KEY"):
        print(f"{key} available: {bool(os.getenv(key))}")
    if not all(os.getenv(key) for key in ("BROWSERSTACK_USERNAME", "BROWSERSTACK_ACCESS_KEY")):
        raise RuntimeError("BrowserStack credentials unavailable")

    app_url = os.getenv("EXPECTED_IOS_APP_URL", "")
    if not re.fullmatch(r"bs://[0-9a-fA-F]{40}", app_url):
        raise RuntimeError("A valid exact App Automate URL is required")
    if os.getenv("INSPECT_IOS_SESSION") == "true":
        if os.getenv("RUN_IOS_DEVICE") == "true":
            raise RuntimeError("Session inspection and device execution are mutually exclusive")
        inspect_session(app_url)
        return
    plan = read("App Automate plan", "/plan.json")
    individual = read_inventory("App Automate individual inventory", "/recent_apps?limit=30")
    group = read_inventory("App Automate group inventory", "/recent_group_apps?limit=30")
    apps = list({
        row.get("app_url"): row for source in (individual, group) if source is not None
        for row in source if isinstance(row, dict)
    }.values()) if individual is not None or group is not None else None
    plan = plan if isinstance(plan, dict) else {}
    plan_name = plan.get("automate_plan", "")
    print(f"Plan name present: {bool(plan_name)}; trial balance field present: {'trial_minutes_remaining' in plan}")
    for label, key in (("free minutes", "trial_minutes_remaining"), ("overage", "paid_overage_enabled")):
        print(f"Plan {label} evidence field present: {key in plan}")
    is_trial = isinstance(plan_name, str) and bool(re.search(r"\b(trial|free)\b", plan_name, re.I))
    print(f"App Automate plan API reachable; free_or_trial_label={is_trial}")
    print(f"Trial term explicitly in plan label: {isinstance(plan_name, str) and bool(re.search(r'\btrial\b', plan_name, re.I))}")
    inventory_ready = isinstance(apps, list)
    matches = inventory(apps, app_url) if inventory_ready else []
    print(f"IPA inventory readable: {inventory_ready}; records: {len(apps) if inventory_ready else 0}; eligible exact URL matches: {len(matches)}")
    # The documented plan endpoint may omit billing counters. The official
    # trial is 100 minutes and does not become paid without a paid agreement.
    # An operator may attest to the dashboard balance and no contract; a
    # contradictory provider response still vetoes the launch.
    remaining = plan.get("trial_minutes_remaining")
    overage = plan.get("paid_overage_enabled")
    reported = int(os.getenv("CONFIRMED_FREE_MINUTES", "0"))
    quota_ok = is_trial and (
        (type(remaining) is int and remaining >= 5 and overage is False)
        or (5 <= reported <= 100 and remaining is None and overage in (None, False))
    ) and plan.get("parallel_sessions_running", 0) == 0
    if quota_ok and remaining is None:
        print("Free balance and no paid contract confirmed by operator; account plan checked by API")
    print(f"Free device minutes and no paid overage verified: {quota_ok}")
    if os.getenv("RUN_IOS_DEVICE") != "true":
        print("Preflight only: no BrowserStack device session created")
        return
    if not quota_ok or len(matches) != 1:
        raise RuntimeError("Device run blocked: free quota or exact IPA build could not be verified")
    signal.signal(signal.SIGALRM, deadline_reached)
    signal.alarm(130)
    try:
        smoke(matches[0])
    finally:
        signal.alarm(0)


if __name__ == "__main__":
    try:
        main()
    except (urllib.error.URLError, RuntimeError, DeviceDeadline, ValueError, KeyError) as error:
        # Never print HTTP bodies, request headers or an Authorization URL.
        print(f"Stopped safely: {error if isinstance(error, (RuntimeError, DeviceDeadline)) else type(error).__name__}", file=sys.stderr)
        sys.exit(1)
