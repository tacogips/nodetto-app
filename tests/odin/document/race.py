"""Deterministic cross-process document publication races.

Usage: race.py PROBE_BINARY FRESH_MANAGED_DIRECTORY [NONPROBE_BINARY]
"""
import os
from pathlib import Path
import select
import subprocess
import sys
import time

from external import DATA

TIMEOUT = 15


def start(binary, path, node, x, y, probe):
    env = os.environ.copy()
    env['NODETTO_DOCUMENT_PROBE'] = probe
    return subprocess.Popen(
        [str(binary), 'move', str(path), 'p', node, str(x), str(y)],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        env=env, bufsize=0,
    )


def barrier(process, token, deadline):
    remaining = deadline - time.monotonic()
    if remaining <= 0 or not select.select([process.stderr], [], [], remaining)[0]:
        raise AssertionError(f'timed out waiting for {token!r}')
    actual = os.read(process.stderr.fileno(), 1)
    assert actual == token, (token, actual)


def release(process):
    process.stdin.write(b'X')
    process.stdin.flush()


def finish(process, deadline):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise AssertionError('deadline expired')
    stdout, stderr = process.communicate(timeout=remaining)
    return process.returncode, stdout, stderr


def stale(result):
    code, stdout, stderr = result
    assert code != 0 and stdout == b'' and b'stale' in stderr.lower(), result


def fault_cases(binary, directory, inert=False):
    expected = DATA.replace(b'"y":2,"unknown"', b'"y":12,"unknown"').replace(
        b'"x":1,"width"', b'"x":11,"width"')
    for mode in ('short_write', 'partial_write_fail', 'fail_publish',
                 'postcommit_recheck_fail'):
        for separate in (False, True):
            case = directory / (('inert-' if inert else 'probe-') + mode +
                                ('-distinct' if separate else '-in-place'))
            case.mkdir()
            source = case / 'source.jsonl'
            destination = case / 'destination.jsonl' if separate else source
            source.write_bytes(DATA)
            env = os.environ.copy()
            env['NODETTO_DOCUMENT_PROBE'] = mode
            command = [str(binary), 'move', str(source), 'p', 'a', '11', '12']
            if separate:
                command.append(str(destination))
            result = subprocess.run(command, capture_output=True, env=env, timeout=TIMEOUT)
            committed = inert or mode in ('short_write', 'postcommit_recheck_fail')
            success = inert or mode == 'short_write'
            if success:
                assert (result.returncode, result.stdout, result.stderr) == (
                    0, b'{"changed":true}\n', b''), (mode, separate, result)
            else:
                assert result.returncode != 0 and not result.stdout and result.stderr, (mode, separate, result)
            assert source.read_bytes() == (expected if committed and not separate else DATA)
            if committed:
                assert destination.read_bytes() == expected
            elif separate:
                assert not destination.exists()
            assert {p.name for p in case.iterdir()} == (
                {'source.jsonl', 'destination.jsonl'} if separate and committed
                else {'source.jsonl'}), (mode, separate, list(case.iterdir()))


def exercise(binary, directory):
    source = directory / 'source.jsonl'
    alias = directory / 'alias'
    alias.symlink_to(directory, target_is_directory=True)
    processes = []
    deadline = time.monotonic() + TIMEOUT
    try:
        source.write_bytes(DATA)
        owner = start(binary, source, 'a', 11, 12, 'owner')
        processes.append(owner)
        contender = start(binary, alias / source.name, 'b', 13, 14, 'contender')
        processes.append(contender)
        barrier(owner, b'P', deadline)
        barrier(contender, b'P', deadline)
        release(owner)
        barrier(owner, b'A', deadline)
        release(contender)
        barrier(contender, b'B', deadline)  # nonblocking flock reported would-block
        release(contender)
        release(owner)
        winner = finish(owner, deadline)
        loser = finish(contender, deadline)
        assert winner == (0, b'{"changed":true}\n', b''), winner
        stale(loser)
        expected = DATA.replace(b'"y":2,"unknown"', b'"y":12,"unknown"').replace(
            b'"x":1,"width"', b'"x":11,"width"')
        assert source.read_bytes() == expected

        # Change bytes without changing length after the child has loaded its snapshot.
        source.write_bytes(DATA)
        child = start(binary, source, 'a', 11, 12, 'owner')
        processes.append(child)
        barrier(child, b'P', deadline)
        external = DATA.replace(b'"x":5,"y":6', b'"x":8,"y":6')
        assert len(external) == len(DATA) and external != DATA
        source.write_bytes(external)
        release(child)
        barrier(child, b'A', deadline)
        release(child)
        stale(finish(child, deadline))
        assert source.read_bytes() == external

        # Replacing the directory entry must also preserve the replacement bytes.
        source.write_bytes(DATA)
        child = start(binary, alias / source.name, 'b', 13, 14, 'owner')
        processes.append(child)
        barrier(child, b'P', deadline)
        replacement = directory / 'replacement.jsonl'
        replacement.write_bytes(external)
        os.replace(replacement, source)
        release(child)
        barrier(child, b'A', deadline)
        release(child)
        stale(finish(child, deadline))
        assert source.read_bytes() == external
    finally:
        for process in processes:
            if process.poll() is None:
                process.kill()
            process.communicate()


def main():
    if len(sys.argv) not in (3, 4):
        raise SystemExit('usage: race.py PROBE_BINARY FRESH_MANAGED_DIRECTORY [NONPROBE_BINARY]')
    binary = Path(sys.argv[1]).resolve(strict=True)
    directory = Path(sys.argv[2]).resolve(strict=True)
    if not directory.is_dir() or any(directory.iterdir()):
        raise ValueError('work directory must be an empty directory')
    exercise(binary, directory)
    fault_cases(binary, directory)
    if len(sys.argv) == 4:
        fault_cases(Path(sys.argv[3]).resolve(strict=True), directory, inert=True)
    print('document races passed', flush=True)


if __name__ == '__main__':
    main()
