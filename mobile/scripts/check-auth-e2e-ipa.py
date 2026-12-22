"""Verify the signed artifact's bundled configuration without executing the IPA."""
import plistlib
import re
import sys
import zipfile

DEVELOPMENT_AUTH = b"https://viidjrhaoxcvunbfdbni.supabase.co"
PRODUCTION_AUTH = b"https://rtgqyctqjfoercdymssd.supabase.co"
DEVELOPMENT_HCAPTCHA_ORIGIN = b"https://snownow-git-feat-guest-post-isolation-snownow2.vercel.app"


def check_ipa(path):
    with zipfile.ZipFile(path) as archive:
        names = archive.namelist()
        plists = [name for name in names if re.fullmatch(r"Payload/[^/]+\.app/Info\.plist", name)]
        if len(plists) != 1:
            raise RuntimeError("Expected exactly one iOS app in the IPA")
        root = plists[0].removesuffix("Info.plist")
        info = plistlib.loads(archive.read(plists[0]))
        if info.get("CFBundleIdentifier") != "jp.snowviking.app" or root + "_CodeSignature/CodeResources" not in names:
            raise RuntimeError("Expected the signed SNOW VIKING app")
        if info.get("CFBundleShortVersionString") != "1.0.3":
            raise RuntimeError("Expected iOS release candidate 1.0.3")
        if info.get("CFBundleDisplayName") != "SNOW VIKING DEV":
            raise RuntimeError("Expected the labeled development IPA")
        executable = archive.read(root + info["CFBundleExecutable"])
        if b"GuestPreviewPlugin" not in executable or DEVELOPMENT_HCAPTCHA_ORIGIN not in executable:
            raise RuntimeError("Missing native Preview transport")
        javascript = [archive.read(name) for name in names if name.startswith(root + "public/") and name.endswith(".js")]
        if not any(DEVELOPMENT_AUTH in part for part in javascript) or any(PRODUCTION_AUTH in part for part in javascript):
            raise RuntimeError("IPA does not exclusively target development Supabase")
        if not any(DEVELOPMENT_HCAPTCHA_ORIGIN in part for part in javascript) or not any(b"AuthCaptcha" in part for part in javascript):
            raise RuntimeError("Development hCaptcha bridge configuration is missing")
        if not any(b"GuestPreview" in part for part in javascript) or any(
            re.search(rb"sb_secret_[A-Za-z0-9_-]{16,}|_vercel_share=|_vercel_jwt=|x-vercel-protection-bypass", part)
            for part in javascript
        ):
            raise RuntimeError("Invalid development guest bridge or embedded credentials")
    if not any(b"submit_snow_post" in part and b"posting_status" in part for part in javascript):
        raise RuntimeError("Development posting RPC adapter missing from the IPA")
    print("Development IPA bundle identity, signature resources, Auth and posting adapter verified")
    return info


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Expected exactly one signed IPA path")
    check_ipa(sys.argv[1])
