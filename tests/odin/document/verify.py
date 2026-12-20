#!/usr/bin/env python3
"""Run the document gate with complete, retained foreground evidence."""
import os
from pathlib import Path
import subprocess
import sys
import uuid

ROOT = Path(__file__).resolve().parents[3]


def main():
    if len(sys.argv) == 1:
        home = subprocess.run([str(ROOT / '.raven/raven'), 'home'], cwd=ROOT,
                              capture_output=True, text=True, check=True).stdout.strip()
        if Path(home).resolve(strict=True) != (ROOT / '.raven').resolve(strict=True):
            raise RuntimeError('Raven home mismatch')
        evidence = ROOT / '.raven' / ('document-gate-' + uuid.uuid4().hex)
        evidence.mkdir()
        log = evidence / 'verification.log'
        command = [str(ROOT / '.raven/raven'), 'builds', 'run', '--',
                   'python3', '-B', 'tests/odin/document/verify.py', '--run']
        with log.open('w', buffering=1) as out:
            out.write(f'Command: {command!r}\n')
            result = subprocess.run(command, cwd=ROOT, stdout=out, stderr=subprocess.STDOUT,
                                    env={**os.environ, 'RAVEN_KEEP_TEST_SCRATCH': '1'})
            out.write(f'Overall exit status: {result.returncode}\nComplete log: {log}\n')
        print(f'Document exit status: {result.returncode}; complete log: {log}', flush=True)
        return result.returncode
    if sys.argv[1:] != ['--run']:
        raise ValueError('unexpected arguments')
    run = Path(os.environ['RAVEN_RUN_DIR']).resolve(strict=True)
    if not run.is_relative_to((ROOT / '.raven').resolve(strict=True)):
        raise ValueError('run directory outside Raven home')
    env = os.environ.copy()
    env.update(RAVEN_LEAN_SRC=str(ROOT), RAVEN_LEAN_OLEAN=str(run / 'olean'),
               RAVEN_LEAN_OUT=str(run / 'lean-out'))

    def stage(*args):
        print(f'Command: {args!r}', flush=True)
        result = subprocess.run(args, cwd=ROOT, env=env)
        print(f'Exit status: {result.returncode}', flush=True)
        if result.returncode:
            raise RuntimeError(f'gate stage failed: {args[0]}')

    stage('mise', 'exec', '--', str(ROOT / '.raven/raven'), 'lean', 'prove', str(ROOT / 'tests/odin/document/Commit.lean'))
    stage('mise', 'exec', '--', str(ROOT / '.raven/raven'), 'quint', 'check', 'tests/odin/document/Move.qnt')
    binaries = []
    for mode in ('none', 'speed'):
        binary = run / ('nodetto-' + mode)
        probe = run / ('nodetto-probe-' + mode)
        for target, extra in ((binary, ()), (probe, ('-define:NODETTO_DOCUMENT_PROBE=true',))):
            stage('mise', 'exec', '--', 'odin', 'build', 'odin/cmd/nodetto', '-o:' + mode,
                  '-out:' + str(target), *extra)
        stage('mise', 'exec', '--', 'odin', 'test', 'odin/document', '-o:' + mode,
              '-out:' + str(run / ('document-tests-' + mode)))
        race = run / ('race-' + mode)
        race.mkdir()
        stage('mise', 'exec', '--', 'python3', '-B', 'tests/odin/document/race.py', str(probe), str(race), str(binary))
        binaries.append(str(binary))
    stage('mise', 'exec', '--', 'python3', '-B', 'tests/odin/document/external.py', *binaries)
    stage('mise', 'exec', '--', 'python3', '-B', 'tests/odin/document/mutation.py')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as exc:
        print(f'document gate failed: {exc}', file=sys.stderr, flush=True)
        sys.exit(1)
