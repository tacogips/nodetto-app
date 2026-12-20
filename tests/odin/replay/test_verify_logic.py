"""Regression checks for the logic verification gate."""
import contextlib
import importlib.util
import io
from pathlib import Path
import tempfile
import unittest
from unittest import mock

VERIFIER = Path(__file__).resolve().parents[1] / 'verify_logic.py'
spec = importlib.util.spec_from_file_location('verify_logic', VERIFIER)
verify = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verify)


class GateSetupTests(unittest.TestCase):
    def test_success_and_late_history_failure(self):
        for history_status in (0, 19):
            with self.subTest(history_status=history_status), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                home = root / '.raven'
                home.mkdir()
                calls = []
                fixtures = [(Path('directed_edgeSelectionContractTest_0'), 1),
                            (Path('directed_arbitraryZoomDragTest_0'), 1),
                            (Path('directed_wideCameraHalfTest_0'), 1)]
                random = [(Path(f'random-{i}'), 1) for i in range(100)]
                corpus = mock.Mock(CHECKPOINTS=['edgeSelectionContractTest', 'arbitraryZoomDragTest', 'wideCameraHalfTest'])
                corpus.generate.return_value = (fixtures, random)
                controls = mock.Mock()
                controls.run_controls.side_effect = lambda binary, *_: calls.append(['control', str(binary)])

                def run(command, **kwargs):
                    calls.append(command)
                    if command[-1] == 'home':
                        return mock.Mock(returncode=0, stdout=str(home), stderr='')
                    status = history_status if command[-1] == 'tests/odin/history_regression/check.py' else 0
                    return mock.Mock(returncode=status, stdout='Finished 1 test\n', stderr='Ran 1 test\n\nOK\n')

                with mock.patch.object(verify, 'ROOT', root), \
                     mock.patch.object(verify.os, 'chdir'), \
                     mock.patch.object(verify.subprocess, 'run', side_effect=run), \
                     mock.patch.object(verify, 'load', side_effect=lambda name: {'corpus': corpus, 'controls': controls}[name]), \
                     contextlib.redirect_stderr(io.StringIO()):
                    self.assertEqual(verify.main(), 0 if history_status == 0 else 1)
                self.assertEqual(calls[-1][-1], 'tests/odin/history_regression/check.py')
                self.assertEqual(controls.run_controls.call_count, 2)
                for mode in ('none', 'speed'):
                    binary = str(next(home.glob('logic.*')) / ('replay-' + mode))
                    control_index = calls.index(['control', binary])
                    self.assertEqual(sum(call[0] == binary for call in calls[:control_index]), len(fixtures + random))
                    self.assertEqual(sum(call[0] == binary for call in calls[control_index + 1:]), len(fixtures + random))
                log = next(home.glob('logic.*/verification.log')).read_text()
                self.assertIn(f'Exit status: {history_status}', log)
                self.assertIn(f'Overall exit status: {0 if history_status == 0 else 1}', log)
                self.assertNotIn('logic verification incomplete', log)

    def test_cleanup_failure_records_failure_and_preserves_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            home = root / '.raven'
            home.mkdir()
            corpus = mock.Mock(CHECKPOINTS=['edgeSelectionContractTest', 'arbitraryZoomDragTest', 'wideCameraHalfTest'])
            corpus.generate.return_value = ([(Path('directed_edgeSelectionContractTest_0'), 1),
                                              (Path('directed_arbitraryZoomDragTest_0'), 1),
                                              (Path('directed_wideCameraHalfTest_0'), 1)],
                                             [(Path(str(i)), 1) for i in range(100)])
            controls = mock.Mock()
            def run(command, **kwargs):
                return mock.Mock(returncode=0, stdout=str(home) if command[-1] == 'home' else 'Finished 1 test\n', stderr='Ran 1 test\n\nOK\n')
            stderr = io.StringIO()
            with mock.patch.object(verify, 'ROOT', root), \
                 mock.patch.object(verify.os, 'chdir'), \
                 mock.patch.object(verify.subprocess, 'run', side_effect=run), \
                 mock.patch.object(verify, 'load', side_effect=lambda name: {'corpus': corpus, 'controls': controls}[name]), \
                 mock.patch('shutil.rmtree', side_effect=OSError('cleanup denied')), \
                 contextlib.redirect_stderr(stderr):
                self.assertEqual(verify.main(), 1)
            log = next(home.glob('logic.*/verification.log'))
            self.assertIn('Scratch cleanup failed:', log.read_text())
            self.assertIn('Overall exit status: 1', log.read_text())
            self.assertIn(f'.raven/{log.parent.name}/verification.log', stderr.getvalue())

    def test_lean_audit_runs_with_private_workspace(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            home = root / '.raven'
            home.mkdir()
            calls = []

            def run(command, **kwargs):
                calls.append((command, kwargs))
                if command[-1] == 'home':
                    return mock.Mock(returncode=0, stdout=str(home), stderr='')
                return mock.Mock(returncode=9 if 'prove' in command else 0, stdout='Finished 1 test\n', stderr='Ran 1 test\n\nOK\n')

            with mock.patch.object(verify, 'ROOT', root), \
                 mock.patch.object(verify.os, 'chdir'), \
                 mock.patch.object(verify.subprocess, 'run', side_effect=run), \
                 contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(verify.main(), 1)
            command, kwargs = next(call for call in calls if 'prove' in call[0])
            run_dir = kwargs['cwd']
            self.assertTrue((run_dir / 'lean-odin').is_symlink())
            self.assertEqual(kwargs['env']['RAVEN_LEAN_SRC'], str(root))
            self.assertEqual(kwargs['env']['TMPDIR'], str(run_dir / 'tmp'))
            self.assertTrue(kwargs['env']['RAVEN_LEAN_OLEAN'].startswith(str(run_dir)))
            self.assertIn('Exit status: 9', (run_dir / 'verification.log').read_text())

    def test_missing_raven_executable_fails_cleanly(self):
        with mock.patch.object(verify.os, 'chdir'), \
             mock.patch.object(verify.subprocess, 'run', side_effect=FileNotFoundError('raven')), \
             contextlib.redirect_stderr(io.StringIO()) as stderr:
            self.assertEqual(verify.main(), 1)
        self.assertIn('raven home failed:', stderr.getvalue())

    def test_empty_home_is_rejected(self):
        result = mock.Mock(returncode=0, stdout='  \n', stderr='')
        with mock.patch.object(verify.os, 'chdir'), \
             mock.patch.object(verify.subprocess, 'run', return_value=result), \
             contextlib.redirect_stderr(io.StringIO()) as stderr:
            self.assertEqual(verify.main(), 1)
        self.assertIn('empty path', stderr.getvalue())

    def test_failed_home_lookup_rejects_even_with_a_path(self):
        result = mock.Mock(returncode=7, stdout='/some/path\n', stderr='lookup failed')
        with mock.patch.object(verify.os, 'chdir'), \
             mock.patch.object(verify.subprocess, 'run', return_value=result), \
             contextlib.redirect_stderr(io.StringIO()) as stderr:
            self.assertEqual(verify.main(), 1)
        self.assertIn('raven home failed (7)', stderr.getvalue())

    def test_missing_corpus_never_reports_success(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            home = root / '.raven'
            home.mkdir()
            result = mock.Mock(returncode=0, stdout=str(home), stderr='')
            with mock.patch.object(verify, 'ROOT', root), \
                 mock.patch.object(verify.subprocess, 'run', return_value=result), \
                 mock.patch.object(verify.os, 'chdir'), \
                 contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(verify.main(), 1)
            logs = list(home.glob('logic.*/verification.log'))
            self.assertEqual(len(logs), 1)
            self.assertIn('Overall exit status: 1', logs[0].read_text())

    def test_failed_model_check_is_recorded_and_fails_closed(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            home = root / '.raven'
            home.mkdir()
            lookup = mock.Mock(returncode=0, stdout=str(home), stderr='')
            failed_check = mock.Mock(returncode=23)
            with mock.patch.object(verify, 'ROOT', root), \
                 mock.patch.object(verify.os, 'chdir'), \
                 mock.patch.object(verify.subprocess, 'run', side_effect=[lookup, failed_check]), \
                 contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(verify.main(), 1)
            log = next(home.glob('logic.*/verification.log')).read_text()
            self.assertIn('Exit status: 23', log)
            self.assertIn('Overall exit status: 1', log)

    def test_model_output_is_preserved_in_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            home = root / '.raven'
            home.mkdir()

            def run(command, **kwargs):
                if command[-1] == 'home':
                    return mock.Mock(returncode=0, stdout=str(home), stderr='')
                kwargs['stdout'].write('model diagnostic\n')
                return mock.Mock(returncode=17)

            with mock.patch.object(verify, 'ROOT', root), \
                 mock.patch.object(verify.os, 'chdir'), \
                 mock.patch.object(verify.subprocess, 'run', side_effect=run), \
                 contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(verify.main(), 1)
            log = next(home.glob('logic.*/verification.log')).read_text()
            self.assertIn('model diagnostic\n', log)
            self.assertIn('Exit status: 17', log)
            self.assertIn('Command: .raven/raven quint check', log)

    def test_model_spawn_failure_is_recorded_and_fails_closed(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            home = root / '.raven'
            home.mkdir()
            lookup = mock.Mock(returncode=0, stdout=str(home), stderr='')
            with mock.patch.object(verify, 'ROOT', root), \
                 mock.patch.object(verify.os, 'chdir'), \
                 mock.patch.object(verify.subprocess, 'run', side_effect=[lookup, OSError('spawn denied')]), \
                 contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(verify.main(), 1)
            log = next(home.glob('logic.*/verification.log')).read_text()
            self.assertIn('Spawn failed: spawn denied', log)
            self.assertIn('Overall exit status: 1', log)

    def test_evidence_append_failure_blocks_gate(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            home = root / '.raven'
            home.mkdir()
            lookup = mock.Mock(returncode=0, stdout=str(home), stderr='')
            stderr = io.StringIO()
            original_open = Path.open
            def fail_append(path, *args, **kwargs):
                if args and args[0] == 'a':
                    raise PermissionError('append denied')
                return original_open(path, *args, **kwargs)
            with mock.patch.object(verify, 'ROOT', root), \
                 mock.patch.object(verify.os, 'chdir'), \
                 mock.patch.object(verify.subprocess, 'run', return_value=lookup), \
                 mock.patch.object(Path, 'open', fail_append), \
                 contextlib.redirect_stderr(stderr):
                self.assertEqual(verify.main(), 1)
            self.assertIn('logic verification evidence failed:', stderr.getvalue())
            self.assertIn('exit status: 1; evidence: .raven/logic.', stderr.getvalue())
            self.assertIn('/verification.log', stderr.getvalue())
            self.assertNotIn('Logic verification incomplete; evidence:', stderr.getvalue())

    def test_foreign_raven_home_is_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / '.raven').mkdir()
            foreign = root / 'foreign'
            foreign.mkdir()
            result = mock.Mock(returncode=0, stdout=str(foreign), stderr='')
            with mock.patch.object(verify, 'ROOT', root), \
                 mock.patch.object(verify.subprocess, 'run', return_value=result), \
                 mock.patch.object(verify.os, 'chdir'), \
                 contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(verify.main(), 1)
            self.assertEqual(list((root / '.raven').iterdir()), [])

    def test_home_pointing_to_file_cannot_start_model_check(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / '.raven').mkdir()
            candidate = root / 'not-a-directory'
            candidate.write_text('not a Raven home', encoding='utf-8')
            lookup = mock.Mock(returncode=0, stdout=str(candidate), stderr='')
            with mock.patch.object(verify, 'ROOT', root), \
                 mock.patch.object(verify.os, 'chdir'), \
                 mock.patch.object(verify.subprocess, 'run', return_value=lookup) as run, \
                 contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(verify.main(), 1)
            self.assertEqual(run.call_count, 1)
            self.assertEqual(list((root / '.raven').iterdir()), [])

    def test_external_symlink_home_reports_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / 'checkout'
            root.mkdir()
            home = Path(tmp) / 'external'
            home.mkdir()
            (root / '.raven').symlink_to(home, target_is_directory=True)
            result = mock.Mock(returncode=0, stdout=str(home), stderr='')
            stderr = io.StringIO()
            with mock.patch.object(verify, 'ROOT', root), \
                 mock.patch.object(verify.subprocess, 'run', return_value=result), \
                 mock.patch.object(verify.os, 'chdir'), \
                 mock.patch.object(verify, 'load', side_effect=RuntimeError('missing corpus')), \
                 contextlib.redirect_stderr(stderr):
                self.assertEqual(verify.main(), 1)
            log = next(home.glob('logic.*/verification.log'))
            self.assertIn(f'.raven/{log.parent.name}/verification.log', stderr.getvalue())
            self.assertIn('Overall exit status: 1', log.read_text())

    def test_evidence_directory_creation_failure_blocks_gate(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            home = root / '.raven'
            home.mkdir()
            result = mock.Mock(returncode=0, stdout=str(home), stderr='')
            stderr = io.StringIO()
            with mock.patch.object(verify, 'ROOT', root), \
                 mock.patch.object(verify.os, 'chdir'), \
                 mock.patch.object(verify.subprocess, 'run', return_value=result), \
                 mock.patch.object(verify.tempfile, 'mkdtemp', side_effect=PermissionError('denied')), \
                 contextlib.redirect_stderr(stderr):
                self.assertEqual(verify.main(), 1)
            self.assertIn('logic verification setup failed:', stderr.getvalue())
            self.assertNotIn('Logic verification incomplete; evidence:', stderr.getvalue())

    def test_evidence_file_write_failure_blocks_gate(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            home = root / '.raven'
            home.mkdir()
            result = mock.Mock(returncode=0, stdout=str(home), stderr='')
            stderr = io.StringIO()
            with mock.patch.object(verify, 'ROOT', root), \
                 mock.patch.object(verify.os, 'chdir'), \
                 mock.patch.object(verify.subprocess, 'run', return_value=result), \
                 mock.patch.object(Path, 'write_text', side_effect=PermissionError('denied')), \
                 contextlib.redirect_stderr(stderr):
                self.assertEqual(verify.main(), 1)
            self.assertIn('logic verification setup failed:', stderr.getvalue())
            self.assertNotIn('Logic verification incomplete; evidence:', stderr.getvalue())


if __name__ == '__main__':
    unittest.main()
