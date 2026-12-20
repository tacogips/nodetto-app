"""Process-level contract tests for check.py exit codes.

The in-memory selftests exercise decide() and parse_args(); these tests drive
the real command line, so a regression in main() wiring is caught too.
Run: python3 -B tests/odin/parity/test_modes.py
"""
import os
import subprocess
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
CHECK = os.path.join(HERE, "check.py")
TRACKED = 3305
OVERRIDES = {"NODETTO_PARITY_PASS": "1", "NODETTO_PARITY_FORCE": "1",
             "PARITY_RELEASE": "pass", "RELEASE": "1", "CI": "1"}


def run(args, env=None):
    merged = dict(os.environ)
    merged.update(env or {})
    return subprocess.run([sys.executable, "-B", CHECK] + args, stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True, timeout=240, env=merged)


class ModeContract(unittest.TestCase):
    def test_unknown_and_conflicting_flags_fail_structurally(self):
        for args in (["--force"], ["--pass"], ["--release", "--checkpoint"], ["release"]):
            p = run(args)
            self.assertEqual(p.returncode, 1, (args, p.stdout[-300:]))
            self.assertNotIn("exit 0", p.stdout)

    def test_environment_cannot_force_success(self):
        for args in ([], ["--release"]):
            p = run(args, OVERRIDES)
            self.assertEqual(p.returncode, 3, (args, p.stdout[-300:]))
            self.assertIn("PENDING", p.stdout)

    def test_list_pending_lists_every_unextracted_path_once(self):
        p = run(["--list-pending"])
        self.assertEqual(p.returncode, 3, p.stdout[-300:])
        rows = [ln.split("\t") for ln in p.stdout.splitlines() if ln.startswith("pending\t")]
        paths = [r[1] for r in rows]
        self.assertEqual(len(paths), len(set(paths)))
        self.assertEqual(paths, sorted(paths))
        self.assertTrue(all(len(r) == 4 and r[2] and r[3] for r in rows))
        # two paths are mapped, so every other tracked path must be listed
        self.assertEqual(len(paths), TRACKED - 2)

    def test_checkpoint_is_zero_but_never_claims_readiness(self):
        p = run(["--checkpoint"])
        self.assertEqual(p.returncode, 0, p.stdout[-300:])
        self.assertIn("PENDING", p.stdout)
        self.assertIn(str(TRACKED), p.stdout.replace(",", ""))
        self.assertNotIn("no pending items remain", p.stdout)

    def test_run_does_not_rewrite_checked_in_catalogs(self):
        # Regression: a bootstrap rewrite mid-gate made the sources change during verification.
        docs = os.path.join(HERE, "..", "..", "..", "docs", "odin-parity")
        names = ("ledger.jsonl", "production.jsonl")
        before = [open(os.path.join(docs, n), "rb").read() for n in names]
        for args in ([], ["--checkpoint"]):
            p = run(args)
            self.assertNotIn("BOOTSTRAP", p.stdout, args)
        after = [open(os.path.join(docs, n), "rb").read() for n in names]
        self.assertEqual(before, after)


if __name__ == "__main__":
    unittest.main()
