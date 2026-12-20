"""Regression checks for Quint integer encodings used by replay controls."""
import unittest
from fractions import Fraction
import json
from pathlib import Path
import tempfile
from unittest import mock

import controls


class QuintEncodingTests(unittest.TestCase):
    def test_failed_baseline_stops_before_mutations_and_retains_diagnostic(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            fixture = root / 'trace.json'
            fixture.write_text(json.dumps({'states': [{}]}), encoding='utf-8')
            result = mock.Mock(returncode=7, stdout='', stderr='baseline defect')
            with mock.patch.object(Path, 'is_relative_to', return_value=True), \
                 mock.patch.object(controls.subprocess, 'run', return_value=result) as run:
                with self.assertRaisesRegex(RuntimeError, 'baseline failed'):
                    controls.run_controls(root / 'replay', [(fixture, 1)], root / 'evidence')
            self.assertEqual(run.call_count, 1)
            log = (root / 'evidence' / 'before-0000.log').read_text()
            self.assertIn('exit status: 7', log)
            self.assertIn('baseline defect', log)

    def test_wrong_init_rational_mutation_preserves_encoding(self):
        coordinate = {'n': {'#bigint': '90'}, 'd': {'#bigint': '1'}}
        mutated = controls._encoded(controls._fraction(coordinate) + 1)
        self.assertEqual(controls._fraction(mutated), Fraction(91))
        self.assertEqual(controls._fraction(coordinate), Fraction(90))

    def test_integer_and_fraction_accept_quint_bigints(self):
        self.assertEqual(controls._integer({'#bigint': '-17'}), -17)
        self.assertEqual(controls._integer(4), 4)
        self.assertEqual(
            controls._fraction({'n': {'#bigint': '-9'}, 'd': {'#bigint': '6'}}),
            Fraction(-3, 2),
        )

    def test_wide_control_selects_post_init_half_with_bigint_encoding(self):
        trace = {'states': [
            {'camera': {'x': {'n': 0, 'd': 1}}},
            {'camera': {'x': {'n': {'#bigint': '4'}, 'd': {'#bigint': '8'}}}},
        ]}
        path, selected, index = controls._choose(
            [('witness', trace)],
            lambda states, i: controls._fraction(states[i]['camera']['x']) == Fraction(1, 2),
            'wide camera half',
        )
        self.assertEqual((path, selected, index), ('witness', trace, 1))
        with self.assertRaisesRegex(ValueError, 'no suitable trace'):
            controls._choose([('init-only', {'states': [trace['states'][1]]})],
                             lambda states, i: controls._fraction(states[i]['camera']['x']) == Fraction(1, 2),
                             'wide camera half')

    def test_encoded_fraction_round_trips(self):
        value = Fraction(-13, 8)
        self.assertEqual(controls._fraction(controls._encoded(value)), value)

    def test_fraction_rejects_nonpositive_denominators(self):
        for denominator in (0, -1):
            with self.subTest(denominator=denominator):
                with self.assertRaises(ValueError):
                    controls._fraction({'n': 1, 'd': denominator})


if __name__ == '__main__':
    unittest.main()
