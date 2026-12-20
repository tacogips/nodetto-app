#!/usr/bin/env python3
"""Regression tests for the foreground watchdog's process ownership."""
import importlib.util
import contextlib
import io
import os
import pathlib
import signal
import sys
import tempfile
import unittest
from unittest import mock

VERIFIER = pathlib.Path(__file__).resolve().parents[1] / 'verify_native.py'
spec = importlib.util.spec_from_file_location('verify_native', VERIFIER)
verifier = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verifier)


class WatchdogTest(unittest.TestCase):
    def test_deadline_diagnostic_rejects_otherwise_matching_evidence(self):
        with tempfile.TemporaryDirectory() as directory:
            log = pathlib.Path(directory) / 'deadline.log'
            log.write_text('accepted marker\n')
            self.assertTrue(verifier.evidence(log, [r'^accepted marker$']))
            log.write_text('accepted marker\nphase: deadline exceeded 9 zoom\n')
            self.assertFalse(verifier.evidence(log, [r'^accepted marker$']))

    def test_phase_deadline_includes_synchronous_dispatch(self):
        source = (VERIFIER.parents[2] / "odin/cmd/nodetto/smoke/run.odin").read_text()
        block = source.split("if finish(&d.observation, d.window)", 1)[1].split("report_focus ::", 1)[0]
        self.assertLess(block.index("d.phase_started = time.now()"), block.index("drag_step(d)"))
        self.assertIn("time.since(d.phase_started) >= 5 * time.Second", block)

    def test_zoom_capture_is_armed_before_wheel_delivery(self):
        source = (VERIFIER.parents[2] / 'odin/cmd/nodetto/smoke/undo.odin').read_text()
        phase = source.split(' case 12:', 1)[1].split('\n }', 1)[0]
        self.assertLess(phase.index('zoom_samples(d)'), phase.index('wheel(d)'))

    def test_checkpoint_requires_balanced_gpu_at_or_above_frame_sequence(self):
        with tempfile.TemporaryDirectory() as directory:
            log = pathlib.Path(directory) / 'frame.log'
            pattern = [verifier.checkpoint_pattern('zoom')]
            gpu = 'smoke GPU: zoom submitted: 4 finished: 4 completed: 4 failed: 0\n'
            checkpoint = 'smoke checkpoint: zoom generation: 2 sequence: {} BGRA samples: 5\n'
            log.write_text(gpu + checkpoint.format(5))
            self.assertFalse(verifier.evidence(log, pattern))
            log.write_text(gpu.replace("finished: 4", "finished: 3") + checkpoint.format(4))
            self.assertFalse(verifier.evidence(log, pattern))
            log.write_text(gpu + checkpoint.format(4))
            self.assertTrue(verifier.evidence(log, pattern))

    def test_journey_requires_native_delivery_and_close_evidence(self):
        # Checkpoint counters alone cannot establish native delivery or teardown.
        with tempfile.TemporaryDirectory() as directory:
            log = pathlib.Path(directory) / 'journey.log'
            log.write_text(''.join(
                f'smoke GPU: {name} submitted: 1 finished: 1 completed: 1 failed: 0\n'
                f'smoke checkpoint: {name} generation: 1 sequence: 1 BGRA samples: 1\n'
                for name in verifier.JOURNEY_CHECKPOINTS) +
                'smoke: zoom, branch edit and exhausted redo passed\n' +
                'draw rejection: 1 paint reason: None window reason: Failure failure: Draw_Rejected diagnostic: rejected\n' +
                'draw rejection: 2 paint reason: Bad_Input window reason: Failure failure: Draw_Rejected diagnostic: rejected\n')
            patterns = verifier.JOURNEY_PATTERNS
            self.assertFalse(verifier.evidence(log, patterns))

    def test_input_observations_and_snapshot_revision_are_required(self):
        import re
        patterns = verifier.JOURNEY_PATTERNS
        for label, value in (('a-focus-loss', 'false'), ('a-refocus', 'true'),
                             ('focus-loss', 'false'), ('refocus', 'true')):
            pattern = next(p for p in patterns if p.startswith('^focus-observation: ' + label + ' '))
            line = f'focus-observation: {label} callback delta: 1 key: true view responder: {value} hook focused: {value} editor focused: {value}'
            self.assertIsNotNone(re.search(pattern, line))
            self.assertIsNone(re.search(pattern, line.replace('callback delta: 1', 'callback delta: 0')))
        snapshot = next(p for p in patterns if p.startswith('^smoke snapshot: nodetto-initial-'))
        line = 'smoke snapshot: nodetto-initial-1.bgra width: 640 height: 400 stride: 2560 generation: 1 revision: 0 sequence: 1 scale: 1 logical: 640 400 drawable: 640 400'
        self.assertIsNotNone(re.search(snapshot, line))
        self.assertIsNone(re.search(snapshot, line.replace(' revision: 0', '')))
        for shift, option, consumed in (('false', 'false', 'true'), ('true', 'false', 'true'), ('false', 'true', 'false')):
            line = f'smoke key: code: 6 kind: Down command: true shift: {shift} option: {option} consumed: {consumed}'
            self.assertTrue(any(re.search(p, line) for p in patterns))
        wheel = next(p for p in patterns if p.startswith('^smoke wheel:'))
        line = 'smoke wheel: dx: 0 dy: 120 precise: true command: true anchor: 120 137 ticks: 120 offset: [1, 2] anchor preserved: true'
        self.assertIsNotNone(re.search(wheel, line))
        self.assertIsNone(re.search(wheel, line.replace('anchor preserved: true', 'anchor preserved: false')))

    def test_smoke_uses_nonactivating_panel_and_shipping_window_activates(self):
        root = pathlib.Path(__file__).resolve().parents[3]
        smoke = (root / 'odin/cmd/nodetto/smoke/run.odin').read_text()
        host = (root / 'odin/cmd/nodetto/host/host.odin').read_text()
        self.assertRegex(smoke, r'host\.run_app\(&a, \{[^}]*utility_panel\s*=\s*true[^}]*activate\s*=\s*false')
        self.assertRegex(host, r'run_app\(&a, \{title\s*=\s*"Nodetto"[^}]*activate\s*=\s*true')

    def test_focus_and_workspace_evidence_accept_zero_baseline_and_active_panel(self):
        import re
        patterns = verifier.JOURNEY_PATTERNS
        focus = next(p for p in patterns if p.startswith('^initial focus:'))
        baseline = next(p for p in patterns if p.startswith('^workspace: baseline'))
        returned = next(p for p in patterns if p.startswith('^workspace: return'))
        self.assertIsNotNone(re.search(focus, 'initial focus: key: true first responder: view view responder: true app active: true responder accepted: true editor focused: true focus callbacks: 1 hook focused: true'))
        self.assertIsNone(re.search(focus, 'initial focus: key: true first responder: view view responder: true app active: true responder accepted: true editor focused: true focus callbacks: 0 hook focused: true'))
        for pattern, label in ((baseline, 'baseline'), (returned, 'return')):
            self.assertIsNotNone(re.search(pattern, f'workspace: {label} front PID: 0 baseline: 0'))
            self.assertIsNotNone(re.search(pattern, f'workspace: {label} front PID: 42 baseline: 42'))
            self.assertIsNone(re.search(pattern, f'workspace: {label} front PID: 0 baseline: 42'))
            self.assertIsNone(re.search(pattern, f'workspace: {label} front PID: 42 baseline: 0'))

    def test_journey_contract_retains_required_checkpoints(self):
        required = {'initial', 'selected', 'preview', 'a-noop-release',
                    'a-cancel-down', 'a-cancel-preview', 'a-focus-loss',
                    'a-stale-up', 'a-refocused-up', 'a-repeat-down',
                    'a-repeat-preview', 'release', 'undo',
                    'unchanged-down', 'unchanged-release', 'cancel-down',
                    'cancel-preview', 'focus-loss', 'stale-up', 'redo',
                    'undo-again', 'zoom', 'branch-down', 'branch-preview',
                    'branch-release', 'branch-exhausted-redo'}
        self.assertTrue(required <= set(verifier.JOURNEY_CHECKPOINTS))

    def test_focus_transitions_require_workspace_identity_evidence(self):
        import re
        for label in ('a-focus-loss', 'a-refocus', 'focus-loss', 'refocus'):
            pattern = next(p for p in verifier.JOURNEY_PATTERNS
                           if p.startswith('^workspace: ' + label + ' '))
            for pid in (0, 42):
                self.assertIsNotNone(re.search(pattern, f'workspace: {label} front PID: {pid} baseline: {pid}'))
            self.assertIsNone(re.search(pattern, f'workspace: {label} front PID: 0 baseline: 42'))

    def test_workspace_records_share_initial_identity(self):
        patterns = [p for p in verifier.JOURNEY_PATTERNS if p.startswith('^workspace:')]
        labels = ('baseline', 'a-focus-loss', 'a-refocus', 'focus-loss', 'refocus', 'return')
        with tempfile.TemporaryDirectory() as directory:
            log = pathlib.Path(directory) / 'workspace.log'
            for pid in (0, 42):
                lines = [f'workspace: {label} front PID: {pid} baseline: {pid}\n' for label in labels]
                log.write_text(''.join(lines))
                self.assertTrue(verifier.evidence(log, patterns))
                lines[2] = 'workspace: a-refocus front PID: 0 baseline: 0\n' if pid else 'workspace: a-refocus front PID: 42 baseline: 42\n'
                log.write_text(''.join(lines))
                self.assertFalse(verifier.evidence(log, patterns))

    def test_workspace_activation_must_match_initial_identity(self):
        patterns = [p for p in verifier.JOURNEY_PATTERNS if p.startswith('^workspace:')]
        labels = ('baseline', 'a-focus-loss', 'a-refocus', 'focus-loss', 'refocus', 'return')
        with tempfile.TemporaryDirectory() as directory:
            log = pathlib.Path(directory) / 'workspace.log'
            for pid in (0, 42):
                records = ''.join(f'workspace: {label} front PID: {pid} baseline: {pid}\n' for label in labels)
                log.write_text(records + f'workspace activation PID: {pid}\n')
                self.assertTrue(verifier.evidence(log, patterns))
                log.write_text(records + f'workspace activation PID: {43 if pid else 42}\n')
                self.assertFalse(verifier.evidence(log, patterns))

    def test_main_runs_controls_as_separate_processes_with_distinct_statuses(self):
        with tempfile.TemporaryDirectory() as directory:
            run = pathlib.Path(directory)
            calls = []
            def capture(command, log, phase, **kwargs):
                calls.append((phase, kwargs.get('expected_status', 0),
                              kwargs.get('env', {}).get('NODETTO_SMOKE_CONTROL') or None))
                return True
            with mock.patch.object(verifier, 'verify_home'), \
                 mock.patch.dict(os.environ, {'NODETTO_SMOKE_CONTROL': ''}), \
                 mock.patch.object(verifier, 'create_run_directory', return_value=run), \
                 mock.patch.object(verifier, 'run_probe', side_effect=capture), \
                 mock.patch.object(verifier, 'evidence', return_value=True), \
                 mock.patch.object(verifier, 'control_evidence', return_value=True), \
                 mock.patch.object(verifier, 'journey_evidence', return_value=True), \
                 mock.patch.object(verifier, 'edge_evidence', return_value=True), \
                 contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(verifier.main(), 0)
            self.assertEqual(calls, [('build', 0, None), ('native journey', 0, None),
                                     ('suppress-edge-highlight', 14, 'suppress-edge-highlight'),
                                     ('blank-scene', 10, 'blank-scene'),
                                     ('disconnected-down', 11, 'disconnected-down'),
                                 ('strip-8193', 12, 'strip-8193'),
                                 ('metric-mismatch', 13, 'metric-mismatch')])

    def test_success_reports_unique_relative_run_directory(self):
        import contextlib
        import io
        run = verifier.ARTIFACTS / 'run-example'
        output = io.StringIO()
        with mock.patch.object(verifier, 'verify_home'), \
             mock.patch.object(pathlib.Path, 'mkdir'), \
             mock.patch.object(verifier, 'create_run_directory', return_value=run), \
             mock.patch.object(pathlib.Path, 'unlink'), \
             mock.patch.object(verifier, 'run_probe', return_value=True), \
             mock.patch.object(verifier, 'evidence', return_value=True), \
                 mock.patch.object(verifier, 'control_evidence', return_value=True), \
                 mock.patch.object(verifier, 'journey_evidence', return_value=True), \
                 mock.patch.object(verifier, 'edge_evidence', return_value=True), \
             contextlib.redirect_stdout(output):
            self.assertEqual(verifier.main(), 0)
        self.assertIn('.raven/native-smoke/run-example', output.getvalue())
        self.assertNotIn(str(verifier.ROOT), output.getvalue())

    def test_journey_rejects_missing_unchanged_drag_frame(self):
        with tempfile.TemporaryDirectory() as directory:
            log = pathlib.Path(directory) / 'journey.log'
            frames = lambda names: ''.join(
                f'smoke GPU: {name} submitted: 1 finished: 1 completed: 1 failed: 0\n'
                f'smoke checkpoint: {name} generation: 1 sequence: 1 BGRA samples: 1\n'
                for name in names)
            patterns = [verifier.checkpoint_pattern(name) for name in verifier.JOURNEY_CHECKPOINTS]
            log.write_text(frames(n for n in verifier.JOURNEY_CHECKPOINTS if n != 'unchanged-release'))
            self.assertFalse(verifier.evidence(log, patterns))
            log.write_text(frames(verifier.JOURNEY_CHECKPOINTS))
            self.assertTrue(verifier.evidence(log, patterns))

    def test_journey_rejects_missing_unchanged_down_frame(self):
        with tempfile.TemporaryDirectory() as directory:
            log = pathlib.Path(directory) / 'journey.log'
            patterns = [verifier.checkpoint_pattern(name) for name in verifier.JOURNEY_CHECKPOINTS]
            log.write_text(''.join(
                f'smoke checkpoint: {name} generation: 1 sequence: 1 BGRA samples: 1\n'
                for name in verifier.JOURNEY_CHECKPOINTS if name != 'unchanged-down'))
            self.assertFalse(verifier.evidence(log, patterns))

    def test_both_draw_rejections_are_required(self):
        with tempfile.TemporaryDirectory() as directory:
            log = pathlib.Path(directory) / 'journey.log'
            first = 'draw rejection: 1 paint reason: None window reason: Failure failure: Draw_Rejected diagnostic: rejected\n'
            second = 'draw rejection: 2 paint reason: Bad_Input window reason: Failure failure: Draw_Rejected diagnostic: rejected\n'
            log.write_text(first)
            self.assertFalse(verifier.evidence(log, verifier.REJECTION_PATTERNS))
            log.write_text(first + second.replace('Bad_Input', 'None'))
            self.assertFalse(verifier.evidence(log, verifier.REJECTION_PATTERNS))
            log.write_text(first + second.replace('Draw_Rejected', 'Other'))
            self.assertFalse(verifier.evidence(log, verifier.REJECTION_PATTERNS))
            log.write_text(first + second)
            self.assertTrue(verifier.evidence(log, verifier.REJECTION_PATTERNS))

    def test_rejection_controls_require_uncommitted_unchanged_submissions(self):
        captured = {}
        with tempfile.TemporaryDirectory() as directory:
            run = pathlib.Path(directory)
            def evidence(log, patterns):
                captured[log.parent.name] = patterns
                return True
            with mock.patch.object(verifier, 'verify_home'), \
                 mock.patch.object(verifier, 'create_run_directory', return_value=run), \
                 mock.patch.object(verifier, 'run_probe', return_value=True), \
                 mock.patch.object(verifier, 'evidence', side_effect=evidence), \
                 mock.patch.object(verifier, 'control_evidence', return_value=True), \
                 mock.patch.object(verifier, 'journey_evidence', return_value=True), \
                 mock.patch.object(verifier, 'edge_evidence', return_value=True), \
                 contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(verifier.main(), 0)
            for control, number, reason in (('strip-8193', 1, 'None'),
                                            ('metric-mismatch', 2, 'Bad_Input')):
                log = run / control / 'case.log'
                prefix = 'Nodetto draw: invalid or over-capacity connector strips\n' if number == 1 else ''
                line = (prefix + f'draw rejection: {number} paint reason: {reason} window reason: Failure '
                        'failure: Draw_Rejected diagnostic: draw hook rejected the frame '
                        'dispositions: 1 uncommitted: 1 baseline submissions: 3 terminal submissions: ')
                log.write_text(line + '3 settled: true finished: 3 completed: 3 failed: 0\n')
                self.assertTrue(verifier.evidence(log, captured[control]))
                log.write_text(line + '4 settled: true finished: 4 completed: 4 failed: 0\n')
                self.assertFalse(verifier.evidence(log, captured[control]))
                log.write_text((line + '3 settled: true finished: 3 completed: 3 failed: 0\n').replace('uncommitted: 1', 'uncommitted: 0'))
                self.assertFalse(verifier.evidence(log, captured[control]))

    def test_exit_racing_timeout_kill_is_reaped(self):
        child = mock.Mock()
        child.wait.side_effect = [verifier.subprocess.TimeoutExpired('probe', 0), 0]
        child.poll.return_value = None
        child.kill.side_effect = ProcessLookupError()
        with tempfile.TemporaryDirectory() as directory:
            log = pathlib.Path(directory) / 'probe.log'
            with mock.patch.object(verifier.subprocess, 'Popen', return_value=child):
                self.assertFalse(verifier.run_probe(['probe'], log, 'race', timeout=0))
            self.assertEqual(child.wait.call_count, 2)
            self.assertIn('timeout: True terminal status: 0', log.read_text())
            self.assertIn('verifier status: 1', log.read_text())

    def test_completion_observed_at_deadline_is_not_killed(self):
        child = mock.Mock()
        child.wait.side_effect = verifier.subprocess.TimeoutExpired('probe', 0)
        child.poll.return_value = 0
        with tempfile.TemporaryDirectory() as directory:
            log = pathlib.Path(directory) / 'probe.log'
            with mock.patch.object(verifier.subprocess, 'Popen', return_value=child):
                self.assertFalse(verifier.run_probe(['probe'], log, 'deadline', timeout=0))
            child.kill.assert_not_called()
            self.assertIn('timeout: True terminal status: 0', log.read_text())
            self.assertIn('watchdog cleanup: phase: deadline', log.read_text())

    def test_normal_wait_return_at_deadline_fails(self):
        child = mock.Mock()
        child.wait.return_value = 0
        with tempfile.TemporaryDirectory() as directory:
            log = pathlib.Path(directory) / 'probe.log'
            with mock.patch.object(verifier.subprocess, 'Popen', return_value=child):
                self.assertFalse(verifier.run_probe(['probe'], log, 'deadline', timeout=0))
            self.assertIn('timeout: True terminal status: 0', log.read_text())

    def test_terminal_status_and_complete_log(self):
        with tempfile.TemporaryDirectory() as directory:
            log = pathlib.Path(directory) / 'probe.log'
            result = verifier.run_probe([sys.executable, '-c',
                                         'print("probe finished"); raise SystemExit(7)'], log, 'test')
            self.assertFalse(result)
            output = log.read_text()
            self.assertIn('probe finished', output)
            self.assertIn('terminal status: 7', output)
            self.assertIn('timeout: False', output)

    def test_timeout_reaps_child(self):
        with tempfile.TemporaryDirectory() as directory:
            log = pathlib.Path(directory) / 'probe.log'
            result = verifier.run_probe([sys.executable, '-c',
                                         'import threading; threading.Event().wait()'],
                                        log, 'test', timeout=0.2)
            self.assertFalse(result)
            output = log.read_text()
            self.assertIn('timeout: True', output)
            self.assertNotIn('terminal status: None', output)

    def test_timeout_after_flushed_close_request(self):
        with tempfile.TemporaryDirectory() as directory:
            log = pathlib.Path(directory) / 'probe.log'
            result = verifier.run_probe(
                [sys.executable, '-u', '-c',
                 'import threading; print("phase: close requested", flush=True); '
                 'threading.Event().wait()'], log, 'test', timeout=0.5)
            self.assertFalse(result)
            output = log.read_text()
            self.assertIn('last milestone: phase: close requested', output)
            self.assertIn('timeout: True', output)
            self.assertNotIn('terminal status: None', output)
            self.assertIn('verifier status: 1', output)

    def test_control_requires_its_specific_exit_status(self):
        with tempfile.TemporaryDirectory() as directory:
            log = pathlib.Path(directory) / 'probe.log'
            command = [sys.executable, '-c', 'raise SystemExit(7)']
            self.assertTrue(verifier.run_probe(command, log, 'control', expected_status=7))
            self.assertFalse(verifier.run_probe(command, log, 'control', expected_status=8))
            self.assertIn('terminal status: 7', log.read_text())

    def test_timeout_cannot_pass_expected_signal(self):
        with tempfile.TemporaryDirectory() as directory:
            log = pathlib.Path(directory) / 'probe.log'
            command = [sys.executable, '-c', 'import threading; threading.Event().wait()']
            self.assertFalse(verifier.run_probe(command, log, 'control', timeout=0.2,
                                                expected_status=-9))
            self.assertIn('timeout: True', log.read_text())

    def test_probe_receives_explicit_history_limit(self):
        with tempfile.TemporaryDirectory() as directory:
            log = pathlib.Path(directory) / 'probe.log'
            env = os.environ.copy()
            env['NODETTO_HISTORY_LIMIT'] = '3'
            command = [sys.executable, '-c',
                       'import os; assert os.environ["NODETTO_HISTORY_LIMIT"] == "3"']
            self.assertTrue(verifier.run_probe(command, log, 'test', env=env))
            self.assertIn('terminal status: 0', log.read_text())

    def test_evidence_rejects_missing_control_marker(self):
        with tempfile.TemporaryDirectory() as directory:
            log = pathlib.Path(directory) / 'control.log'
            log.write_text('terminal status: 10\n')
            self.assertFalse(verifier.evidence(log, [r'^control: blank-scene pixel mismatch$']))
            self.assertIn('evidence failure:', log.read_text())
            self.assertIn('verifier status: 1', log.read_text())
            log.write_text('control: blank-scene pixel mismatch\n')
            self.assertTrue(verifier.evidence(log, [r'^control: blank-scene pixel mismatch$']))
            self.assertIn('verifier status: 0', log.read_text())

    def test_run_directories_are_unique_and_preserve_evidence(self):
        with tempfile.TemporaryDirectory() as directory:
            with mock.patch.object(verifier, 'ARTIFACTS', pathlib.Path(directory)):
                first = verifier.create_run_directory()
                (first / 'verify.log').write_text('first run')
                second = verifier.create_run_directory()
            self.assertNotEqual(first, second)
            self.assertEqual((first / 'verify.log').read_text(), 'first run')

    def test_spawn_cancellation(self):
        child = mock.Mock()
        child.poll.return_value = None
        child.wait.return_value = -9
        def spawn(*args, **kwargs):
            os.kill(os.getpid(), signal.SIGTERM)
            return child
        with tempfile.TemporaryDirectory() as directory:
            log = pathlib.Path(directory) / 'probe.log'
            with mock.patch.object(verifier.subprocess, 'Popen', side_effect=spawn):
                self.assertFalse(verifier.run_probe(['probe'], log, 'spawn'))
            child.kill.assert_called_once()
            child.wait.assert_called_once()
            self.assertIn('watchdog failure: cancelled by signal', log.read_text())
            self.assertIn('verifier status: 1', log.read_text())

    def test_spawn_failure_is_failure(self):
        with tempfile.TemporaryDirectory() as directory:
            log = pathlib.Path(directory) / 'probe.log'
            self.assertFalse(verifier.run_probe([str(pathlib.Path(directory) / 'missing')], log, 'test'))
            self.assertIn('spawn error:', log.read_text())

    def test_pointer_and_pixel_tolerances(self):
        line = 'smoke decoded pointer: Down 90.00000000000001 110 bit_set[Modifier; u8]{}\n'
        self.assertTrue(verifier.pointers_match(line, [('Down', 90, 110)]))
        self.assertFalse(verifier.pointers_match(line, [('Down', 91, 110)]))
        self.assertTrue(verifier.pixels_match('[20, 20, 20, 255]', '[21, 20, 20, 255]', 3))
        self.assertFalse(verifier.pixels_match('[20, 20, 20, 255]', '[24, 20, 20, 255]', 3))

    def test_journey_rejects_incomplete_frame_and_pointer_evidence(self):
        counts = [3, 3, 5, 6, 5, 5, 6, 6, 6, 5, 4, 4, 5, 5, 5, 5, 3, 2, 6, 6, 5, 5, 6, 5, 5, 5, 5]
        frames = []
        wheel_line = 'smoke wheel: dx: 0 offset: [-20, -22.8333333333333] anchor preserved: true\n'
        for sequence, (name, count) in enumerate(zip(verifier.JOURNEY_CHECKPOINTS, counts), 1):
            frames.append(f'smoke checkpoint: {name} generation: {sequence} sequence: {sequence} BGRA samples: {count}\n'
                          f'smoke snapshot: nodetto-{name}-{sequence}.bgra width: 800 height: 600 stride: 3200 generation: {sequence} revision: 1 sequence: {sequence} scale: 1 logical: 800 600 drawable: 800 600\n' +
                          ''.join(f'smoke sample: {name} x: {int(x)} y: {int(y)} expected: {color} actual: {color} tolerance: 3\n' for x, y, color in verifier.journey_landmarks(name, wheel_line)))
        points = [('Down',270,130),('Up',270,130),('Down',40,40),('Up',40,40),('Down',90,110),('Drag',130,140),('Up',90,110),('Down',90,110),('Drag',130,140),('Up',150,150),('Up',150,150),('Down',90,110),('Drag',130,140),('Up',150,150),('Down',100,120),('Up',100,120),('Down',370,110),('Drag',410,140),('Up',430,150),('Down',420,104.6),('Drag',468,152.6),('Up',468,152.6)]
        pointers = [f'smoke decoded pointer: {kind} {x} {y} bit_set[Modifier; u8]{{}}\n' for kind, x, y in points]
        valid = ''.join(frames + pointers) + 'smoke wheel: dx: 0 offset: [-20, -22.8333333333333] anchor preserved: true\n'
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(verifier, 'evidence', return_value=True):
            log = pathlib.Path(directory) / 'journey.log'
            log.write_text(valid)
            self.assertTrue(verifier.journey_evidence(log))
            all_clear = valid.replace(verifier.BLUE, verifier.CLEAR).replace(verifier.WHITE, verifier.CLEAR).replace(verifier.STROKE, verifier.CLEAR)
            log.write_text(all_clear)
            self.assertFalse(verifier.journey_evidence(log))
            for name in verifier.JOURNEY_CHECKPOINTS:
                x, y, color = verifier.journey_landmarks(name, wheel_line)[0]
                sample = f'smoke sample: {name} x: {int(x)} y: {int(y)} expected: {color} actual: {color} tolerance: 3'
                with self.subTest(checkpoint=name):
                    log.write_text(valid.replace(sample, sample.replace(f'x: {int(x)}', 'x: 9999'), 1))
                    self.assertFalse(verifier.journey_evidence(log))
            for broken in [valid.replace(pointers[0], '', 1),
                           valid.replace('smoke sample: initial x: 100', 'smoke sample: other x: 100', 1),
                           valid.replace('revision: 1 sequence: 1', 'revision: 1 sequence: 2', 1),
                           valid.replace('generation: 2 sequence: 2', 'generation: 1 sequence: 1')]:
                log.write_text(broken)
                self.assertFalse(verifier.journey_evidence(log))

    def test_control_evidence_requires_complete_matching_frames(self):
        def frame(name, generation, sequence, count):
            return (f'smoke GPU: {name} submitted: {sequence} finished: {sequence} completed: {sequence} failed: 0\n'
                    f'smoke checkpoint: {name} generation: {generation} sequence: {sequence} BGRA samples: {count}\n'
                    f'smoke snapshot: nodetto-{name}-{sequence}.bgra width: 800 height: 600 stride: 3200 generation: {generation} revision: 1 sequence: {sequence} scale: 1 logical: 800 600 drawable: 800 600\n' +
                    ''.join(f'smoke sample: {name} x: {x} y: {y} expected: [20, 20, 20, 255] actual: [20, 20, 20, 255] tolerance: 3\n' for x, y, _ in verifier.LANDMARKS[name]))
        initial = frame('initial', 2, 1, 3)
        preview = frame('preview', 4, 3, 5)
        down = 'smoke decoded pointer: Down 90 110 bit_set[Modifier; u8]{}\n'
        close = ('smoke close: Requested requested: true accepted: true\n'
                 'smoke terminal GPU: settled: true submitted: 3 finished: 3 completed: 3 failed: 0 close count: 1\n')
        blank = initial + down + 'smoke decoded pointer: Drag 130 140 bit_set[Modifier; u8]{}\n' + preview + 'control: blank-scene pixel mismatch\n' + close
        healthy = initial
        for x, y, color in verifier.LANDMARKS['initial']:
            healthy = healthy.replace(f'x: {x} y: {y} expected: [20, 20, 20, 255] actual: [20, 20, 20, 255]', f'x: {x} y: {y} expected: {color} actual: {color}')
        disconnected = healthy + down + 'control state: selected: -1 dragging: false history: 0\ncontrol: disconnected-down input routing\n' + close
        with tempfile.TemporaryDirectory() as directory:
            log = pathlib.Path(directory) / 'control.log'
            for name, valid in [('blank-scene', blank), ('disconnected-down', disconnected)]:
                log.write_text(valid)
                self.assertTrue(verifier.control_evidence(log, name))
                for broken in [valid.replace('smoke snapshot: nodetto-initial', 'smoke snapshot: nodetto-other'),
                               valid.replace('finished: 1 completed: 1', 'finished: 0 completed: 1'),
                               valid.replace('Down 90 110', 'Down 91 110'),
                               valid.replace('Down 90 110 bit_set[Modifier; u8]{}', 'Down 90 110 bit_set[Modifier; u8]{Shift}'),
                               valid.replace('Down 90 110', 'Up 90 110')]:
                    log.write_text(broken)
                    self.assertFalse(verifier.control_evidence(log, name))
            for broken in [blank.replace('smoke sample: preview x: 290', 'smoke sample: initial x: 290'),
                           blank.replace('actual: [20, 20, 20, 255]', 'actual: [24, 20, 20, 255]', 1),
                           blank.replace('Drag 130 140', 'Drag 131 140'),
                           blank.replace('revision: 1 sequence: 3', 'revision: 1 sequence: 2')]:
                log.write_text(broken)
                self.assertFalse(verifier.control_evidence(log, 'blank-scene'))
            log.write_text(blank.replace('nodetto-preview-3.bgra', 'nodetto-preview-1.bgra').replace('generation: 4 sequence: 3', 'generation: 2 sequence: 1').replace('generation: 4 revision: 1 sequence: 3', 'generation: 2 revision: 1 sequence: 1'))
            self.assertFalse(verifier.control_evidence(log, 'blank-scene'))
            log.write_text(initial + down + 'control state: selected: -1 dragging: false history: 0\ncontrol: disconnected-down input routing\n' + close)
            self.assertFalse(verifier.control_evidence(log, 'disconnected-down'))
            log.write_text(disconnected.replace('dragging: false', 'dragging: true'))
            self.assertFalse(verifier.control_evidence(log, 'disconnected-down'))
            for broken in [disconnected.replace('nodetto-initial-1.bgra', 'nodetto-initial-2.bgra'),
                           disconnected.replace('actual: [204, 128, 77, 255]', 'actual: [210, 128, 77, 255]', 1)]:
                log.write_text(broken)
                self.assertFalse(verifier.control_evidence(log, 'disconnected-down'))


if __name__ == '__main__':
    unittest.main()
