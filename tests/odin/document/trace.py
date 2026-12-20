#!/usr/bin/env python3
"""Generate Quint ITF traces and export JSON actions and expected states.

The interchange is {"traces": [{"name": ..., "steps": [{"action": ...,
"expected": ...}]}]}. Step zero has the init action and must be replayed
and compared too. `compare` accepts the same structure with actual states in
`expected`, so a consumer can write its observations without model logic.
"""
import argparse
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[3]
MODEL = 'tests/odin/document/Move.qnt'
ACTION = ('op', 'page', 'node', 'x', 'y', 'snapshot', 'eligible', 'publish', 'distinct')
STATE = ('saved', 'output', 'outputExists', 'version', 'writes', 'result')
SEEDS = (17, 12345, 8675309)


def decode(value):
    if isinstance(value, dict):
        if set(value) == {'#bigint'}:
            return int(value['#bigint'])
        return {k: decode(v) for k, v in value.items() if k != '#meta'}
    if isinstance(value, list):
        return [decode(v) for v in value]
    return value


def export_itf(path, name):
    data = json.loads(path.read_text())
    states = data['states']
    if not states:
        raise ValueError(f'{path}: empty ITF trace')
    steps = []
    for index, raw in enumerate(states):
        state = decode(raw)
        if state.get('op') != ('init' if index == 0 else 'move'):
            raise ValueError(f'{path}: unexpected operation at {index}')
        steps.append({'action': {k: state[k] for k in ACTION},
                      'expected': {k: state[k] for k in STATE}})
    return {'name': name, 'steps': steps}


def invoke(args, log):
    result = subprocess.run(['mise', 'exec', '--', 'quint', *args], cwd=ROOT,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    log.write_text(result.stdout + f'\nexit status: {result.returncode}\n')
    if result.returncode:
        raise RuntimeError(f'Quint failed with exit {result.returncode}; see {log}')


def generate(out):
    out.mkdir(parents=True, exist_ok=True)
    invoke(['test', MODEL, '--match', 'Test$', '--backend', 'rust', '--seed=17',
            '--out-itf', str(out / 'directed-{test}.itf.json')], out / 'directed.log')
    traces = [export_itf(out / f'directed-{name}.itf.json', name)
              for name in ('firstWriterTest', 'rejectionTest')]
    outcomes = {step['expected']['result'] for trace in traces for step in trace['steps']}
    if not {'changed', 'unchanged', 'stale', 'publish_failed'} <= outcomes:
        raise ValueError('directed ITF traces lack required outcomes')
    for seed in SEEDS:
        path = out / f'seed-{seed}.itf.json'
        invoke(['run', MODEL, '--backend', 'rust', f'--seed={seed}', '--max-steps=30',
                '--invariant=safe', '--out-itf', str(path)], out / f'seed-{seed}.log')
        traces.append(export_itf(path, f'seed-{seed}'))
    target = out / 'interchange.json'
    target.write_text(json.dumps({'traces': traces}, indent=2) + '\n')
    print(f'Exported {len(traces)} traces to {target}')


def compare(expected_path, actual_path):
    expected = json.loads(expected_path.read_text())['traces']
    actual = json.loads(actual_path.read_text())['traces']
    if len(expected) != len(actual):
        raise ValueError('trace count mismatch')
    for want, got in zip(expected, actual):
        if want['name'] != got['name'] or len(want['steps']) != len(got['steps']):
            raise ValueError(f"trace identity or length mismatch: {want['name']}")
        for index, (a, b) in enumerate(zip(want['steps'], got['steps'])):
            if a != b:
                raise ValueError(f"{want['name']} step {index}: expected {a!r}, actual {b!r}")
    print(f'Compared {len(expected)} traces including initial states')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    gen = sub.add_parser('generate')
    gen.add_argument('output', type=Path)
    check = sub.add_parser('compare')
    check.add_argument('expected', type=Path)
    check.add_argument('actual', type=Path)
    args = parser.parse_args()
    if args.command == 'generate':
        generate(args.output.resolve())
    else:
        compare(args.expected, args.actual)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, OSError, RuntimeError) as exc:
        print(exc, file=sys.stderr)
        sys.exit(1)
