"""Verify an Android tablet APK archive and emit a structured build-record.json."""

import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import struct
import sys
import zipfile


ROOT = Path(__file__).resolve().parents[1]
APP_CONFIG = ROOT / "apps/tablet-rn/app.json"
REQUIRED_FONTS = ("NotoSerifSC", "NotoSansSC", "ZCOOLXiaoWei")
REQUIRED_FONT_ALIASES = {
    "NotoSerifSC": ("NotoSerifSC", "Noto Serif SC"),
    "NotoSansSC": ("NotoSansSC", "Noto Sans SC"),
    "ZCOOLXiaoWei": ("ZCOOLXiaoWei", "ZCOOL XiaoWei"),
}
REQUIRED_ABIS = ("arm64-v8a", "armeabi-v7a")
PROFILES = ("release", "dev-client")
FONT_SIGNATURES = (b"\x00\x01\x00\x00", b"OTTO", b"true", b"ttcf")
FONT_SCAN_PREFIXES = ("assets/", "res/")
JS_BUNDLE_PATH = "assets/index.android.bundle"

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


def _utf16be_ci_regex(text: str) -> re.Pattern:
    parts = []
    for ch in text:
        if ch.isascii() and ch.isalpha():
            parts.append(
                b"\x00[" + re.escape(ch.lower().encode("ascii")) + re.escape(ch.upper().encode("ascii")) + b"]"
            )
        else:
            parts.append(re.escape(ch.encode("utf-16-be")))
    return re.compile(b"".join(parts))


def _extract_sfnt_name_strings(font_bytes: bytes, sfnt_offset: int) -> list:
    if sfnt_offset < 0 or sfnt_offset + 12 > len(font_bytes):
        return []
    num_tables = struct.unpack_from(">H", font_bytes, sfnt_offset + 4)[0]
    table_dir_end = sfnt_offset + 12 + num_tables * 16
    if table_dir_end > len(font_bytes):
        return []

    name_offset = None
    name_length = 0
    for idx in range(num_tables):
        tag, _checksum, offset, length = struct.unpack_from(">4sIII", font_bytes, sfnt_offset + 12 + idx * 16)
        if tag == b"name":
            name_offset = offset
            name_length = length
            break

    if name_offset is None or name_length < 6 or name_offset + name_length > len(font_bytes):
        return []

    _fmt, count, string_offset = struct.unpack_from(">HHH", font_bytes, name_offset)
    string_storage_start = name_offset + string_offset
    table_end = name_offset + name_length
    if string_storage_start > table_end:
        return []

    strings = []
    for idx in range(count):
        rec_pos = name_offset + 6 + idx * 12
        if rec_pos + 12 > table_end:
            break
        platform_id, _enc_id, _lang_id, _name_id, str_len, str_off = struct.unpack_from(">HHHHHH", font_bytes, rec_pos)
        start = string_storage_start + str_off
        end = start + str_len
        if end > table_end or str_len == 0:
            continue
        raw = font_bytes[start:end]
        if platform_id in (0, 3):
            decoded = raw.decode("utf-16-be", errors="ignore")
        else:
            decoded = raw.decode("latin-1", errors="ignore")
        if decoded:
            strings.append(decoded)
    return strings


def _extract_font_name_strings(font_bytes: bytes) -> list:
    header = font_bytes[:4]
    if header == b"ttcf":
        if len(font_bytes) < 12:
            return []
        num_fonts = struct.unpack_from(">I", font_bytes, 8)[0]
        if 12 + num_fonts * 4 > len(font_bytes):
            return []
        strings = []
        for idx in range(num_fonts):
            sfnt_offset = struct.unpack_from(">I", font_bytes, 12 + idx * 4)[0]
            strings.extend(_extract_sfnt_name_strings(font_bytes, sfnt_offset))
        return strings
    if header in (b"\x00\x01\x00\x00", b"OTTO", b"true"):
        return _extract_sfnt_name_strings(font_bytes, 0)
    return []


def _font_bytes_match_family(font_bytes: bytes, family: str, normalized_names: list) -> bool:
    target = family.lower()
    if any(target in name for name in normalized_names):
        return True

    aliases = REQUIRED_FONT_ALIASES.get(family, (family,))
    for alias in aliases:
        if re.search(re.escape(alias.encode("ascii")), font_bytes, re.IGNORECASE) is not None:
            return True
        if _utf16be_ci_regex(alias).search(font_bytes) is not None:
            return True
    return False


def _scan_bundled_fonts(apk: zipfile.ZipFile, infos: list) -> tuple[dict, list]:
    matched_by_family = {family: set() for family in REQUIRED_FONTS}
    detected_font_binaries = []

    for info in infos:
        name = info.filename
        if info.file_size <= 0 or name == JS_BUNDLE_PATH or not name.startswith(FONT_SCAN_PREFIXES):
            continue

        lower_name = name.lower()
        normalized_filename = re.sub(r"\s+", "", lower_name)
        if lower_name.endswith((".ttf", ".otf", ".ttc")):
            for family in REQUIRED_FONTS:
                if family.lower() in normalized_filename:
                    matched_by_family[family].add(name)

        with apk.open(info) as entry_fp:
            header = entry_fp.read(4)
            if header in FONT_SIGNATURES:
                detected_font_binaries.append(name)
                font_bytes = header + entry_fp.read()
                normalized_names = [
                    re.sub(r"\s+", "", s).lower()
                    for s in _extract_font_name_strings(font_bytes)
                ]
                for family in REQUIRED_FONTS:
                    if name not in matched_by_family[family] and _font_bytes_match_family(
                        font_bytes, family, normalized_names
                    ):
                        matched_by_family[family].add(name)

    fonts_matched = {
        family: sorted(paths)
        for family, paths in matched_by_family.items()
        if paths
    }
    return fonts_matched, sorted(detected_font_binaries)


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

        fonts_matched, detected_font_binaries = _scan_bundled_fonts(apk, infos)
        missing_fonts = [family for family in REQUIRED_FONTS if family not in fonts_matched]
        if profile == "release":
            if missing_fonts:
                sample_paths = ", ".join(detected_font_binaries[:10]) if detected_font_binaries else "(none)"
                print(
                    f"[validate-tablet-apk] Font mismatch diagnostic: found {len(detected_font_binaries)} "
                    f"TTF/OTF binary entry/entries in APK; sample paths: {sample_paths}",
                    file=sys.stderr,
                )
            require(not missing_fonts, f"Missing bundled custom font(s): {', '.join(missing_fonts)}")
            checks_passed.append("bundled_fonts")
        elif not missing_fonts:
            checks_passed.append("bundled_fonts")

        js_bundle = None
        bundle_info = by_name.get(JS_BUNDLE_PATH)
        if profile == "release":
            require(bundle_info is not None and bundle_info.file_size > 0,
                    f"Missing or empty {JS_BUNDLE_PATH} for release profile")
            bundle_bytes = apk.read(JS_BUNDLE_PATH)
            js_bundle = {
                "path": JS_BUNDLE_PATH,
                "size_bytes": len(bundle_bytes),
                "sha256": sha256(bundle_bytes),
            }
            checks_passed.append("release_js_bundle")
        elif bundle_info is not None and bundle_info.file_size > 0:
            bundle_bytes = apk.read(JS_BUNDLE_PATH)
            js_bundle = {
                "path": JS_BUNDLE_PATH,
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
