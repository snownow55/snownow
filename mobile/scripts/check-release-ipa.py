"""Inspect a Codemagic distribution artifact without sending it to Apple."""
import os
import plistlib
import re
import sys
from zipfile import ZipFile


def check(path, expected):
    if not expected.isdecimal() or int(expected) <= 8:
        raise ValueError("Missing App Store Connect build number")
    with ZipFile(path) as package:
        names = package.namelist()
        [plist] = [p for p in names if re.fullmatch(r"Payload/[^/]+\.app/Info\.plist", p)]
        info = plistlib.loads(package.read(plist))
        root = plist.removesuffix("Info.plist")
        for field, value in {"CFBundleIdentifier": "jp.snowviking.app",
                             "CFBundleDisplayName": "SNOW VIKING",
                             "CFBundleShortVersionString": "1.0.3",
                             "CFBundleVersion": expected}.items():
            if info.get(field) != value:
                raise ValueError("Unexpected " + field)
        if set(info.get("CFBundleLocalizations", [])) != {"ja", "en", "zh-Hans", "zh-Hant"}:
            raise ValueError("Incorrect localization metadata")
        if root + "_CodeSignature/CodeResources" not in names:
            raise ValueError("Missing signature resources")
        if b"GuestPreviewPlugin" in package.read(root + info["CFBundleExecutable"]):
            raise ValueError("Preview transport found in distribution binary")
        bundle = b"\n".join(package.read(f) for f in names
                            if f.startswith(root + "public/") and f.endswith(".js"))
        for key in ("https://rtgqyctqjfoercdymssd.supabase.co", "https://snowviking.jp",
                    "AuthCaptcha", "zh-Hans", "zh-Hant", os.environ["VITE_HCAPTCHA_SITE_KEY"]):
            if not key or key.encode() not in bundle:
                raise ValueError("Missing release configuration in bundled client")
        if b"https://viidjrhaoxcvunbfdbni.supabase.co" in bundle or b"submit_snow_post" in bundle:
            raise ValueError("Development Auth or posting adapter in distribution client")
    print(f"Checked SNOW VIKING 1.0.3 ({expected}) distribution metadata and bundle")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Expected one exported IPA")
    check(sys.argv[1], os.environ["IOS_NEXT_BUILD"])
