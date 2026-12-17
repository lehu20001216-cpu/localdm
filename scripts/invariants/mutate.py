#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Read-only behavior invariant probes matching docs/INVARIANTS.md 1-to-1.

Usage:
  python3 scripts/invariants/mutate.py --check
  python3 scripts/invariants/mutate.py --self-test
  python3 scripts/invariants/mutate.py --list
"""

from __future__ import annotations

import argparse
import json
import pathlib
import re
import sys
from typing import Any

HERE = pathlib.Path(__file__).resolve().parent
REPO_ROOT = HERE.parent.parent
MANIFEST_PATH = HERE / "manifest.json"
INVARIANTS_DOC = REPO_ROOT / "docs" / "INVARIANTS.md"

ROW_ID_RE = re.compile(r"^\|\s*([A-Z]\d+)\s*\|")


def parse_active_invariant_ids(doc_path: pathlib.Path) -> list[str]:
    """Parse active invariant IDs from docs/INVARIANTS.md before retired sections."""
    if not doc_path.exists():
        raise FileNotFoundError(f"Missing invariants doc: {doc_path}")
    ids: list[str] = []
    for raw_line in doc_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if line.startswith("## 定过但不进清单") or line.startswith("## 已作废"):
            break
        match = ROW_ID_RE.match(line)
        if match:
            ids.append(match.group(1))
    return ids


def load_manifest(manifest_path: pathlib.Path) -> dict[str, Any]:
    if not manifest_path.exists():
        raise FileNotFoundError(f"Missing invariants manifest: {manifest_path}")
    return json.loads(manifest_path.read_text(encoding="utf-8"))


def verify_doc_sync(manifest: dict[str, Any], doc_path: pathlib.Path) -> list[str]:
    errors: list[str] = []
    doc_ids = parse_active_invariant_ids(doc_path)
    manifest_ids = [item["id"] for item in manifest.get("invariants", [])]

    doc_set = set(doc_ids)
    manifest_set = set(manifest_ids)

    if len(manifest_ids) != len(manifest_set):
        errors.append("manifest.json contains duplicate invariant IDs")

    missing = [inv_id for inv_id in doc_ids if inv_id not in manifest_set]
    extra = [inv_id for inv_id in manifest_ids if inv_id not in doc_set]
    if missing:
        errors.append(f"docs/INVARIANTS.md IDs missing from manifest.json: {', '.join(missing)}")
    if extra:
        errors.append(f"manifest.json IDs not active in docs/INVARIANTS.md: {', '.join(extra)}")
    return errors


def resolve_probe_file(
    repo_root: pathlib.Path, probe: dict[str, Any]
) -> tuple[str | None, pathlib.Path | None, str]:
    """Resolve a probe's target file from either 'file' or an ordered 'files' candidate list."""
    if "files" in probe:
        candidates = probe["files"]
        if not isinstance(candidates, list) or not candidates:
            return None, None, "probe 'files' must be a non-empty list"
        for rel_path in candidates:
            target = repo_root / rel_path
            if target.exists():
                return rel_path, target, rel_path
        return None, None, f"none of candidate files exist: {', '.join(candidates)}"
    rel_path = probe.get("file")
    if not rel_path:
        return None, None, "probe missing 'file' or 'files'"
    target = repo_root / rel_path
    if not target.exists():
        return None, None, f"missing file {rel_path}"
    return rel_path, target, rel_path


def evaluate_probe(probe: dict[str, Any], text: str, file_label: str) -> list[str]:
    failures: list[str] = []
    for pat in probe.get("mustMatch", []):
        if not re.search(pat, text, re.MULTILINE):
            failures.append(f"missing pattern /{pat}/ in {file_label}")
    for pat in probe.get("mustNotMatch", []):
        if re.search(pat, text, re.MULTILINE):
            failures.append(f"forbidden pattern /{pat}/ matched in {file_label}")
    return failures


def run_check(repo_root: pathlib.Path, manifest: dict[str, Any], doc_path: pathlib.Path) -> int:
    sync_errors = verify_doc_sync(manifest, doc_path)
    if sync_errors:
        for err in sync_errors:
            print(f"[SYNC FAIL] {err}", file=sys.stderr)
        return 1

    invariants = manifest["invariants"]
    passed_count = 0
    failed_items: list[tuple[str, list[str]]] = []

    for inv in invariants:
        inv_id = inv["id"]
        probes = inv.get("probes", [])
        if not probes:
            failed_items.append((inv_id, ["no probes configured"]))
            continue

        inv_errors: list[str] = []
        for probe in probes:
            rel_path, target, detail = resolve_probe_file(repo_root, probe)
            if target is None or rel_path is None:
                inv_errors.append(detail)
                continue
            content = target.read_text(encoding="utf-8")
            inv_errors.extend(evaluate_probe(probe, content, rel_path))

        if inv_errors:
            failed_items.append((inv_id, inv_errors))
            print(f"[FAIL] {inv_id}: {inv['summary']}")
            for err in inv_errors:
                print(f"       - {err}")
        else:
            passed_count += 1
            print(f"[PASS] {inv_id}: {inv['summary']}")

    total = len(invariants)
    print(f"\nBehavior invariants: {passed_count}/{total} passed.")
    if failed_items:
        print(f"Failed ({len(failed_items)}): {', '.join(item[0] for item in failed_items)}", file=sys.stderr)
        return 1
    return 0


def run_self_test(repo_root: pathlib.Path, manifest: dict[str, Any], doc_path: pathlib.Path) -> int:
    """In-memory mutation check: removing matched text must cause every probe to fail."""
    sync_errors = verify_doc_sync(manifest, doc_path)
    if sync_errors:
        for err in sync_errors:
            print(f"[SYNC FAIL] {err}", file=sys.stderr)
        return 1

    invariants = manifest["invariants"]
    uncaught: list[str] = []
    for inv in invariants:
        inv_id = inv["id"]
        probes = inv.get("probes", [])
        if not probes:
            uncaught.append(f"{inv_id}: no probes configured")
            continue
        for probe in probes:
            rel_path, target, detail = resolve_probe_file(repo_root, probe)
            if target is None or rel_path is None:
                uncaught.append(f"{inv_id}: {detail}")
                continue
            content = target.read_text(encoding="utf-8")
            if evaluate_probe(probe, content, rel_path):
                uncaught.append(f"{inv_id}: baseline probe failed on {rel_path}")
                continue
            for pat in probe.get("mustMatch", []):
                mutated = re.sub(pat, "", content, flags=re.MULTILINE)
                if not evaluate_probe(probe, mutated, rel_path):
                    uncaught.append(f"{inv_id}: mutating /{pat}/ in {rel_path} was not caught")

    if uncaught:
        for item in uncaught:
            print(f"[SELF-TEST FAIL] {item}", file=sys.stderr)
        return 1

    print(f"Self-test passed: all {len(invariants)} invariants reject mutated baselines.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Read-only behavior invariant probes for LocalDm.")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--check", action="store_true", help="Run all read-only invariant probes.")
    group.add_argument("--self-test", action="store_true", help="Verify probes catch in-memory mutations.")
    group.add_argument("--list", action="store_true", help="List all registered invariants.")
    args = parser.parse_args()

    manifest = load_manifest(MANIFEST_PATH)
    if args.list:
        for inv in manifest["invariants"]:
            print(f"{inv['id']}\t[{inv['category']}]\t{inv['summary']}")
        return 0
    if args.self_test:
        return run_self_test(REPO_ROOT, manifest, INVARIANTS_DOC)
    return run_check(REPO_ROOT, manifest, INVARIANTS_DOC)


if __name__ == "__main__":
    raise SystemExit(main())
