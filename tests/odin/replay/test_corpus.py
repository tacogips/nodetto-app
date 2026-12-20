"""Independent checks for replay corpus completeness."""
import json
from pathlib import Path
import tempfile
import unittest

import corpus


class CorpusCompletenessTests(unittest.TestCase):
    def test_fractional_drag_is_mandatory(self):
        self.assertIn('fractionalDragTest', corpus.CHECKPOINTS)
        self.assertIn('arbitraryZoomDragTest', corpus.CHECKPOINTS)

    def test_valid_prefix_is_rejected_when_rows_are_missing(self):
        trace = {
            'vars': ['input'],
            'states': [
                {'input': {'kind': 'init'}},
                {'input': {'kind': 'down'}},
            ],
        }
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'trace.json'
            path.write_text(json.dumps(trace), encoding='utf-8')
            self.assertEqual(corpus._read_trace(path, 2), {'down'})
            with self.assertRaisesRegex(ValueError, 'expected 3 rows'):
                corpus._read_trace(path, 3)

    def test_missing_fields_and_unknown_operations_are_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'trace.json'
            for state, message in [({}, 'incomplete row'),
                                   ({'input': {'kind': 'unknown'}}, 'invalid operation')]:
                with self.subTest(state=state):
                    path.write_text(json.dumps({'vars': ['input'], 'states': [
                        {'input': {'kind': 'init'}}, state,
                    ]}), encoding='utf-8')
                    with self.assertRaisesRegex(ValueError, message):
                        corpus._read_trace(path, 2)


if __name__ == '__main__':
    unittest.main()
