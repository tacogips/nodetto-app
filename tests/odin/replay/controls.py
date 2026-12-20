"""Reason-specific replay controls. Call run_controls from the foreground gate."""

import copy
from fractions import Fraction
import json
from pathlib import Path
import re
import subprocess


def _integer(value):
    return int(value['#bigint']) if isinstance(value, dict) else int(value)


def _fraction(value):
    denominator = _integer(value['d'])
    if denominator <= 0:
        raise ValueError('rational denominator must be positive')
    return Fraction(_integer(value['n']), denominator)


def _encoded(value):
    return {'n': value.numerator, 'd': value.denominator}


def _choose(traces, predicate, name):
    for path, trace in traces:
        for index in range(1, len(trace['states'])):
            if predicate(trace['states'], index):
                return path, trace, index
    raise ValueError(f'no suitable trace for {name}')


def run_controls(replay, fixtures, out):
    """Replay baselines, mutations, and baselines again; retain all evidence.

    replay is an executable path, fixtures are ITF paths, and out is a new
    directory within Raven home. Raises on missing witnesses or wrong failures.
    """
    out = Path(out).resolve()
    raven = (Path(__file__).resolve().parents[3] / '.raven').resolve(strict=True)
    if not out.is_relative_to(raven) or out == raven:
        raise ValueError('control evidence must be inside Raven home')
    out.mkdir(parents=True, exist_ok=False)
    fixtures = [(Path(p).resolve(strict=True), count) for p, count in fixtures]
    counts = dict(fixtures)
    if not fixtures:
        raise ValueError('no replay fixtures')
    traces = [(p, json.loads(p.read_text(encoding='utf-8'))) for p, _ in fixtures]
    for path, trace in traces:
        if not isinstance(trace.get('states'), list) or not trace['states']:
            raise ValueError(f'{path}: empty trace')

    def invoke(label, path, count, expected=None):
        result = subprocess.run([str(replay), str(count), str(path)], capture_output=True, text=True)
        (out / f'{label}.log').write_text(
            f'command: {replay} {count} {path}\nexit status: {result.returncode}\n'
            f'stdout:\n{result.stdout}\nstderr:\n{result.stderr}', encoding='utf-8')
        if expected is None:
            if result.returncode != 0:
                raise RuntimeError(f'{label}: baseline failed; see {out / (label + ".log")}')
        else:
            step, field = expected
            diagnostic = re.search(r'\bstep\s+(\d+):\s*([^\r\n]+)', result.stderr)
            if result.returncode == 0 or not diagnostic or int(diagnostic[1]) != step or diagnostic[2].strip() != field:
                raise RuntimeError(f'{label}: wrong failure; see {out / (label + ".log")}')

    for i, (path, _) in enumerate(traces):
        invoke(f'before-{i:04d}', path, counts[path])

    # Exercise the same camera observation with operands beyond f64 range.
    path, original, wide_index = _choose(
        traces, lambda states, i: _fraction(states[i]['camera']['x']) == Fraction(1, 2),
        'wide camera half')
    wide = copy.deepcopy(original)
    scale = 10 ** 350
    wide['states'][wide_index]['camera']['x'] = {
        'n': {'#bigint': str(scale)}, 'd': {'#bigint': str(2 * scale)}}
    wide_path = out / 'wide-equivalent.itf.json'
    wide_path.write_text(json.dumps(wide, indent=2) + '\n', encoding='utf-8')
    invoke('wide-equivalent', wide_path, counts[path])
    divergent = copy.deepcopy(wide)
    divergent['states'][wide_index]['camera']['x'] = {
        'n': {'#bigint': str(3 * scale)}, 'd': {'#bigint': str(4 * scale)}}
    divergent_path = out / 'wide-divergent.itf.json'
    divergent_path.write_text(json.dumps(divergent, indent=2) + '\n', encoding='utf-8')
    invoke('wide-divergent', divergent_path, counts[path], (wide_index, 'camera.x'))

    # Independently corrupt the expected release status and a seeded port.
    directed = [(p, t) for p, t in traces if p.name.startswith('directed_')]
    random = [(p, t) for p, t in traces if not p.name.startswith('directed_')]
    path, original, i = _choose(directed, lambda s, i: s[i]['input']['kind'] == 'up', 'directed release status')
    trace = copy.deepcopy(original)
    trace['states'][i]['status'] = 'applied' if trace['states'][i]['status'] != 'applied' else 'invalid'
    target = out / 'expected-status.itf.json'
    target.write_text(json.dumps(trace), encoding='utf-8')
    invoke('expected-status', target, counts[path], (i, 'status'))
    path, original, i = _choose(random, lambda s, i: True, 'seeded port')
    trace = copy.deepcopy(original)
    trace['states'][i]['port']['x'] = _encoded(_fraction(trace['states'][i]['port']['x']) + 1)
    target = out / 'seeded-port.itf.json'
    target.write_text(json.dumps(trace), encoding='utf-8')
    invoke('seeded-port', target, counts[path], (i, 'port'))

    # An edge selection oracle must be checked after the positive baselines.
    path, original, i = _choose(traces, lambda s, i: _integer(s[i]['selection']) == 3, 'edge selection')
    trace = copy.deepcopy(original)
    trace['states'][i]['selection'] = {'#bigint': '0'}
    target = out / 'wrong-edge-selection.itf.json'
    target.write_text(json.dumps(trace), encoding='utf-8')
    invoke('wrong-edge-selection', target, counts[path], (i, 'selection'))

    cases = []
    path, original = traces[0]
    trace = copy.deepcopy(original)
    trace['states'][0]['doc']['a']['x'] = _encoded(_fraction(trace['states'][0]['doc']['a']['x']) + 1)
    cases.append(('wrong-init', trace, counts[path], 0, 'doc'))
    trace = copy.deepcopy(original)
    trace['states'][0]['camera']['ticks'] = {'#bigint': '101'}
    cases.append(('wrong-init-camera', trace, counts[path], 0, 'camera.ticks'))

    trace = copy.deepcopy(original)
    trace['states'][0]['input']['zoom'] = {'#bigint': '101'}
    cases.append(('wrong-init-zoom-input', trace, counts[path], 0, 'decode or input'))

    path, original, i = _choose(traces, lambda s, i: s[i]['input']['kind'] == 'down' and s[i]['gesture']['active'], 'world down')
    trace = copy.deepcopy(original)
    down = trace['states'][i]['gesture']['down']
    down['x'] = _encoded(_fraction(down['x']) + 1)
    cases.append(('wrong-world-down', trace, counts[path], i, 'gesture.down'))

    # A small rational error must be observable after an off-grid drag.
    path, original, i = _choose(
        traces, lambda s, i: s[i]['input']['kind'] == 'up'
        and _integer(s[i]['camera']['ticks']) == 120
        and any(_fraction(s[i]['doc']['a'][axis]).denominator != 1 for axis in ('x', 'y')),
        'fractional drag')
    trace = copy.deepcopy(original)
    coordinate = trace['states'][i]['doc']['a']['x']
    trace['states'][i]['doc']['a']['x'] = _encoded(_fraction(coordinate) + Fraction(1, 24))
    cases.append(('fractional-drag-unit', trace, counts[path], i, 'doc'))

    path, original, i = _choose(traces, lambda s, i: s[i]['port'] != s[i-1]['port'], 'stale port')
    trace = copy.deepcopy(original)
    trace['states'][i]['port'] = copy.deepcopy(trace['states'][i-1]['port'])
    cases.append(('stale-port', trace, counts[path], i, 'port'))

    path, original, i = _choose(traces, lambda s, i: s[i]['input']['kind'] == 'zoom' and s[i]['input']['valid'] and s[i]['camera']['ticks'] != s[i-1]['camera']['ticks'], 'input-only change')
    trace = copy.deepcopy(original)
    trace['states'][i]['input']['zoom'] = trace['states'][i-1]['camera']['ticks']
    cases.append(('input-only', trace, counts[path], i, 'camera.ticks'))

    trace = copy.deepcopy(traces[0][1])
    del trace['states'][0]['input']['kind']
    cases.append(('malformed', trace, counts[traces[0][0]], 0, 'decode or input'))

    for denominator in (0, -1):
        trace = copy.deepcopy(traces[0][1])
        trace['states'][0]['camera']['x']['d'] = {'#bigint': str(denominator)}
        cases.append((f'denominator-{denominator}', trace, counts[traces[0][0]], 0, 'decode or input'))

    def clamp_witness(s, i):
        event = s[i]['input']
        return (event['kind'] == 'zoom' and event['valid'] and _integer(event['zoom']) > 800
                and _integer(s[i-1]['camera']['ticks']) != 800 and _integer(event['x']) != 0)
    path, original, i = _choose(traces, clamp_witness, 'pre-clamp camera')
    trace = copy.deepcopy(original)
    previous, row = trace['states'][i-1], trace['states'][i]
    request = _integer(row['input']['zoom'])
    old = _integer(previous['camera']['ticks'])
    row['camera']['x'] = _encoded(_fraction(previous['camera']['x']) + Fraction(_integer(row['input']['x']) * 100, request) - Fraction(_integer(row['input']['x']) * 100, old))
    if _fraction(row['camera']['x']) == _fraction(original['states'][i]['camera']['x']):
        raise ValueError('pre-clamp mutation did not change camera')
    cases.append(('pre-clamp', trace, counts[path], i, 'camera.x'))

    path, original, i = _choose(traces, lambda s, i: s[i]['input']['kind'] == 'up' and s[i]['input']['deny'] and _integer(s[i]['attempts']) > 0, 'failed release')
    trace = copy.deepcopy(original)
    trace['states'][i]['cursor'] = {'#bigint': str(_integer(trace['states'][i]['cursor']) + 1)}
    cases.append(('failed-release-history', trace, counts[path], i, 'cursor'))

    for name, trace, count, step, field in cases:
        target = out / f'{name}.itf.json'
        target.write_text(json.dumps(trace, indent=2) + '\n', encoding='utf-8')
        invoke(name, target, count, (step, field))
    path, original = traces[0]
    for label, states in (('valid-prefix', original['states'][:-1]),
                          ('extra-state', original['states'] + [original['states'][-1]])):
        altered = copy.deepcopy(original)
        altered['states'] = states
        target = out / f'{label}.itf.json'
        target.write_text(json.dumps(altered), encoding='utf-8')
        result = subprocess.run([str(replay), str(counts[path]), str(target)], capture_output=True, text=True)
        (out / f'{label}.log').write_text(
            f'command: {replay} {counts[path]} {target}\nexit status: {result.returncode}\n'
            f'stdout:\n{result.stdout}\nstderr:\n{result.stderr}', encoding='utf-8')
        if result.returncode != 1:
            raise RuntimeError(f'{label}: expected rejection')
    oversized = out / 'oversized.itf.json'
    with oversized.open('wb') as stream:
        stream.truncate(16 * 1024 * 1024 + 1)
    result = subprocess.run([str(replay), str(counts[path]), str(oversized)], capture_output=True, text=True)
    (out / 'oversized.log').write_text(
        f'command: {replay} {counts[path]} {oversized}\nexit status: {result.returncode}\n'
        f'stdout:\n{result.stdout}\nstderr:\n{result.stderr}', encoding='utf-8')
    if result.returncode != 1:
        raise RuntimeError('oversized: expected rejection')

    for i, (path, _) in enumerate(traces):
        invoke(f'after-{i:04d}', path, counts[path])
