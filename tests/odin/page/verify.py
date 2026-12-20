#!/usr/bin/env python3
"""Run page verification in a Raven-owned directory with retained evidence."""
import json
import os
from pathlib import Path
import subprocess
import sys
import uuid

ROOT = Path(__file__).resolve().parents[3]
RAVEN = ROOT / '.raven' / 'raven'


def stage(*args, timeout=300):
    print(f'Command: {args!r}', flush=True)
    try:
        result = subprocess.run(args, cwd=ROOT, timeout=timeout)
    except subprocess.TimeoutExpired:
        print('Exit status: timed out', flush=True)
        raise RuntimeError(f'stage timed out: {args[0]}')
    print(f'Exit status: {result.returncode}', flush=True)
    if result.returncode:
        raise RuntimeError(f'stage failed: {args[0]}')


def main():
    if len(sys.argv) == 1:
        home = subprocess.run([str(RAVEN), 'home'], cwd=ROOT, capture_output=True,
                              text=True, check=True, timeout=30).stdout.strip()
        if Path(home).resolve(strict=True) != (ROOT / '.raven').resolve(strict=True):
            raise RuntimeError('Raven home mismatch')
        evidence = ROOT / '.raven' / ('page-gate-' + uuid.uuid4().hex)
        evidence.mkdir(mode=0o700)
        log = evidence / 'verification.log'
        command = [str(RAVEN), 'builds', 'run', '--', 'python3', '-B', __file__, '--run', str(evidence)]
        with log.open('w', buffering=1) as out:
            out.write(f'Command: {command!r}\n')
            try:
                result = subprocess.run(command, cwd=ROOT, stdout=out, stderr=subprocess.STDOUT,
                                        timeout=1800)
                status = result.returncode
            except subprocess.TimeoutExpired:
                status = 124
            out.write(f'Overall exit status: {status}\nComplete log: {log}\n')
        print(f'Page exit status: {status}; complete log: {log}', flush=True)
        return status
    if len(sys.argv) != 3 or sys.argv[1] != '--run':
        raise ValueError('unexpected arguments')
    evidence = Path(sys.argv[2]).resolve(strict=True)
    if evidence.parent != (ROOT / '.raven').resolve(strict=True) or not evidence.name.startswith('page-gate-'):
        raise ValueError('invalid evidence directory')
    run = Path(os.environ['RAVEN_RUN_DIR']).resolve(strict=True)
    if not run.is_relative_to((ROOT / '.raven').resolve(strict=True)):
        raise ValueError('run directory outside Raven home')
    os.environ.update(RAVEN_LEAN_SRC=str(ROOT), RAVEN_LEAN_OLEAN=str(run / 'olean'),
                      RAVEN_LEAN_OUT=str(run / 'lean-out'))
    stage('mise', 'exec', '--', str(RAVEN), 'lean', 'prove', 'tests/odin/page/Page.lean')
    stage('mise', 'exec', '--', str(RAVEN), 'quint', 'check', 'tests/odin/page/Page.qnt')
    stage('python3', '-B', 'scripts/check_shared_geometry.py')
    trace = run / 'page.itf.json'
    stage('mise', 'exec', '--', 'quint', 'run', 'tests/odin/page/Page.qnt', '--backend', 'rust',
          '--seed=17', '--max-steps=30', '--invariant=safe', '--out-itf', str(trace))
    journey_template = run / 'page-{test}.itf.json'
    stage('mise', 'exec', '--', 'quint', 'test', 'tests/odin/page/Page.qnt', '--backend', 'rust',
          '--match', '^journey$', '--out-itf', str(journey_template))
    def decode(value):
        if isinstance(value, dict):
            if set(value) == {'#bigint'}:
                return int(value['#bigint'])
            return {k: decode(v) for k, v in value.items() if k != '#meta'}
        if isinstance(value, list):
            return [decode(v) for v in value]
        return value
    def read_states(path):
        states = [decode(s)['s'] for s in json.loads(path.read_text())['states']]
        if not states:
            raise ValueError(f'empty Quint trace: {path}')
        return states

    directed = read_states(run / 'page-journey.itf.json')
    required = {('begin', 'ok'), ('move', 'ok'), ('release', 'ok'),
                ('undo', 'ok'), ('redo', 'ok'), ('save', 'stale'), ('save', 'saved'), ('save', 'postcommit_failed')}
    if not required.issubset({(s['op'], s['result']) for s in directed}):
        raise ValueError('journey lacks required accepted actions or save outcomes')
    if not any(a['doc'] != b['doc'] and b['op'] == 'release' and b['result'] == 'ok'
               for a, b in zip(directed, directed[1:])):
        raise ValueError('journey lacks a committed drag')
    interchange = run / 'page-interchange.json'
    interchange.write_text(json.dumps({'traces': [
        {'name': name, 'steps': [
            {'action': {k: state[k] for k in ('op', 'x', 'y', 'event')}, 'expected': state}
            for state in states]}
        for name, states in (('seed17', read_states(trace)), ('journey', directed))]}))
    for mode in ('none', 'speed'):
        binary = run / ('nodetto-' + mode)
        replay = run / ('page-replay-' + mode)
        stage('mise', 'exec', '--', 'odin', 'build', 'odin/cmd/nodetto', '-o:' + mode, '-out:' + str(binary))
        stage('mise', 'exec', '--', 'odin', 'test', 'tests/odin/page', '-o:' + mode, '-out:' + str(run / ('page-tests-' + mode)))
        stage('mise', 'exec', '--', 'odin', 'build', 'tests/odin/page/replay', '-o:' + mode, '-define:NODETTO_DOCUMENT_PROBE=true', '-out:' + str(replay))
        stage(str(replay), str(interchange))
        stage('python3', '-B', 'tests/odin/page/wrong_id.py', str(replay), str(interchange), str(evidence / ('wrong-id-' + mode)))
        # Mandatory drivers must be present and complete successfully for each build.
        stage('python3', '-B', 'tests/odin/page/journey.py', str(binary), str(run / ('journey-' + mode)), str(evidence / ('journey-' + mode)), timeout=600)
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, ValueError, KeyError, RuntimeError, subprocess.SubprocessError) as exc:
        print(f'page gate failed: {exc}', file=sys.stderr, flush=True)
        sys.exit(1)
