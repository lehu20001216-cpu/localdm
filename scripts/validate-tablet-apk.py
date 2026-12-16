"""Verify an Android tablet APK archive and emit a structured build-record.json."""

import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import sys
import zipfile


ROOT = Path(__file__).resolve().parents[1]
APP_CONFIG = ROOT / "apps/tablet-rn/app.json"
REQUIRED_FONTS = ("NotoSerifSC", "NotoSansSC", "ZCOOLXiaoWei")
REQUIRED_ABIS = ("arm64-v8a", "armeabi-v7a")
PROFILES = ("release", "dev-client")

FORBIDDEN_APPLE_PATTERNS = (
    re.compile(r"(?:^|/)Payload/", re.IGNORECASE),
    re.compile(r"(?:^|/)[^/]+\.app/", re.IGNORECASE),
    re.compile(r"\.mobileprovision$", re.IGNORECASE),
    re.compile(r"(?:^|/)_CodeSignature/", re.IGNORECASE),
    re.compile(r"(?:^|/)Info\.plist$", re.IGNORECASE),
    re.compile(r"(?:^|/)Assets\.car$", re.IGNORECASE),
    re.compile(r"(?:^|/)main\.jsbundle$", re.IGNORECASE),
    re.compile(r"\.dylib$", re.IGNORECASE),
    re.compile(r"\.framework/", re.IGNORECASE),
)

FORBIDDEN_FIXTURE_OR_SECRET_PATTERNS = (
    re.compile(r"(?:^|/)\.env(?:\.[^/]+)?$", re.IGNORECASE),
    re.compile(r"\.(?:pem|p12|jks|keystore)$", re.IGNORECASE),
    re.compile(r"(?:^|/)secrets/", re.IGNORECASE),
    re.compile(r"(?:^|/)sessions\.db$", re.IGNORECASE),
    re.compile(r"(?:^|/)settings\.json$", re.IGNORECASE),
    re.compile(r"(?:^|/)__tests__/", re.IGNORECASE),
    re.compile(r"\.(?:test|spec)\.[jt]sx?$", re.IGNORECASE),
    re.compile(r"(?:^|/)fixtures/", re.IGNORECASE),
)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def load_app_metadata():
    if not APP_CONFIG.is_file():
        return {}
    expo = json.loads(APP_CONFIG.read_text(encoding="utf-8")).get("expo", {})
    android = expo.get("android", {})
    return {
        "display_name": expo.get("name"),
        "version": expo.get("version"),
        "android_package": android.get("package"),
        "version_code": android.get("versionCode"),
    }


def inspect_apk(apk_data: bytes, *, profile: str = "release") -> dict:
    require(profile in PROFILES, f"Unsupported profile: {profile!r}")
    require(len(apk_data) > 0, "APK file is empty")

    checks_passed = []
    with zipfile.ZipFile(io.BytesIO(apk_data)) as apk:
        bad_entry = apk.testzip()
        require(bad_entry is None, f"Corrupted ZIP entry in APK: {bad_entry}")
        infos = apk.infolist()
        names = [info.filename for info in infos]
        require(len(names) > 0, "APK archive contains no entries")
        require(len(names) == len(set(names)), "Duplicate entry paths in APK archive")
        checks_passed.append("zip_integrity")

        by_name = {info.filename: info for info in infos}

        manifest = by_name.get("AndroidManifest.xml")
        require(manifest is not None and manifest.file_size > 0,
                "Missing or empty AndroidManifest.xml")
        checks_passed.append("android_manifest")

        dex_entries = [
            info for info in infos
            if re.fullmatch(r"classes\d*\.dex", info.filename) and info.file_size > 0
        ]
        require(len(dex_entries) >= 1, "Missing non-empty classes*.dex bytecode")
        checks_passed.append("dex_bytecode")

        abis = set()
        for info in infos:
            match = re.fullmatch(r"lib/([^/]+)/[^/]+\.so", info.filename)
            if match and info.file_size > 0:
                abis.add(match.group(1))
        require(any(abi in abis for abi in REQUIRED_ABIS),
                f"Missing native .so libraries for {REQUIRED_ABIS}; found ABIs: {sorted(abis)}")
        checks_passed.append("native_libraries")

        font_files = [
            info.filename for info in infos
            if info.file_size > 0 and info.filename.lower().endswith((".ttf", ".otf"))
        ]
        fonts_matched = {}
        missing_fonts = []
        for family in REQUIRED_FONTS:
            needle = family.lower()
            matches = sorted(name for name in font_files if needle in name.lower())
            if not matches:
                missing_fonts.append(family)
            else:
                fonts_matched[family] = matches
        require(not missing_fonts, f"Missing bundled custom font(s): {', '.join(missing_fonts)}")
        checks_passed.append("bundled_fonts")

        js_bundle = None
        bundle_info = by_name.get("assets/index.android.bundle")
        if profile == "release":
            require(bundle_info is not None and bundle_info.file_size > 0,
                    "Missing or empty assets/index.android.bundle for release profile")
            bundle_bytes = apk.read("assets/index.android.bundle")
            js_bundle = {
                "path": "assets/index.android.bundle",
                "size_bytes": len(bundle_bytes),
                "sha256": sha256(bundle_bytes),
            }
            checks_passed.append("release_js_bundle")
        elif bundle_info is not None and bundle_info.file_size > 0:
            bundle_bytes = apk.read("assets/index.android.bundle")
            js_bundle = {
                "path": "assets/index.android.bundle",
                "size_bytes": len(bundle_bytes),
                "sha256": sha256(bundle_bytes),
            }

        apple_hits = [
            name for name in names
            if any(pattern.search(name) for pattern in FORBIDDEN_APPLE_PATTERNS)
        ]
        require(not apple_hits, f"Forbidden Apple-only artifact(s) bundled: {', '.join(apple_hits[:5])}")
        checks_passed.append("no_apple_artifacts")

        fixture_hits = [
            name for name in names
            if any(pattern.search(name) for pattern in FORBIDDEN_FIXTURE_OR_SECRET_PATTERNS)
        ]
        require(not fixture_hits,
                f"Forbidden test fixture or secret artifact(s) bundled: {', '.join(fixture_hits[:5])}")
        checks_passed.append("no_fixtures_or_secrets")

    return {
        "size_bytes": len(apk_data),
        "sha256": sha256(apk_data),
        "profile": profile,
        "dex_count": len(dex_entries),
        "abis": sorted(abis),
        "fonts_matched": fonts_matched,
        "js_bundle": js_bundle,
        "checks_passed": checks_passed,
    }


def build_record(apk_path: Path, report: dict) -> dict:
    record = {
        "apk_file": apk_path.name,
        **report,
    }
    app_meta = load_app_metadata()
    if app_meta:
        record["app"] = app_meta
    if "GITHUB_SHA" in os.environ:
        record["commit"] = os.environ["GITHUB_SHA"]
    if all(k in os.environ for k in ("GITHUB_SERVER_URL", "GITHUB_REPOSITORY", "GITHUB_RUN_ID")):
        record["run"] = (
            f"{os.environ['GITHUB_SERVER_URL']}/{os.environ['GITHUB_REPOSITORY']}"
            f"/actions/runs/{os.environ['GITHUB_RUN_ID']}"
        )
    if "GITHUB_RUN_ATTEMPT" in os.environ:
        record["run_attempt"] = os.environ["GITHUB_RUN_ATTEMPT"]
    return record


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk", type=Path, help="Path to the built Android APK file")
    parser.add_argument("--profile", choices=PROFILES, default="release",
                        help="Build profile to validate (default: release)")
    parser.add_argument("--record", type=Path,
                        help="Optional path to write JSON build-record.json")
    args = parser.parse_args()

    require(args.apk.is_file(), f"APK file not found: {args.apk}")
    apk_data = args.apk.read_bytes()
    report = inspect_apk(apk_data, profile=args.profile)
    record = build_record(args.apk, report)

    if args.record:
        args.record.parent.mkdir(parents=True, exist_ok=True)
        args.record.write_text(json.dumps(record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(
        f"Android APK verified ({args.profile}): {args.apk} "
        f"[size={report['size_bytes']}B, dex={report['dex_count']}, abis={','.join(report['abis'])}]"
    )


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError, zipfile.BadZipFile) as error:
        sys.exit(f"Android APK rejected: {error}")
