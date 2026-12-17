"""Verify an iPad Release IPA and require real-device evidence before staging it."""

import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import plistlib
import re
import struct
import sys
import uuid
import zipfile
import zlib


ROOT = Path(__file__).resolve().parents[1]
APP_CONFIG = ROOT / "apps/tablet-rn/app.json"
BRAND_NAME = "绘合 Paletale"
BRAND_ICON = ROOT / "apps/tablet-rn/assets/logo.png"
PROFILES = ("release", "dev-client")
CHECKS = ("fresh_install_brand", "scan_join_empty_lobby", "manual_join", "force_quit_reopen",
          "host_offline_start", "upgrade_from_faulty_build", "open_every_modal",
          "reader_rotation_and_spread", "second_finger_rollback", "rite_unaided",
          "offline_takeover", "experience_export", "crash_delta")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def macho_identity(data):
    require(data[:4] == b"\xcf\xfa\xed\xfe", "Expected a thin 64-bit iOS executable")
    offset = 32
    identity = None
    signature_size = 0
    for _ in range(struct.unpack_from("<I", data, 16)[0]):
        command, size = struct.unpack_from("<II", data, offset)
        require(size >= 8 and offset + size <= len(data), "Invalid Mach-O load command")
        if command == 0x1B:
            identity = str(uuid.UUID(bytes=data[offset + 8:offset + 24]))
        elif command == 0x1D:
            signature_offset, signature_size = struct.unpack_from("<II", data, offset + 8)
            require(signature_offset + signature_size <= len(data), "Invalid code signature range")
        offset += size
    require(identity, "Missing Mach-O UUID")
    return identity, signature_size > 0


def icon_has_artwork(data):
    """Decode 8-bit RGB(A) PNG scanlines, including Xcode's CgBI variant."""
    require(data[:8] == b"\x89PNG\r\n\x1a\n", "Invalid icon PNG")
    chunks = {}
    offset = 8
    while offset + 12 <= len(data):
        size, kind = struct.unpack_from(">I4s", data, offset)
        chunks.setdefault(kind, []).append(data[offset + 8:offset + 8 + size])
        offset += size + 12
    width, height, depth, color, _, _, interlaced = struct.unpack(">IIBBBBB", chunks[b"IHDR"][0])
    require(width == height and 1 <= width <= 2048 and depth == 8
            and color in (2, 6) and not interlaced, "Unsupported app icon PNG format")
    channels = 4 if color == 6 else 3
    stride = width * channels
    pixels = zlib.decompress(b"".join(chunks[b"IDAT"]), -15 if b"CgBI" in chunks else 15)
    require(len(pixels) == height * (stride + 1), "Incomplete icon pixel data")
    previous = bytearray(stride)
    colors = set()
    for offset in range(0, len(pixels), stride + 1):
        mode = pixels[offset]
        require(mode <= 4, "Invalid icon PNG row filter")
        row = bytearray(pixels[offset + 1:offset + stride + 1])
        if mode:
            for index in range(stride):
                left = row[index - channels] if index >= channels else 0
                above = previous[index]
                if mode == 4:
                    corner = previous[index - channels] if index >= channels else 0
                    estimate = left + above - corner
                    prediction = min((left, above, corner), key=lambda x: abs(estimate - x))
                else:
                    prediction = (0, left, above, (left + above) // 2)[mode]
                row[index] = (row[index] + prediction) & 255
        for index in range(0, stride, channels):
            if channels == 3 or row[index + 3] == 255:
                colors.add(bytes(row[index:index + 3]))
        if len(colors) >= 16:
            return True
        previous = row
    return False


def localized_name(data):
    if data.startswith((b"bplist", b"<?xml")):
        return plistlib.loads(data).get("CFBundleDisplayName")
    encoding = "utf-16" if data.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig"
    text = data.decode(encoding)
    matches = re.findall(r'(?m)^\s*"?CFBundleDisplayName"?\s*=\s*"([^"]+)"\s*;', text)
    require(len(matches) <= 1 and (matches or "CFBundleDisplayName" not in text),
            "Cannot verify a localized display name")
    return next(iter(matches), None)


def inspect(ipa_data, *, signed=False, profile="release"):
    require(profile in PROFILES, f"Unsupported profile: {profile!r}")
    expo = json.loads(APP_CONFIG.read_text(encoding="utf-8"))["expo"]
    ios = expo["ios"]
    require(expo["name"] == BRAND_NAME
            and (APP_CONFIG.parent / ios["icon"]).resolve() == BRAND_ICON
            and BRAND_ICON.is_file(), "Expo must use the approved Paletale name and logo")
    with zipfile.ZipFile(io.BytesIO(ipa_data)) as ipa:
        names = ipa.namelist()
        require(len(names) == len(set(names)), "Duplicate paths in IPA")
        plists = [name for name in names if re.fullmatch(r"Payload/[^/]+\.app/Info\.plist", name)]
        require(len(plists) == 1, "Expected exactly one top-level Payload/*.app")
        prefix = plists[0].removesuffix("Info.plist")
        info = plistlib.loads(ipa.read(plists[0]))
        unpacked = set(names)
        problems = []
        if info.get("CFBundleDisplayName") != BRAND_NAME:
            problems.append(f"unexpected display name {info.get('CFBundleDisplayName')!r}")
        for name in names:
            if re.fullmatch(re.escape(prefix) + r"[^/]+\.lproj/InfoPlist\.strings", name):
                if localized_name(ipa.read(name)) not in (None, BRAND_NAME):
                    problems.append(f"unexpected localized display name in {name}")
        bundle_id = info["CFBundleIdentifier"]
        expected_id = ios["bundleIdentifier"]
        require(bundle_id == expected_id or (signed and bundle_id.startswith(expected_id + ".")),
                f"Unexpected bundle identifier {bundle_id}")
        for key, expected in (("CFBundleShortVersionString", expo["version"]),
                              ("CFBundleVersion", ios["buildNumber"])):
            if info.get(key) != expected:
                problems.append(f"{key} must be {expected}, found {info.get(key)!r}")
        require(2 in info.get("UIDeviceFamily", ()), "Missing iPad device family")
        app_uuid, has_signature = macho_identity(ipa.read(prefix + info["CFBundleExecutable"]))
        require(signed == has_signature, "Unexpected Mach-O signing status")
        if signed:
            require(all(prefix + name in unpacked for name in (
                "embedded.mobileprovision", "_CodeSignature/CodeResources")), "Incomplete iPad signing files")
        icon_hashes = {}
        for key in ("CFBundleIcons", "CFBundleIcons~ipad"):
            icon = info.get(key, {}).get("CFBundlePrimaryIcon", {})
            filenames = icon.get("CFBundleIconFiles", [])
            if not icon.get("CFBundleIconName") or not filenames:
                problems.append(f"missing icon registration for {key}")
            for stem in filenames:
                pattern = re.escape(prefix + stem) + r"(?:@\dx)?(?:~ipad)?\.png"
                files = [name for name in names if re.fullmatch(pattern, name)]
                if not files:
                    problems.append(f"missing compiled icon {stem}")
                for name in files:
                    data = ipa.read(name)
                    if not icon_has_artwork(data):
                        problems.append(f"blank or transparent icon {name.removeprefix(prefix)}")
                    icon_hashes[name.removeprefix(prefix)] = sha256(data)
        require(prefix + "Assets.car" in unpacked, "Missing compiled asset catalog")
        bundle_name = prefix + "main.jsbundle"
        if profile == "release":
            require(bundle_name in unpacked, "Missing Release JS bundle")
            bundle = ipa.read(bundle_name)
            require(len(bundle) > 0, "Empty Release JS bundle")
            js_hash = sha256(bundle)
        elif bundle_name in unpacked:
            bundle = ipa.read(bundle_name)
            js_hash = sha256(bundle) if len(bundle) > 0 else None
        else:
            js_hash = None
        require(not problems, "; ".join(dict.fromkeys(problems)))
        return {
            "bundle_id": bundle_id,
            "display_name": info["CFBundleDisplayName"],
            "version": info["CFBundleShortVersionString"],
            "build_number": info["CFBundleVersion"],
            "app_uuid": app_uuid,
            "icon_sha256": icon_hashes,
            "assets_sha256": sha256(ipa.read(prefix + "Assets.car")),
            "js_sha256": js_hash,
        }


def check_experience(report, sample, build_number):
    """Validate local observations. No device ID or server connection is needed."""
    header = sample.get("header", {})
    perf = sample.get("performance", {})
    require(header.get("runtime") == "release" and header.get("build") == str(build_number),
            "Use the same installed Release build, not a simulator, development or Jest report")
    require(re.fullmatch(r"iPad\d+,\d+", str(header.get("model", ""))) and
            re.fullmatch(r"ios \d+(?:\.\d+)*", str(header.get("os", ""))), "Missing iPad environment")
    require(re.fullmatch("[a-f0-9]{32}", str(header.get("session", ""))), "Missing local run")
    require(isinstance(sample.get("ranked"), list), "Missing experience ranking")
    require(perf.get("source") == "ui-interval-60hz-estimate" and
            type(perf.get("activeMs")) is int and perf["activeMs"] >= 60000 and
            type(perf.get("intervals")) is int and perf["intervals"] > 0, "Insufficient foreground sample")
    rate = perf.get("hitchRateMsPerSec")
    require(type(rate) in (float, int) and 0 <= rate <= 1000, "Missing frame interval evidence")
    if rate > 25:
        require(isinstance(report.get("hitch_review"), str) and report["hitch_review"].strip(),
                "Review high frame debt before approval")
    require(type(report.get("new_crashes")) is int and report["new_crashes"] == 0,
            "Check the actual new crash count on the installed build")
    require(type(report.get("export_seconds")) in (float, int) and 0 < report["export_seconds"] <= 60,
            "Check real export time")
    results = report.get("checks", {})
    for check in CHECKS:
        result = results.get(check, {})
        evidence = result.get("evidence")
        require(result.get("result") == "pass" and isinstance(evidence, str) and evidence.strip(),
                f"Missing or failed iPad check: {check}")
    return {"device": header["model"], "ipados": header["os"].split(" ", 1)[1],
            "build": header["build"], "hitch_estimate_ms_s": rate,
            "band": "good" if rate <= 10 else "watch" if rate <= 25 else "alert"}


def accept(data, metadata, report_path, build_record_path, experience_path):
    report = json.loads(report_path.read_text(encoding="utf-8"))
    record = json.loads(build_record_path.read_text(encoding="utf-8"))
    require(record.get("profile", "release") == "release", "Cannot promote a non-release build record")
    require(isinstance(metadata.get("js_sha256"), str) and bool(metadata["js_sha256"]),
            "Release acceptance requires a non-empty js_sha256")
    require(isinstance(record.get("package", {}).get("js_sha256"), str) and bool(record["package"]["js_sha256"]),
            "Build record is missing release js_sha256")
    digest = sha256(data)
    require(report.get("signed_ipa_sha256") == digest, "Acceptance report covers a different signed IPA")
    require(report.get("unsigned_ipa_sha256") == record["ipa_sha256"],
            "Acceptance report covers a different CI candidate")
    for key in ("display_name", "app_uuid", "version", "build_number", "icon_sha256", "assets_sha256", "js_sha256"):
        require(record["package"][key] == metadata[key], f"Signed IPA differs from CI candidate: {key}")
    for key in ("tested_at", "signed_bundle_id"):
        require(isinstance(report.get(key), str) and report[key].strip(), f"Missing device evidence: {key}")
    require(report["signed_bundle_id"] == metadata["bundle_id"], "Device report covers a different app identity")
    raw = experience_path.read_bytes()
    report.update(check_experience(report, json.loads(raw), metadata["build_number"]))
    report["experience_sha256"] = sha256(raw)
    directory = ROOT / "artifacts/ipa/verified" / digest
    directory.mkdir(parents=True, exist_ok=True)
    destination = directory / "localdm-tablet.ipa"
    (directory / "build-record.json").write_bytes(build_record_path.read_bytes())
    (directory / "device-acceptance.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n",
                                                     encoding="utf-8")
    temporary = directory / "localdm-tablet.ipa.tmp"
    temporary.write_bytes(data)
    temporary.replace(destination)
    return destination


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ipa", type=Path)
    parser.add_argument("--profile", choices=PROFILES, default="release",
                        help="Build profile to validate (default: release)")
    parser.add_argument("--record", type=Path, help="Write the unsigned build record in GitHub Actions")
    parser.add_argument("--acceptance", type=Path, help="Promote the signed IPA with this iPad test report")
    parser.add_argument("--build-record", type=Path, help="Original CI candidate record for promotion")
    parser.add_argument("--experience", type=Path, help="Local JSON exported by the installed Release build")
    args = parser.parse_args()
    evidence = (args.acceptance, args.build_record, args.experience)
    if any(evidence) and (not all(evidence) or args.record):
        parser.error("--acceptance, --build-record and --experience are required together, separately from --record")
    if args.acceptance and args.profile != "release":
        parser.error("--acceptance is only supported for --profile release")
    data = args.ipa.read_bytes()
    package = inspect(data, signed=bool(args.acceptance), profile=args.profile)
    if args.acceptance:
        print(f"iPad acceptance passed: {accept(data, package, args.acceptance, args.build_record, args.experience)}")
    elif args.record:
        record = {"profile": args.profile, "ipa_sha256": sha256(data), "commit": os.environ["GITHUB_SHA"],
                  "run": f"{os.environ['GITHUB_SERVER_URL']}/{os.environ['GITHUB_REPOSITORY']}"
                         f"/actions/runs/{os.environ['GITHUB_RUN_ID']}",
                  "run_attempt": os.environ["GITHUB_RUN_ATTEMPT"],
                  "logo_sha256": sha256(BRAND_ICON.read_bytes()), "package": package}
        args.record.parent.mkdir(parents=True, exist_ok=True)
        args.record.write_text(json.dumps(record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"Unsigned candidate verified ({args.profile}): {args.ipa}")
    else:
        print(f"Unsigned candidate verified ({args.profile}): {args.ipa}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError, struct.error, zipfile.BadZipFile, zlib.error) as error:
        sys.exit(f"iPad IPA rejected: {error}")
