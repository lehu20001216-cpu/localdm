"""Unit tests for scripts/validate-tablet-ipa.py release and dev-client profiles."""

import importlib.util
import io
import json
import os
from pathlib import Path
import plistlib
import struct
import subprocess
import sys
import tempfile
import unittest
import uuid
import zipfile
import zlib


SCRIPT_PATH = Path(__file__).resolve().with_name("validate-tablet-ipa.py")
SPEC = importlib.util.spec_from_file_location("validate_tablet_ipa", SCRIPT_PATH)
assert SPEC and SPEC.loader
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


def make_macho(app_uuid: uuid.UUID, *, signed: bool = False) -> bytes:
    """Build a minimal valid thin 64-bit Mach-O binary with LC_UUID (and optional LC_CODE_SIGNATURE)."""
    uuid_cmd = struct.pack("<II", 0x1B, 24) + app_uuid.bytes
    cmds = [uuid_cmd]
    extra = b""
    if signed:
        sig_data = b"SIGN" * 4
        sig_offset = 32 + len(uuid_cmd) + 16
        cmds.append(struct.pack("<IIII", 0x1D, 16, sig_offset, len(sig_data)))
        extra = sig_data
    load_bytes = b"".join(cmds)
    header = struct.pack(
        "<IIIIIIII",
        0xFEEDFACF,  # MH_MAGIC_64
        0x0100000C,  # CPU_TYPE_ARM64
        0,
        2,           # MH_EXECUTE
        len(cmds),
        len(load_bytes),
        0,
        0,
    )
    return header + load_bytes + extra


def make_icon_png(width: int = 8, height: int = 8) -> bytes:
    """Build a valid 8-bit RGB PNG with >= 16 distinct colors."""
    def chunk(kind: bytes, payload: bytes) -> bytes:
        return (
            struct.pack(">I", len(payload))
            + kind
            + payload
            + struct.pack(">I", zlib.crc32(kind + payload) & 0xFFFFFFFF)
        )

    rows = bytearray()
    for y in range(height):
        rows.append(0)  # filter type 0
        for x in range(width):
            rows.extend(((x * 31) & 255, (y * 29) & 255, ((x + y) * 17) & 255))
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(bytes(rows)))
        + chunk(b"IEND", b"")
    )


def make_ipa(
    *,
    js_bundle: bytes | None = b"console.log('release');",
    signed: bool = False,
    include_assets: bool = True,
    bundle_id: str | None = None,
) -> bytes:
    expo = json.loads(MODULE.APP_CONFIG.read_text(encoding="utf-8"))["expo"]
    ios = expo["ios"]
    info = {
        "CFBundleDisplayName": MODULE.BRAND_NAME,
        "CFBundleIdentifier": bundle_id or ios["bundleIdentifier"],
        "CFBundleShortVersionString": expo["version"],
        "CFBundleVersion": ios["buildNumber"],
        "CFBundleExecutable": "LocalDmTablet",
        "UIDeviceFamily": [1, 2],
        "CFBundleIcons": {
            "CFBundlePrimaryIcon": {
                "CFBundleIconName": "AppIcon",
                "CFBundleIconFiles": ["AppIcon60x60"],
            }
        },
        "CFBundleIcons~ipad": {
            "CFBundlePrimaryIcon": {
                "CFBundleIconName": "AppIcon",
                "CFBundleIconFiles": ["AppIcon76x76"],
            }
        },
    }
    prefix = "Payload/LocalDmTablet.app/"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(prefix + "Info.plist", plistlib.dumps(info))
        zf.writestr(prefix + "LocalDmTablet", make_macho(uuid.UUID("11111111-2222-3333-4444-555555555555"), signed=signed))
        icon_png = make_icon_png()
        zf.writestr(prefix + "AppIcon60x60@2x.png", icon_png)
        zf.writestr(prefix + "AppIcon76x76@2x~ipad.png", icon_png)
        if include_assets:
            zf.writestr(prefix + "Assets.car", b"CAR-DATA")
        if js_bundle is not None:
            zf.writestr(prefix + "main.jsbundle", js_bundle)
        if signed:
            zf.writestr(prefix + "embedded.mobileprovision", b"provision")
            zf.writestr(prefix + "_CodeSignature/CodeResources", b"<plist/>")
    return buf.getvalue()


class ValidateTabletIpaTests(unittest.TestCase):
    def test_release_requires_non_empty_js_bundle(self):
        missing = make_ipa(js_bundle=None)
        with self.assertRaisesRegex(ValueError, "Missing Release JS bundle"):
            MODULE.inspect(missing, profile="release")

        empty = make_ipa(js_bundle=b"")
        with self.assertRaisesRegex(ValueError, "Empty Release JS bundle"):
            MODULE.inspect(empty, profile="release")

        valid = make_ipa(js_bundle=b"bundle-v1")
        meta = MODULE.inspect(valid, profile="release")
        self.assertEqual(meta["js_sha256"], MODULE.sha256(b"bundle-v1"))

    def test_dev_client_allows_missing_js_bundle_and_keeps_structural_checks(self):
        dev_ipa = make_ipa(js_bundle=None)
        meta = MODULE.inspect(dev_ipa, profile="dev-client")
        self.assertIsNone(meta["js_sha256"])
        self.assertEqual(meta["display_name"], MODULE.BRAND_NAME)

        dev_with_bundle = make_ipa(js_bundle=b"dev-bundle")
        meta_with_bundle = MODULE.inspect(dev_with_bundle, profile="dev-client")
        self.assertEqual(meta_with_bundle["js_sha256"], MODULE.sha256(b"dev-bundle"))

        broken_assets = make_ipa(js_bundle=None, include_assets=False)
        with self.assertRaisesRegex(ValueError, "Missing compiled asset catalog"):
            MODULE.inspect(broken_assets, profile="dev-client")

        wrong_bundle = make_ipa(js_bundle=None, bundle_id="com.example.wrong")
        with self.assertRaisesRegex(ValueError, "Unexpected bundle identifier"):
            MODULE.inspect(wrong_bundle, profile="dev-client")

    def test_cli_record_emits_provenance_for_dev_client_and_release(self):
        env = {
            **os.environ,
            "GITHUB_SHA": "abc1234567890",
            "GITHUB_SERVER_URL": "https://github.com",
            "GITHUB_REPOSITORY": "lehu20001216-cpu/localdm",
            "GITHUB_RUN_ID": "987654",
            "GITHUB_RUN_ATTEMPT": "1",
        }
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            for profile, js_bundle in (("release", b"release-js"), ("dev-client", None)):
                ipa_path = tmp_dir / f"{profile}.ipa"
                record_path = tmp_dir / f"{profile}-record.json"
                ipa_bytes = make_ipa(js_bundle=js_bundle)
                ipa_path.write_bytes(ipa_bytes)

                proc = subprocess.run(
                    [sys.executable, str(SCRIPT_PATH), str(ipa_path), "--profile", profile, "--record", str(record_path)],
                    env=env,
                    capture_output=True,
                    text=True,
                )
                self.assertEqual(proc.returncode, 0, f"{profile} failed: {proc.stderr}\n{proc.stdout}")
                record = json.loads(record_path.read_text(encoding="utf-8"))
                self.assertEqual(record["profile"], profile)
                self.assertEqual(record["ipa_sha256"], MODULE.sha256(ipa_bytes))
                self.assertEqual(record["commit"], "abc1234567890")
                self.assertEqual(record["run"], "https://github.com/lehu20001216-cpu/localdm/actions/runs/987654")
                self.assertEqual(record["run_attempt"], "1")
                self.assertTrue(record["logo_sha256"])
                if profile == "release":
                    self.assertEqual(record["package"]["js_sha256"], MODULE.sha256(b"release-js"))
                else:
                    self.assertIsNone(record["package"]["js_sha256"])

    def test_cli_rejects_acceptance_with_dev_client_profile(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            ipa_path = tmp_dir / "dev.ipa"
            ipa_path.write_bytes(make_ipa(js_bundle=None, signed=True))
            dummy = tmp_dir / "dummy.json"
            dummy.write_text("{}", encoding="utf-8")

            proc = subprocess.run(
                [
                    sys.executable,
                    str(SCRIPT_PATH),
                    str(ipa_path),
                    "--profile",
                    "dev-client",
                    "--acceptance",
                    str(dummy),
                    "--build-record",
                    str(dummy),
                    "--experience",
                    str(dummy),
                ],
                capture_output=True,
                text=True,
            )
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn("--acceptance is only supported for --profile release", proc.stderr)

    def test_accept_rejects_dev_client_build_record(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            signed_ipa = make_ipa(js_bundle=b"release-js", signed=True)
            metadata = MODULE.inspect(signed_ipa, signed=True, profile="release")
            report_path = tmp_dir / "report.json"
            record_path = tmp_dir / "build-record.json"
            experience_path = tmp_dir / "experience.json"

            report_path.write_text(json.dumps({"signed_ipa_sha256": MODULE.sha256(signed_ipa)}), encoding="utf-8")
            record_path.write_text(
                json.dumps({
                    "profile": "dev-client",
                    "ipa_sha256": "deadbeef",
                    "package": {**metadata, "js_sha256": None},
                }),
                encoding="utf-8",
            )
            experience_path.write_text("{}", encoding="utf-8")

            with self.assertRaisesRegex(ValueError, "Cannot promote a non-release build record"):
                MODULE.accept(signed_ipa, metadata, report_path, record_path, experience_path)


if __name__ == "__main__":
    unittest.main()
