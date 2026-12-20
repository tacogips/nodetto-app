"""Check that the native transition tests detect a disabled no-op guard.

Run inside a Raven-owned build directory (RAVEN_RUN_DIR). The copied tree is
retained with its compiler outputs so failures can be inspected.
"""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import trace as document_trace
from verify import validate_evidence

ROOT = Path(__file__).resolve().parents[3]
GUARD = 'if !plan.changed {return {.Unchanged, .Unchanged}}'
CANDIDATE = 'document.candidate_move(&chosen.doc, page, node, {f64(x), f64(y)})'
SAVE = 'result := document.source_save(chosen, plan, &candidate, dest, name)'
STRAY = '''result := document.source_save(chosen, plan, &candidate, dest, name)
 if result == .Publish_Failed && separate && eligible {
  target := strings.clone_to_cstring(name)
  fd := posix.openat(chosen.parent, target, {.CREAT, .EXCL, .WRONLY, .CLOEXEC}, posix.mode_t{.IRUSR, .IWUSR})
  delete(target)
  if fd < 0 {return false}
  _ = posix.close(fd)
 }'''


def run_test(tree, output):
    return subprocess.run(
        ['odin', 'test', 'tests/odin/document', '-vet', f'-out:{output}'],
        cwd=tree, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
    )


def main():
    if len(sys.argv) != 2:
        raise ValueError('expected evidence directory')
    evidence = validate_evidence(sys.argv[1])
    run_dir = Path(os.environ['RAVEN_RUN_DIR']).resolve(strict=True)
    raven = (ROOT / '.raven').resolve(strict=True)
    if not run_dir.is_relative_to(raven) or run_dir == raven:
        raise ValueError('RAVEN_RUN_DIR must be inside Raven home')
    tree = run_dir / 'document-mutation'
    tree.mkdir()
    for path in ('odin/document', 'vendor/emaki/odin/diagram',
                 'vendor/emaki/odin/diagram_edit', 'vendor/emaki/odin/diagram_svg',
                 'tests/odin/document',
                 'vendor/gekko/vendor/raven/quint-odin'):
        shutil.copytree(ROOT / path, tree / path)
    trace_dir = run_dir / 'document-traces'
    document_trace.generate(trace_dir)
    interchange = trace_dir / 'interchange.json'
    source = tree / 'odin/document/document.odin'
    pristine = source.read_text(encoding='utf-8')
    if pristine.count(GUARD) != 1:
        raise ValueError('expected exactly one no-op guard')
    replay_source = tree / 'tests/odin/document/replay/disk.odin'
    replay_pristine = replay_source.read_text(encoding='utf-8')
    if replay_pristine.count(CANDIDATE) != 1:
        raise ValueError('expected exactly one candidate coordinate call')
    if replay_pristine.count(SAVE) != 1:
        raise ValueError('expected exactly one production save call')
    for name in ('baseline', 'mutant', 'candidate', 'stray', 'pristine'):
        source.write_text(pristine.replace(GUARD, 'if false {return {.Unchanged, .Unchanged}}')
                          if name == 'mutant' else pristine, encoding='utf-8')
        replay_source.write_text(replay_pristine.replace(SAVE, STRAY) if name == 'stray' else replay_pristine.replace(CANDIDATE,
            'document.candidate_move(&chosen.doc, page, node, {f64(x + 1), f64(y)})')
            if name == 'candidate' else replay_pristine, encoding='utf-8')
        result = run_test(tree, run_dir / ('document-' + name))
        with (evidence / ('document-' + name + '.log')).open('x', encoding='utf-8') as log:
            log.write(result.stdout + f'\nexit status: {result.returncode}\n')
        print(f'{name}: exit {result.returncode}; log {evidence / ("document-" + name + ".log")}', flush=True)
        if name == 'mutant':
            if result.returncode == 0 or 'first_writer_transitions' not in result.stdout:
                raise RuntimeError('mutation did not fail at the no-op witness')
        elif result.returncode != 0 or not any(marker in result.stdout for marker in ('All tests were successful', 'The test was successful')):
            raise RuntimeError(f'{name} test failed or did not complete')

        executable = run_dir / ('document-replay-' + name)
        build = subprocess.run(
            ['odin', 'build', 'tests/odin/document/replay', '-vet',
             '-define:NODETTO_DOCUMENT_PROBE=true', f'-out:{executable}'],
            cwd=tree, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        )
        build_log = evidence / ('document-replay-' + name + '-build.log')
        with build_log.open('x', encoding='utf-8') as log:
            log.write(build.stdout + f'\nexit status: {build.returncode}\n')
        print(f'{name} replay build: exit {build.returncode}; log {build_log}', flush=True)
        if build.returncode:
            raise RuntimeError(f'{name} replay compilation failed')
        replay = subprocess.run([str(executable), str(interchange)], cwd=tree,
                                text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        replay_log = evidence / ('document-replay-' + name + '.log')
        with replay_log.open('x', encoding='utf-8') as log:
            log.write(replay.stdout + f'\nexit status: {replay.returncode}\n')
        print(f'{name} replay: exit {replay.returncode}; log {replay_log}', flush=True)
        if name == 'mutant':
            if replay.returncode == 0 or 'firstWriterTest step 3: mismatch version: expected 1, actual 2' not in replay.stdout:
                raise RuntimeError('mutant replay did not fail at the repeated move')
        elif name == 'candidate':
            if replay.returncode == 0 or 'firstWriterTest step 1: mismatch saved.ax: expected 20, actual 21' not in replay.stdout:
                raise RuntimeError('candidate mutation did not produce the expected coordinate mismatch')
        elif name == 'stray':
            if replay.returncode == 0 or 'disk action failed' not in replay.stdout:
                raise RuntimeError('stray destination mutation was not detected')
        elif replay.returncode != 0 or 'Replayed ' not in replay.stdout:
            raise RuntimeError(f'{name} replay failed')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, RuntimeError) as exc:
        print(exc, file=sys.stderr)
        sys.exit(1)
