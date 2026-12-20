#!/usr/bin/env python3
"""Exercise the aggregate shell gate with disposable command stubs."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]


class DiagramGateTests(unittest.TestCase):
    def run_gate(self, behavior):
        with tempfile.TemporaryDirectory(dir=os.environ.get('TMPDIR')) as tmp:
            base = Path(tmp)
            stub = base / 'mise'
            stub.write_text('''#!/bin/sh
case "$*" in
  *check_shared_geometry.py*) [ "$BEHAVIOR" != fail ] || exit 23 ;;
  *"odin test"*) [ "$BEHAVIOR" = empty ] || echo 'Finished 3 tests in 1.004ms. All tests were successful.' ;;
  *"unittest discover"*)
    [ "$BEHAVIOR" = empty_unittest ] || echo 'Ran 1 test'
    [ "$BEHAVIOR" = missing_ok ] || echo OK ;;
  *verify_native.py*) [ "$BEHAVIOR" != native_fail ] || exit 37 ;;
esac
exit 0
''')
            stub.chmod(0o755)
            env = dict(os.environ, PATH=f'{base}{os.pathsep}{os.environ["PATH"]}',
                       RAVEN_RUN_DIR=tmp, TMPDIR=tmp, BEHAVIOR=behavior)
            return subprocess.run(['bash', 'tests/odin/verify_diagram.sh', '--run'],
                                  cwd=ROOT, env=env, capture_output=True, text=True)

    def test_all_stages_pass(self):
        result = self.run_gate('pass')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn('verify_native.py', result.stdout)
        self.assertIn('Suite exit status: 0', result.stdout)

    def test_stage_failure_is_propagated(self):
        result = self.run_gate('fail')
        self.assertEqual(result.returncode, 23)
        self.assertNotIn('verify_logic.py', result.stdout)

    def test_native_failure_is_propagated(self):
        result = self.run_gate('native_fail')
        self.assertEqual(result.returncode, 37, result.stdout + result.stderr)
        self.assertIn('Suite exit status: 37', result.stdout)

    def test_empty_watchdog_suite_fails(self):
        result = self.run_gate('empty_unittest')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('incomplete unittest suite', result.stdout)
        self.assertNotIn('verify_native.py', result.stdout)

    def test_watchdog_without_ok_fails(self):
        result = self.run_gate('missing_ok')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('incomplete unittest suite', result.stdout)
        self.assertNotIn('verify_native.py', result.stdout)

    def test_empty_odin_suite_fails(self):
        result = self.run_gate('empty')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('missing positive Odin test summary', result.stdout)
        self.assertNotIn('verify_native.py', result.stdout)


if __name__ == '__main__':
    unittest.main()
