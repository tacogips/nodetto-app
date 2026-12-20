"""Foreground logic verification with retained, per-run evidence."""
import importlib.util
import os
import re
from pathlib import Path
import shlex
import subprocess
import sys
import tempfile
import traceback

ROOT = Path(__file__).resolve().parents[2]
RAVEN = ROOT / '.raven' / 'raven'


def load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'tests/odin/replay' / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main():
    os.chdir(ROOT)
    try:
        result = subprocess.run([str(RAVEN), 'home'], text=True, capture_output=True)
    except OSError as exc:
        print(f'raven home failed: {exc}', file=sys.stderr)
        return 1
    if result.returncode:
        print(f'raven home failed ({result.returncode}): {result.stderr}', file=sys.stderr)
        return 1
    try:
        if not result.stdout.strip():
            raise ValueError('Raven home returned an empty path')
        home = Path(result.stdout.strip()).resolve(strict=True)
        checkout_home = (ROOT / '.raven').resolve(strict=True)
        if not home.is_dir() or not os.path.samefile(home, checkout_home):
            raise ValueError('Raven home does not identify checkout .raven')
        run = Path(tempfile.mkdtemp(prefix='logic.', dir=home))
        log = run / 'verification.log'
        log.write_text(
            f'Command: .raven/raven home\nExit status: 0\n'
            f'Raven home identity: checkout .raven\nResolved run destination: {run.resolve()}\n',
            encoding='utf-8',
        )
        (run / 'lean-odin').symlink_to(ROOT / 'vendor/gekko/vendor/raven/lean-odin', target_is_directory=True)
        scratch = run / 'tmp'
        scratch.mkdir()
    except (OSError, ValueError, KeyboardInterrupt) as exc:
        if 'log' in locals():
            try:
                with log.open('a', encoding='utf-8') as evidence:
                    evidence.write(f'Setup failed: {exc}\nOverall exit status: 1\n')
                print(f'Evidence: .raven/{run.name}/verification.log', file=sys.stderr)
            except OSError:
                print(f'Logic verification exit status: 1; evidence: .raven/{run.name}/verification.log', file=sys.stderr)
        print(f'logic verification setup failed: {exc}', file=sys.stderr)
        return 1
    status = 1
    try:
        with log.open('a', encoding='utf-8') as evidence:
            original_run = subprocess.run

            def recorded(command, *args, **kwargs):
                kwargs.setdefault('env', env)
                evidence.write('Command: ' + shlex.join(map(str, command)) + '\n')
                evidence.flush()
                if not kwargs.get('capture_output') and 'stdout' not in kwargs:
                    kwargs['stdout'] = evidence
                    kwargs['stderr'] = subprocess.STDOUT
                try:
                    # Record nonzero exits even for callers using check=True.
                    check = kwargs.pop('check', False)
                    result = original_run(command, *args, **kwargs)
                    for name in ('stdout', 'stderr'):
                        output = getattr(result, name, None)
                        if isinstance(output, bytes):
                            output = output.decode(errors='replace')
                        if isinstance(output, str):
                            evidence.write(f'{name}:\n{output}\n')
                    evidence.write(f'Exit status: {result.returncode}\n')
                    evidence.flush()
                    if check and result.returncode:
                        raise subprocess.CalledProcessError(result.returncode, command)
                    return result
                except KeyboardInterrupt:
                    evidence.write('Command interrupted\nExit status: interrupted\n')
                    evidence.flush()
                    raise
                except OSError as exc:
                    evidence.write(f'Spawn failed: {exc}\nExit status: unavailable\n')
                    evidence.flush()
                    raise

            env = os.environ.copy()
            env.update({key: str(scratch) for key in ('TMPDIR', 'TMP', 'TEMP')})
            env.update(RAVEN_LEAN_SRC=str(ROOT), RAVEN_LEAN_OLEAN=str(run / 'olean'), RAVEN_LEAN_OUT=str(run / 'lean-out'))

            def command(args, **kwargs):
                recorded(args, check=True, env=env, **kwargs)

            try:
                command(['.raven/raven', 'quint', 'check', 'tests/odin/model/Diagram.qnt'])
                command(['.raven/raven', 'quint', 'check-codegen',
                         'tests/odin/replay/typed/raven.model.json'])
                for module in ('test_controls.py', 'test_corpus.py', 'test_verify_logic.py'):
                    result = recorded([sys.executable, '-B', '-m', 'unittest', 'discover', '-s',
                                       'tests/odin/replay', '-p', module], check=True, env=env,
                                      capture_output=True, text=True)
                    if not re.search(r'Ran [1-9][0-9]* tests?', result.stderr) or not re.search(r'^OK$', result.stderr, re.M):
                        raise RuntimeError(f'empty or incomplete replay suite: {module}')
                result = recorded(['odin', 'test', 'tests/odin/replay', '-out:' + str(run / 'replay-tests')],
                                  check=True, env=env, capture_output=True, text=True)
                if not re.search(r'Finished [1-9][0-9]* tests?\b', result.stdout + result.stderr):
                    raise RuntimeError('empty or incomplete Odin replay suite')
                for proof in ('tests/odin/proofs/Verified.lean', 'tests/odin/history_regression/spec/Capacity.lean'):
                    command([str(RAVEN), 'lean', 'prove', str(ROOT / proof)], cwd=run)
                corpus = load('corpus')
                controls = load('controls')
                for mode in ('none', 'speed'):
                    binary = run / ('replay-' + mode)
                    command(['odin', 'build', 'tests/odin/replay', '-vet', '-o:' + mode, '-out:' + str(binary)])
                # Record subprocesses initiated by the corpus and controls too.
                subprocess.run = recorded
                try:
                    directed, random = corpus.generate(run / 'corpus')
                    fixtures = directed + random
                    if (len(directed) != len(corpus.CHECKPOINTS) or len(random) < 100
                            or 'edgeSelectionContractTest' not in corpus.CHECKPOINTS
                            or not any(path.name.startswith('directed_edgeSelectionContractTest_')
                                       for path, _ in directed)
                            or 'arbitraryZoomDragTest' not in corpus.CHECKPOINTS
                            or 'wideCameraHalfTest' not in corpus.CHECKPOINTS
                            or not any(path.name.startswith('directed_arbitraryZoomDragTest_')
                                       for path, _ in directed)
                            or not any(path.name.startswith('directed_wideCameraHalfTest_')
                                       for path, _ in directed)):
                        raise RuntimeError('incomplete corpus')
                    for mode in ('none', 'speed'):
                        binary = run / ('replay-' + mode)
                        for fixture, expected_count in fixtures:
                            command([str(binary), str(expected_count), str(fixture)])
                        controls.run_controls(binary, fixtures, run / ('controls-' + mode))
                        for fixture, expected_count in fixtures:
                            command([str(binary), str(expected_count), str(fixture)])
                finally:
                    subprocess.run = original_run
                command([sys.executable, '-B', 'tests/odin/history_regression/check.py'])
                status = 0
            except (Exception, KeyboardInterrupt):
                traceback.print_exc(file=evidence)
            if status == 0:
                import shutil
                try:
                    shutil.rmtree(scratch)
                except (OSError, KeyboardInterrupt):
                    status = 1
                    evidence.write('Scratch cleanup failed:\n')
                    traceback.print_exc(file=evidence)
            evidence.write(f'Overall exit status: {status}\n')
    except (OSError, KeyboardInterrupt) as exc:
        try:
            with log.open('a', encoding='utf-8') as evidence:
                evidence.write('Verification interrupted or evidence failed.\nOverall exit status: 1\n')
        except OSError:
            pass
        print(f'logic verification evidence failed: {exc}; exit status: 1; evidence: .raven/{run.name}/verification.log', file=sys.stderr)
        return 1
    print(f'Logic verification exit status: {status}; evidence: .raven/{run.name}/verification.log', file=sys.stderr)
    return status


if __name__ == '__main__':
    sys.exit(main())
