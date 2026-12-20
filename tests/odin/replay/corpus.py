"""Generate and validate replay fixtures directly from the Quint model."""

import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[3]
MODEL = ROOT / 'tests/odin/model/Diagram.qnt'
CHECKPOINTS = {
    'edgeSelectionContractTest', 'arbitraryZoomDragTest', 'fractionalDragTest', 'nonDyadicReturnTest', 'zoomGrabRegressionTest', 'transformedGestureTest', 'transformedMissTest', 'invalidDownClearsSelectionTest', 'halfOpenOverlapTest', 'movementTest', 'emptyTravelCancelsTest', 'cancellationRedoTest', 'allocationRetryTest',
    'zeroLimitTest', 'fourthCommitEvictionExhaustionTest',
    'invalidLimitHistoryTest', 'resizeHistoryTest', 'resizeMixedHistoryTest', 'zoomClampTest', 'wideCameraHalfTest', 'invalidReleaseTest',
    'initThreeRetainedStorageTest', 'branchBInvalidationTest', 'invalidReleaseRedoTest',
}
OPERATIONS = {'down', 'move', 'up', 'undo', 'redo', 'blur', 'focus', 'zoom', 'limit'}


def _read_trace(path, expected_rows):
    with path.open(encoding='utf-8') as stream:
        trace = json.load(stream)
    states = trace['states']
    if not isinstance(states, list) or len(states) != expected_rows:
        raise ValueError(f'{path}: expected {expected_rows} rows')
    variables = trace['vars']
    if not isinstance(variables, list) or not variables:
        raise ValueError(f'{path}: missing variables')
    kinds = []
    for index, state in enumerate(states):
        if not isinstance(state, dict) or any(name not in state for name in variables):
            raise ValueError(f'{path}: incomplete row {index}')
        event = state.get('input')
        if not isinstance(event, dict) or not isinstance(event.get('kind'), str):
            raise ValueError(f'{path}: missing input in row {index}')
        kinds.append(event['kind'])
    if kinds[0] != 'init' or any(kind not in OPERATIONS for kind in kinds[1:]):
        raise ValueError(f'{path}: invalid operation sequence')
    return set(kinds[1:])


def generate(out, *, quint='quint', model=MODEL, seed=12345, traces=100, steps=30):
    """Return directed and random ITF paths after generating and checking them.

    The output directory must be new and reside under the prepared Raven home.
    Random traces come from one deterministically seeded run. Quint errors and
    incomplete traces raise exceptions so callers cannot mistake them for success.
    """
    out = Path(out).resolve()
    raven = (ROOT / '.raven').resolve(strict=True)
    if not out.is_relative_to(raven) or out == raven:
        raise ValueError('output must be a directory inside Raven home')
    if traces < 100 or steps != 30:
        raise ValueError('at least 100 traces of 30 steps are required')
    out.mkdir(parents=True, exist_ok=False)
    model = Path(model).resolve(strict=True)
    source = model.read_text(encoding='utf-8')
    runs = dict(re.findall(r'\brun\s+(\w+Test)\s*=([\s\S]*?)(?=\n\s*run\s+\w+Test\s*=|\n})', source))
    if not CHECKPOINTS.issubset(runs):
        raise ValueError(f'missing directed runs: {sorted(CHECKPOINTS - runs.keys())}')
    if any('.expect(' not in runs[name] for name in CHECKPOINTS):
        raise ValueError('every directed run must contain a checkpoint assertion')
    subprocess.run([str(quint), 'test', str(model), '--out-itf',
                    str(out / 'directed_{test}_{seq}.itf.json'), '--seed', str(seed)],
                   cwd=ROOT, check=True)
    directed = []
    coverage = set()
    for name in sorted(CHECKPOINTS):
        matches = sorted(out.glob(f'directed_{name}_*.itf.json'))
        if len(matches) != 1:
            raise ValueError(f'{name}: expected exactly one trace, got {len(matches)}')
        rows = 1 + len(re.findall(r'\.then\s*\(', runs[name]))
        coverage.update(_read_trace(matches[0], rows))
        directed.append((matches[0], rows))
    template = out / 'random_{seq}.itf.json'
    subprocess.run([str(quint), 'run', str(model), '--out-itf', str(template),
                    '--seed', str(seed), '--max-samples', str(traces),
                    '--n-traces', str(traces), '--max-steps', str(steps),
                    '--invariant', 'safe', '--verbosity', '0'],
                   cwd=ROOT, check=True)
    paths = sorted(out.glob('random_*.itf.json'))
    if len(paths) != traces or len({path.name for path in paths}) != traces:
        raise ValueError(f'expected {traces} unique random traces, got {len(paths)}')
    random_paths = []
    for path in paths:
        coverage.update(_read_trace(path, steps + 1))
        random_paths.append((path, steps + 1))
    if coverage != OPERATIONS:
        raise ValueError(f'missing operations: {sorted(OPERATIONS - coverage)}')
    return directed, random_paths
