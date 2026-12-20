"""Guard the native drivers against nominal tick-count deadlines."""
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[3]


class DeadlineRegression(unittest.TestCase):
    def test_journey_checks_elapsed_time_before_frame_settlement(self):
        source = (ROOT / 'odin/cmd/nodetto/smoke/run.odin').read_text()
        tick = source.split('tick :: proc', 1)[1].split('report_focus :: proc', 1)[0]
        self.assertIn('time.since(d.phase_started) >= 5 * time.Second', tick)
        self.assertLess(tick.index('time.since(d.phase_started)'), tick.index('finish(&d.observation'))
        self.assertNotIn('phase_ticks', tick)

    def test_terminal_close_is_authorized_after_dispatch_deadline(self):
        source = (ROOT / 'odin/cmd/nodetto/smoke/run.odin').read_text()
        tick = source.split('tick :: proc', 1)[1].split('report_focus :: proc', 1)[0]
        finish = tick.index('finish(&d.observation')
        reset = tick.index('d.phase_started = time.now()', finish)
        self.assertIn('time.since(d.phase_started) >= 5 * time.Second', tick[finish:reset])
        dispatch = tick.index('step_ok := drag_step(d)', reset)
        terminal = tick.index('else if d.initial_ok || d.control_passed', dispatch)
        self.assertIn('time.since(d.phase_started) >= 5 * time.Second', tick[dispatch:terminal])
        for name in ('drag.odin', 'branch.odin'):
            step = (ROOT / 'odin/cmd/nodetto/smoke' / name).read_text()
            self.assertNotIn('window.request_close(d.window)', step)

    def test_rejection_timeout_reports_pending_state(self):
        source = (ROOT / 'odin/cmd/nodetto/smoke/rejection.odin').read_text()
        tick = source.split('rejection_tick :: proc', 1)[1].split('rejection_configure :: proc', 1)[0]
        self.assertIn('time.since(d.started) >= 5 * time.Second', tick)
        self.assertIn('rejection deadline exceeded', tick)
        self.assertLess(tick.index('time.since(d.started)'), tick.index('if d.armed {return}'))
