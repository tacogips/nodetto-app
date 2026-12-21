#!/usr/bin/env python3
"""Verify native page multi-selection: Lean, Quint, Odin replay and the real command.

The outer invocation opens a Raven-owned run and records the complete log under
.raven. The inner invocation runs every stage in the foreground and fails on any
nonzero status, missing positive test count or missing evidence.
"""
import copy
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import uuid

ROOT = Path(__file__).resolve().parents[3]
RAVEN = ROOT / '.raven' / 'raven'
SEEDS = (11, 17, 23, 31, 47)
INITS = ('init_0_100', 'init_1_100', 'init_2_100', 'init_0_200', 'init_1_200', 'init_2_200')
MAX_STEPS = 40
MAX_SAMPLES = 200


def stage(*args, timeout=900, capture=None):
    print(f'Command: {args!r}', flush=True)
    try:
        result = subprocess.run(args, cwd=ROOT, timeout=timeout, capture_output=capture is not None, text=True)
    except subprocess.TimeoutExpired:
        print('Exit status: timed out', flush=True)
        raise RuntimeError(f'stage timed out: {args[0]}')
    if capture is not None:
        sys.stdout.write(result.stdout)
        sys.stderr.write(result.stderr)
        capture.append(result)
    print(f'Exit status: {result.returncode}', flush=True)
    if result.returncode:
        raise RuntimeError(f'stage failed: {args[0]}')


def decode(value):
    if isinstance(value, dict):
        if set(value) == {'#bigint'}:
            return int(value['#bigint'])
        if set(value) == {'#set'}:
            return sorted((decode(v) for v in value['#set']), key=str)
        return {k: decode(v) for k, v in value.items() if k != '#meta'}
    if isinstance(value, list):
        return [decode(v) for v in value]
    return value


def read_states(path):
    states = [decode(s)['s'] for s in json.loads(path.read_text())['states']]
    if not states:
        raise ValueError(f'empty Quint trace: {path}')
    return states


def normalize(states):
    """Convert model states into actions and expected controller observations."""
    steps = []
    for state in states:
        doc, prev = state['doc'], state['prev']
        brush = None
        if state['gesture'] == 'brush' and state['latched']:
            brush = [min(state['press'], state['cur']), min(state['py'], state['cy']),
                     max(state['press'], state['cur']), max(state['py'], state['cy'])]
        steps.append({
            'action': {'op': state['op'], 'x': state['x'], 'y': state['y'], 'shift': state['shift'],
                       'limit': state['limit'], 'zoom': state['zoom']},
            'expected': {
                'result': state['result'], 'sel': state['sel'], 'gesture': state['gesture'],
                'latched': state['latched'], 'focused': state['focused'], 'cursor': state['cursor'],
                'count': len(state['hist']), 'doc': doc,
                'prev': {k: prev[k] for k in 'abc'},
                'route': [prev['a'] + 5, prev['c'] + 5], 'brush': brush,
                'hist': [{'before': e['before'], 'after': e['after']} for e in state['hist']]}})
    return steps


def expect_failure(replay, interchange, name, step, field, log_dir, label):
    result = subprocess.run([str(replay), str(interchange)], cwd=ROOT, capture_output=True, text=True, timeout=300)
    (log_dir / f'{label}.log').write_text(f'stdout:\n{result.stdout}\nstderr:\n{result.stderr}\nexit status: {result.returncode}\n')
    needle = f'{name} step {step}: mismatch {field}'
    print(f'Perturbation {label}: exit {result.returncode}; expected "{needle}"', flush=True)
    if result.returncode != 1 or needle not in result.stderr:
        raise RuntimeError(f'perturbed trace {label} was not rejected at its exact step: {result.stderr!r}')


def main():
    if len(sys.argv) == 1:
        home = subprocess.run([str(RAVEN), 'home'], cwd=ROOT, capture_output=True,
                              text=True, check=True, timeout=30).stdout.strip()
        if Path(home).resolve(strict=True) != (ROOT / '.raven').resolve(strict=True):
            raise RuntimeError('Raven home mismatch')
        evidence = ROOT / '.raven' / ('multi-gate-' + uuid.uuid4().hex)
        evidence.mkdir(mode=0o700)
        log = evidence / 'verification.log'
        command = [str(RAVEN), 'builds', 'run', '--', 'python3', '-B', __file__, '--run', str(evidence)]
        with log.open('w', buffering=1) as out:
            out.write(f'Command: {command!r}\nSeeds: {SEEDS}\nBounds: limits 0,1,2; zooms 100,200; '
                      f'max steps {MAX_STEPS}; max samples {MAX_SAMPLES}\n')
            try:
                status = subprocess.run(command, cwd=ROOT, stdout=out, stderr=subprocess.STDOUT, timeout=3600).returncode
            except subprocess.TimeoutExpired:
                status = 124
            out.write(f'Overall exit status: {status}\nComplete log: {log}\n')
        print(f'Multi exit status: {status}; complete log: {log}', flush=True)
        return status
    if len(sys.argv) != 3 or sys.argv[1] != '--run':
        raise ValueError('unexpected arguments')
    evidence = Path(sys.argv[2]).resolve(strict=True)
    if evidence.parent != (ROOT / '.raven').resolve(strict=True) or not evidence.name.startswith('multi-gate-'):
        raise ValueError('invalid evidence directory')
    run = Path(os.environ['RAVEN_RUN_DIR']).resolve(strict=True)
    if not run.is_relative_to((ROOT / '.raven').resolve(strict=True)):
        raise ValueError('run directory outside Raven home')
    os.environ.update(RAVEN_LEAN_SRC=str(ROOT), RAVEN_LEAN_OLEAN=str(run / 'olean'),
                      RAVEN_LEAN_OUT=str(run / 'lean-out'))
    spec = 'tests/odin/multi/Multi.qnt'
    stage('mise', 'exec', '--', str(RAVEN), 'lean', 'prove', 'tests/odin/multi/Multi.lean')
    stage('mise', 'exec', '--', str(RAVEN), 'quint', 'check', spec)
    stage('python3', '-B', 'scripts/check_shared_geometry.py')
    traces = []
    for init in INITS:
        for seed in SEEDS[:2]:
            path = run / f'multi-{init}-{seed}.itf.json'
            stage('mise', 'exec', '--', 'quint', 'run', spec, '--backend', 'rust', f'--init={init}', '--step=step',
                  f'--seed={seed}', f'--max-steps={MAX_STEPS}', f'--max-samples={MAX_SAMPLES}',
                  '--invariant=safe', '--out-itf', str(path))
            traces.append((f'{init}-{seed}', read_states(path)))
    for seed in SEEDS:
        path = run / f'multi-random-{seed}.itf.json'
        stage('mise', 'exec', '--', 'quint', 'run', spec, '--backend', 'rust', f'--seed={seed}',
              f'--max-steps={MAX_STEPS}', f'--max-samples={MAX_SAMPLES}', '--invariant=safe', '--out-itf', str(path))
        traces.append((f'random-{seed}', read_states(path)))
    stage('mise', 'exec', '--', 'quint', 'test', spec, '--backend', 'rust',
          '--match', '^(toggleShrinkEvict|brushEscapeSelectAll|failureBranchAndRange|edgeOnlyAndMixedDrag)$',
          '--out-itf', str(run / 'multi-{test}.itf.json'))
    directed = {}
    for name in ('toggleShrinkEvict', 'brushEscapeSelectAll', 'failureBranchAndRange', 'edgeOnlyAndMixedDrag'):
        directed[name] = read_states(run / f'multi-{name}.itf.json')
        traces.append((name, directed[name]))
    # The directed scenarios must contain every required action and outcome.
    seen = {(s['op'], s['result']) for states in directed.values() for s in states}
    required = {('down', 'ok'), ('drag', 'ok'), ('up', 'ok'), ('up', 'rejected'), ('blur', 'ok'), ('escape', 'ok'),
                ('selectall', 'ok'), ('undo', 'ok'), ('undo', 'rejected'), ('redo', 'ok'), ('redo', 'rejected'),
                ('down', 'rejected'), ('focus', 'ok'), ('failnext', 'ok')}
    if not required.issubset(seen):
        raise ValueError(f'directed traces lack actions: {sorted(required - seen)}')
    inits = {(s['limit'], s['zoom']) for _, states in traces for s in states[:1]}
    if inits != {(l, z) for l in (0, 1, 2) for z in (100, 200)}:
        raise ValueError(f'generated traces do not cover every limit and zoom: {sorted(inits)}')
    gestures = {s['gesture'] for _, states in traces for s in states}
    if not {'none', 'press', 'move', 'brush'}.issubset(gestures):
        raise ValueError('traces lack a gesture kind')
    if not any(a['doc'] != b['doc'] and b['op'] == 'up' and b['result'] == 'ok'
               for _, states in traces for a, b in zip(states, states[1:])):
        raise ValueError('no trace commits a batch')
    if not any(len(s['hist']) == 2 and s['limit'] == 2 for _, states in traces for s in states):
        raise ValueError('no trace fills a two-entry history')
    interchange = run / 'multi-interchange.json'
    interchange.write_text(json.dumps({'traces': [{'name': n, 'steps': normalize(st)} for n, st in traces]}))
    print(f'Interchange: {len(traces)} traces, {sum(len(st) for _, st in traces)} steps, seeds {SEEDS}', flush=True)
    # Mutation controls: an altered expected member or position must fail at its exact step.
    source = json.loads(interchange.read_text())
    target = next(t for t in source['traces'] if t['name'] == 'toggleShrinkEvict')
    row = next(i for i, s in enumerate(directed['toggleShrinkEvict'])
               if s['op'] == 'up' and s['result'] == 'ok' and s['doc'] != directed['toggleShrinkEvict'][i - 1]['doc'])
    hist_row = next(i for i, s in enumerate(directed['toggleShrinkEvict']) if len(s['hist']) == 2)
    mutants = {}
    member = copy.deepcopy(source)
    next(t for t in member['traces'] if t['name'] == 'toggleShrinkEvict')['steps'][row]['expected']['sel'].append('d')
    mutants['member'] = (member, row, 'sel.count')
    position = copy.deepcopy(source)
    next(t for t in position['traces'] if t['name'] == 'toggleShrinkEvict')['steps'][row]['expected']['doc']['b'] += 1
    mutants['position'] = (position, row, 'doc.b')
    history = copy.deepcopy(source)
    next(t for t in history['traces'] if t['name'] == 'toggleShrinkEvict')['steps'][hist_row]['expected']['hist'][0]['after']['a'] += 1
    mutants['history'] = (history, hist_row, 'hist[0].after.a')
    preview = copy.deepcopy(source)
    drag = next(i for i, s in enumerate(directed['toggleShrinkEvict']) if s['op'] == 'drag' and s['gesture'] == 'move' and s['latched'])
    next(t for t in preview['traces'] if t['name'] == 'toggleShrinkEvict')['steps'][drag]['expected']['prev']['c'] += 1
    mutants['preview'] = (preview, drag, 'prev.c')
    del target
    for mode in ('none', 'speed'):
        binary = run / ('nodetto-' + mode)
        replay = run / ('multi-replay-' + mode)
        stage('mise', 'exec', '--', 'odin', 'build', 'odin/cmd/nodetto', '-o:' + mode, '-out:' + str(binary))
        for package in ('odin/document', 'odin/editor', 'odin/gekko_adapter', 'tests/odin/page'):
            captured = []
            stage('mise', 'exec', '--', 'odin', 'test', package, '-vet', '-o:' + mode,
                  '-define:ODIN_TEST_FAIL_ON_BAD_MEMORY=true',
                  '-out:' + str(run / ('tests-' + package.replace('/', '-') + '-' + mode)), capture=captured)
            output = captured[0].stdout + captured[0].stderr
            if not re.search(r'Finished [1-9][0-9]* tests?\b', output):
                raise RuntimeError(f'empty or incomplete Odin suite: {package}')
        stage('mise', 'exec', '--', 'odin', 'build', 'tests/odin/multi/replay', '-vet', '-o:' + mode, '-out:' + str(replay))
        stage(str(replay), str(interchange))
        logs = evidence / ('perturbation-' + mode)
        logs.mkdir(mode=0o700)
        for label, (data, step, field) in mutants.items():
            path = run / f'multi-mutant-{label}-{mode}.json'
            path.write_text(json.dumps(data))
            expect_failure(replay, path, 'toggleShrinkEvict', step, field, logs, label)
        # The unmodified trace must still pass after the controls.
        stage(str(replay), str(interchange))
        stage('python3', '-B', 'tests/odin/multi/native.py', mode, str(run / ('native-' + mode)), str(evidence / ('native-' + mode)), timeout=2400)
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, ValueError, KeyError, RuntimeError, StopIteration, subprocess.SubprocessError) as exc:
        print(f'multi gate failed: {exc}', file=sys.stderr, flush=True)
        sys.exit(1)
