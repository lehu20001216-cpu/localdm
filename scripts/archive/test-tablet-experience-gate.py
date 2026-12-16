"""Synthetic gate unit tests only; never promote an IPA or claim a device run."""
from copy import deepcopy
import json
from pathlib import Path
import runpy
import unittest


script = Path(__file__).with_name("validate-tablet-ipa.py")
gate = runpy.run_path(str(script), run_name="validate")
template = script.parents[1] / "apps/tablet-rn/device-acceptance.json"


class ExperienceGate(unittest.TestCase):
    def setUp(self):
        self.report = json.loads(template.read_text(encoding="utf-8"))
        self.sample = {
            "header": {"model": "iPad14,3", "os": "ios 18.1", "build": "42", "runtime": "release",
                       "session": "a" * 32},
            "performance": {"source": "ui-interval-60hz-estimate", "intervals": 3600,
                            "activeMs": 60000, "hitchRateMsPerSec": 10.0},
            "ranked": [],
        }

    def check(self):
        return gate["check_experience"](self.report, self.sample, "42")

    def ready(self):
        self.report.update(new_crashes=0, export_seconds=60)
        for check in self.report["checks"].values():
            check.update(result="pass", evidence="synthetic test")

    def test_pending_template_is_not_proof(self):
        self.assertEqual(set(self.report["checks"]), set(gate["CHECKS"]))
        with self.assertRaises(ValueError):
            self.check()

    def test_cross_build_jest_unknown_and_missing_frames_are_rejected(self):
        self.ready()
        base = deepcopy(self.sample)
        for field, key, value in (("header", "build", "9"), ("header", "runtime", "test"),
                                  ("header", "model", "unknown"), ("header", "os", "ios unknown"),
                                  ("header", "session", ""), ("performance", "intervals", 0),
                                  ("performance", "hitchRateMsPerSec", float("nan")),
                                  ("performance", "hitchRateMsPerSec", None), ("performance", "activeMs", 0)):
            self.sample = deepcopy(base)
            self.sample[field][key] = value
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                self.check()

    def test_fail_closed_on_unconfirmed_observations(self):
        self.ready()
        for key in gate["CHECKS"]:
            old = self.report["checks"].pop(key)
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.check()
            self.report["checks"][key] = old
        for key, value in (("new_crashes", 1), ("new_crashes", False), ("export_seconds", 61)):
            self.ready()
            self.report[key] = value
            with self.assertRaises(ValueError):
                self.check()

    def test_autofill_and_hitch_review_boundary(self):
        self.ready()
        self.assertEqual(self.check()["device"], "iPad14,3")
        self.sample["performance"]["hitchRateMsPerSec"] = 25
        self.assertEqual(self.check()["band"], "watch")
        self.sample["performance"]["hitchRateMsPerSec"] = 25.01
        with self.assertRaises(ValueError):
            self.check()
        self.report["hitch_review"] = "synthetic note"
        self.assertEqual(self.check()["band"], "alert")


if __name__ == "__main__":
    unittest.main()
