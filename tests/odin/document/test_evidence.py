#!/usr/bin/env python3
"""Focused regression checks for document gate evidence placement."""
import contextlib
import io
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock
import uuid

import verify


class EvidenceTests(unittest.TestCase):
    def setUp(self):
        base = Path(os.environ['RAVEN_RUN_DIR']).resolve(strict=True)
        temporary = tempfile.TemporaryDirectory(dir=base)
        self.addCleanup(temporary.cleanup)
        private = Path(temporary.name)
        checkout = private / 'checkout'
        checkout.mkdir()
        self.home = private / 'raven-home'
        self.home.mkdir()
        (checkout / '.raven').symlink_to(self.home, target_is_directory=True)
        root_patch = mock.patch.object(verify, 'ROOT', checkout)
        root_patch.start()
        self.addCleanup(root_patch.stop)
        self.evidence = self.home.resolve() / ('document-gate-' + uuid.uuid4().hex)
        self.evidence.mkdir()
        self.log = self.evidence / 'verification.log'
        self.log.write_text('gate in progress\n')

    def test_validation_rejects_stale_and_arbitrary_paths(self):
        with self.log.open('a') as out, mock.patch.object(sys, 'stdout', out):
            self.assertEqual(verify.validate_evidence(str(self.evidence)), self.evidence)
            with self.assertRaises(ValueError):
                verify.validate_evidence(str(self.home.resolve()))
            (self.evidence / 'document-mutant.log').write_text('stale')
            with self.assertRaises(ValueError):
                verify.validate_evidence(str(self.evidence))

    def test_gate_inherits_override_and_passes_fresh_evidence(self):
        calls = []
        def run(command, **kwargs):
            calls.append((command, kwargs))
            if command[-1] == 'home':
                return subprocess.CompletedProcess(command, 0, str(self.home.resolve()))
            return subprocess.CompletedProcess(command, 0)
        paths = []
        for override in (None, 'user-value'):
            with self.subTest(override=override), mock.patch.dict(os.environ):
                os.environ.pop('RAVEN_KEEP_TEST_SCRATCH', None)
                if override is not None:
                    os.environ['RAVEN_KEEP_TEST_SCRATCH'] = override
                calls.clear()
                with mock.patch.object(sys, 'argv', ['verify.py']), \
                     mock.patch.object(verify.subprocess, 'run', side_effect=run), \
                     contextlib.redirect_stdout(io.StringIO()):
                    self.assertEqual(verify.main(), 0)
                command, kwargs = calls[1]
                self.assertNotIn('env', kwargs)
                self.assertEqual(os.environ.get('RAVEN_KEEP_TEST_SCRATCH'), override)
                self.assertEqual(command[-2], '--run')
                evidence = Path(command[-1])
                self.assertEqual(evidence.parent, self.home.resolve())
                self.assertIn('Overall exit status: 0', (evidence / 'verification.log').read_text())
                paths.append(evidence)
        self.assertNotEqual(*paths)


if __name__ == '__main__':
    unittest.main()
