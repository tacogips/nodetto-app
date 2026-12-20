#!/usr/bin/env python3
"""Exercise loaded pages through the native window and its frame probe."""
import ctypes
import ctypes.util
import json
import plistlib
import time
import os
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[3]


def record(**fields):
    return json.dumps(fields, separators=(',', ':'))


def node(identity, page, x, y, width, height):
    return record(kind='element', id=identity, page=page, type='shape.geo',
                  semantic={'geo': 'rect'}, visual={'x': x, 'y': y, 'width': width, 'height': height})


def edge(identity, page, source, target):
    return record(kind='element', id=identity, page=page, type='edge.generic',
                  semantic={'from': source, 'to': target})


def invoke(command, log_dir, name, env=None, timeout=30):
    try:
        result = subprocess.run(command, cwd=ROOT, env=env, capture_output=True, timeout=timeout)
    except subprocess.TimeoutExpired as exc:
        (log_dir / (name + '.log')).write_bytes((exc.stdout or b'') + (exc.stderr or b'') + b'\nexit status: timeout\n')
        raise RuntimeError(f'{name} timed out') from exc
    log = log_dir / (name + '.log')
    log.write_bytes(b'command: ' + repr(command).encode() + b'\nstdout:\n' + result.stdout +
                    b'\nstderr:\n' + result.stderr + f'\nexit status: {result.returncode}\n'.encode())
    print(f'{name}: exit {result.returncode}; complete log: {log}', flush=True)
    return result


def owned_windows(pid):
    cg = ctypes.CDLL(ctypes.util.find_library('CoreGraphics'))
    cf = ctypes.CDLL(ctypes.util.find_library('CoreFoundation'))
    cg.CGWindowListCopyWindowInfo.argtypes = [ctypes.c_uint32, ctypes.c_uint32]
    cg.CGWindowListCopyWindowInfo.restype = ctypes.c_void_p
    cf.CFPropertyListCreateData.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int, ctypes.c_ulong, ctypes.c_void_p]
    cf.CFPropertyListCreateData.restype = ctypes.c_void_p
    cf.CFDataGetLength.argtypes = [ctypes.c_void_p]
    cf.CFDataGetLength.restype = ctypes.c_long
    cf.CFDataGetBytePtr.argtypes = [ctypes.c_void_p]
    cf.CFDataGetBytePtr.restype = ctypes.c_void_p
    cf.CFRelease.argtypes = [ctypes.c_void_p]
    windows = cg.CGWindowListCopyWindowInfo(1, 0)
    if not windows:
        raise RuntimeError('CoreGraphics window enumeration failed')
    try:
        data = cf.CFPropertyListCreateData(None, windows, 100, 0, None)
        if not data:
            raise RuntimeError('CoreGraphics window serialization failed')
        try:
            entries = plistlib.loads(ctypes.string_at(cf.CFDataGetBytePtr(data), cf.CFDataGetLength(data)))
        finally:
            cf.CFRelease(data)
    finally:
        cf.CFRelease(windows)
    return [w for w in entries if w.get('kCGWindowOwnerPID') == pid and w.get('kCGWindowLayer') == 0]


def public_open(binary, path, page, directory, name):
    command = [str(binary), 'open', str(path)] + ([] if page is None else ['--page', page])
    env = {**os.environ, 'NODETTO_NONACTIVATING': '1', 'NODETTO_PUBLIC_PREVIEW': '1'}
    env.pop('NODETTO_PAGE_PROBE', None)
    before = path.read_bytes()
    result = invoke(command, directory, name, env)
    pattern = re.compile(r'^page preview: page: (\S+) nodes: (\d+) connectors: (\d+) draws: (\d+) width: ([\d.]+) height: ([\d.]+) pixel width: (\d+) pixel height: (\d+) scale: ([\d.]+) submitted: (\d+) completed: (\d+) closed: true$')
    match = pattern.fullmatch(result.stdout.decode().strip())
    if result.returncode or result.stderr or not match or path.read_bytes() != before:
        raise RuntimeError(f'{name}: public preview did not close normally')
    values = match.groups()
    if any(float(v) <= 0 for v in values[3:]) or values[-1] != values[-2]:
        raise RuntimeError(f'{name}: incomplete presentation')
    return values[:3]


def main():
    if len(sys.argv) != 4:
        raise ValueError('usage: journey.py PUBLIC_BINARY RUN_DIRECTORY LOG_DIRECTORY')
    binary = Path(sys.argv[1]).resolve(strict=True)
    directory = Path(sys.argv[2]).resolve()
    if not directory.is_relative_to((ROOT / '.raven').resolve(strict=True)):
        raise ValueError('journey directory must be inside Raven home')
    directory.mkdir()
    log_dir = Path(sys.argv[3]).resolve()
    if not log_dir.is_relative_to((ROOT / '.raven').resolve(strict=True)):
        raise ValueError('log directory must be inside Raven home')
    log_dir.mkdir(mode=0o700)
    mode = binary.name.removeprefix('nodetto-')
    if mode not in ('none', 'speed'):
        raise ValueError('unexpected binary mode')
    probe = directory / 'nodetto-probe'
    build = invoke(['mise', 'exec', '--', 'odin', 'build', 'odin/cmd/nodetto', '-o:' + mode,
                    '-define:NODETTO_PAGE_PROBE=true', '-define:NODETTO_DOCUMENT_PROBE=true', '-out:' + str(probe)], log_dir, 'build', timeout=300)
    if build.returncode:
        raise RuntimeError('probe build failed')
    header = record(kind='document', schemaVersion=1, id='d')
    p = record(kind='page', id='p', name='Page', pageKind='freeform')
    q = record(kind='page', id='q', name='Other', pageKind='freeform')
    a = node('a', 'p', 20, 20, 80, 40)
    b = node('b', 'p', 40, 30, 120, 70)
    c = node('c', 'q', 10, 10, 35, 25)
    fixtures = {
        'empty': [header, p],
        'single': [header, p, a],
        'option-page': [header, p, record(kind='page', id='--details', name='Details', pageKind='freeform'),
                        a, node('detail', '--details', 10, 10, 35, 25)],
        'larger': [header, p, q, a, b, c, edge('e', 'p', 'a', 'b'),
                   record(kind='element', id='opaque', page='p', type='future', data={'v': 42})],
        'connector': [header, p, node('a', 'p', 20, 40, 80, 40),
                      node('b', 'p', 300, 40, 80, 40), edge('e', 'p', 'a', 'b')],
        'dense': [header, p, node('a', 'p', 10, 10, 10, 10),
                  node('b', 'p', 700, 450, 10, 10)] +
                 [edge('e' + str(i), 'p', 'a', 'b') for i in range(40)],
        'invalid': [header, p, '{invalid'],
    }
    paths = {}
    for name, lines in fixtures.items():
        paths[name] = directory / (name + '.jsonl')
        paths[name].write_text('\n'.join(lines) + '\n', encoding='utf-8')
    default_size = public_open(binary, paths['larger'], None, log_dir, 'public-default')
    explicit_size = public_open(binary, paths['larger'], 'q', log_dir, 'public-explicit')
    if default_size != ('p', '2', '1') or explicit_size != ('q', '1', '0'):
        raise RuntimeError('public opening presented incorrect page contents')
    env = {**os.environ, 'NODETTO_PAGE_PROBE': 'frame'}
    pattern = re.compile(r'^page probe: page: (\S+) nodes: (\d+) connectors: (\d+) draws: (\d+) width: ([\d.]+) height: ([\d.]+) pixel width: (\d+) pixel height: (\d+) scale: ([\d.]+) submitted: (\d+) completed: (\d+)\s*$')
    default_before = paths['larger'].read_bytes()
    default_frame = invoke([str(probe), 'open', str(paths['larger'])], log_dir,
                           'frame-default-page', env)
    default_match = pattern.fullmatch(default_frame.stdout.decode().strip())
    if (paths['larger'].read_bytes() != default_before or
            default_frame.returncode or default_frame.stderr or not default_match or
            default_match.groups()[:3] != ('p', '2', '1') or
            int(default_match.group(10)) <= 0 or default_match.group(10) != default_match.group(11)):
        raise RuntimeError('default opening did not render the first page in a completed frame')
    for name, page, nodes, edges in [('empty', 'p', 0, 0), ('single', 'p', 1, 0),
                                      ('larger', 'p', 2, 1), ('larger', 'q', 1, 0),
                                      ('option-page', '--details', 1, 0),
                                      ]:
        before = paths[name].read_bytes()
        result = invoke([str(probe), 'open', str(paths[name]), '--page', page], log_dir, name + '-' + page, env)
        if paths[name].read_bytes() != before:
            raise RuntimeError(f'{name}: frame probe modified its input')
        match = pattern.fullmatch(result.stdout.decode().strip())
        if result.returncode or result.stderr or not match:
            raise RuntimeError(f'{name} page {page}: missing successful frame observation')
        values = match.groups()
        if values[0] != page or tuple(map(int, values[1:3])) != (nodes, edges) or any(float(v) <= 0 for v in values[3:]):
            raise RuntimeError(f'{name}: incorrect frame observation: {values}')
        if int(values[-1]) != int(values[-2]):
            raise RuntimeError(f'{name}: incomplete GPU work')
    dense = invoke([str(probe), 'open', str(paths['dense']), '--page', 'p'], log_dir,
                   'dense', {**env, 'NODETTO_PAGE_PROBE': 'dense'})
    lines = dense.stdout.decode().splitlines()
    observed = {}
    for line in lines:
        match = re.fullmatch(r'page dense edge: (\S+) quads: (\d+)', line)
        if match:
            observed[match[1]] = int(match[2])
    totals = [int(m[1]) for line in lines if (m := re.fullmatch(r'page dense quads: (\d+)', line))]
    frames = [m.groups() for line in lines if (m := pattern.fullmatch(line))]
    if (dense.returncode or dense.stderr or set(observed) != {'e' + str(i) for i in range(40)}
            or any(count <= 0 for count in observed.values()) or len(totals) != 1
            or totals[0] <= 8198 or sum(observed.values()) != totals[0] or len(frames) != 1
            or frames[0][-1] != frames[0][-2] or int(frames[0][-1]) <= 0):
        raise RuntimeError('dense page did not deliver all edges and more than 8198 quads in a completed frame')
    resize = [m.groups() for line in lines if (m := re.fullmatch(
        r'page dense resize: initial quads: (\d+) initial pixels: (\d+) (\d+) resized pixels: (\d+) (\d+) completed: (\d+) previous: (\d+)', line))]
    picks = [line for line in lines if line.startswith('page dense resized pick: e39 point:')]
    if (len(resize) != 1 or len(picks) != 1 or int(resize[0][0]) <= 8198
            or resize[0][1:3] == resize[0][3:5] or int(resize[0][5]) <= int(resize[0][6])):
        raise RuntimeError('dense page did not complete and pick a resized frame')
    # Connector selection uses native dispatched input after pan and zoom.
    connector_before = paths['connector'].read_bytes()
    connector = invoke([str(probe), 'open', str(paths['connector']), '--page', 'p'],
                       log_dir, 'connector-selection', {**env, 'NODETTO_PAGE_PROBE': 'connector'})
    if (connector.returncode or connector.stderr or
            b'page connector selection: middle miss node precedence' not in connector.stdout or
            paths['connector'].read_bytes() != connector_before):
        raise RuntimeError('connector selection journey failed')
    before = paths['larger'].read_bytes()
    interaction_env = {**env, 'NODETTO_PAGE_PROBE': 'interaction', 'NODETTO_HISTORY_LIMIT': '1000'}
    result = invoke([str(probe), 'open', str(paths['larger']), '--page', 'p'],
                    log_dir, 'interaction', interaction_env)
    lines = result.stdout.decode().strip().splitlines()
    interaction = re.fullmatch(
        r'page interaction: selected: (\S+) preview endpoint: ([\d.]+) ([\d.]+) '
        r'undo redo cursor: (\d+) blur cancelled: (true|false)', lines[0] if lines else '')
    frame = pattern.fullmatch(lines[1]) if len(lines) == 2 else None
    if result.returncode or result.stderr or not interaction or not frame:
        raise RuntimeError('drag and undo/redo journey did not complete')
    selected, x, y, cursor, cancelled = interaction.groups()
    if (selected, float(x), float(y), int(cursor), cancelled) != ('b', 120, 80, 1, 'true'):
        raise RuntimeError('incorrect drag preview, history, or blur observation')
    values = frame.groups()
    if int(values[-2]) <= 0 or values[-2] != values[-1]:
        raise RuntimeError('interaction frame did not complete')
    if paths['larger'].read_bytes() != before:
        raise RuntimeError('interaction probe modified its input')
    # Save through the native key handler and verify exact preserved records.
    save_path = directory / 'save.jsonl'
    save_path.write_bytes(before)
    save_env = {**env, 'NODETTO_PAGE_PROBE': 'save', 'NODETTO_HISTORY_LIMIT': '1000'}
    result = invoke([str(probe), 'open', str(save_path), '--page', 'p'], log_dir, 'save', save_env)
    expected = before.replace(b'"x":40,"y":30', b'"x":60,"y":45', 1)
    if (result.returncode or result.stderr != b'Nodetto: Saved\nNodetto: No changes\n' or
            b'page save: saved and unchanged' not in result.stdout or save_path.read_bytes() != expected):
        raise RuntimeError('save did not preserve the exact expected document')
    reopened = invoke([str(probe), 'open', str(save_path), '--page', 'p'], log_dir, 'save-reopen', env)
    reopened_frame = pattern.fullmatch(reopened.stdout.decode().strip())
    if (reopened.returncode or reopened.stderr or not reopened_frame or
            reopened_frame.groups()[:3] != ('p', '2', '1') or save_path.read_bytes() != expected):
        raise RuntimeError('saved document did not reopen unchanged')
    failure_path = directory / 'save-failure.jsonl'
    failure_path.write_bytes(before)
    failure_env = {**save_env, 'NODETTO_DOCUMENT_PROBE': 'fail_publish'}
    failure = invoke([str(probe), 'open', str(failure_path), '--page', 'p'], log_dir, 'save-failure', failure_env)
    if (failure.returncode or failure.stderr != b'Nodetto: Save failed\n' or
            b'page save: publication failure dirty and undoable' not in failure.stdout or
            failure_path.read_bytes() != before):
        raise RuntimeError('publication failure silently lost the edit or changed the source')

    conflict_parent = directory / 'conflict-parent'
    replacement_parent = directory / 'conflict-parent-replacement'
    conflict_parent.mkdir()
    replacement_parent.mkdir()
    conflict_path = conflict_parent / 'document.jsonl'
    replacement_path = replacement_parent / 'document.jsonl'
    conflict_path.write_bytes(before)
    replacement_bytes = ('\n'.join([header, p, c]) + '\n').encode()
    replacement_path.write_bytes(replacement_bytes)
    conflict_env = {**save_env, 'NODETTO_PAGE_CONFLICT': '1'}
    conflict = invoke([str(probe), 'open', str(conflict_path), '--page', 'p'],
                      log_dir, 'save-conflict', conflict_env)
    moved_path = directory / 'conflict-parent-aside' / 'document.jsonl'
    if (conflict.returncode or conflict.stderr != b'Nodetto: Save conflict: source changed\n' or
            b'page save: stale conflict dirty visible and undoable' not in conflict.stdout or
            moved_path.read_bytes() != before or conflict_path.read_bytes() != replacement_bytes):
        raise RuntimeError('stale conflict changed a file or lost the editable scene')

    drag_env = {**env, 'NODETTO_PAGE_PROBE': 'drag', 'NODETTO_HISTORY_LIMIT': '1000'}
    result = invoke([str(probe), 'open', str(paths['larger']), '--page', 'p'],
                    log_dir, 'drag', drag_env)
    if result.returncode or result.stderr or paths['larger'].read_bytes() != before:
        raise RuntimeError('native drag journey failed or modified its input')
    output = result.stdout.decode().splitlines()
    number = r'[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?'
    vector = rf'\[\s*({number})\s*,?\s+({number})\s*\]'

    def observation(expression):
        matches = [match for line in output if (match := re.fullmatch(expression, line))]
        if len(matches) != 1:
            raise RuntimeError(f'missing or repeated drag observation: {expression}')
        return matches[0].groups()

    selected, x, y, cursor = observation(rf'page drag preview: selected: (\S+) position: {vector} cursor: (\d+)')
    if selected != 'b' or (float(x), float(y), int(cursor)) != (190, 130, 0):
        raise RuntimeError('incorrect pressed selection or drag preview')
    edge_id, x1, y1, x2, y2 = observation(rf'page drag edge: (\S+) from: {vector} to: {vector}')
    if edge_id != 'e' or tuple(map(float, (x1, y1, x2, y2))) != (60, 40, 250, 165):
        raise RuntimeError('incorrect preview edge geometry')
    selected, x, y, old, new = observation(rf'page drag committed: selected: (\S+) position: {vector} cursor before: (\d+) after: (\d+)')
    if (selected, float(x), float(y), int(old), int(new)) != ('b', 190, 130, 0, 1):
        raise RuntimeError('incorrect committed drag position or history')
    for phase, position, cursor in [(6, (40, 30), 0), (7, (190, 130), 1), (9, (190, 130), 1)]:
        x, y, actual_cursor, submitted, completed = observation(
            rf'page probe document: phase: {phase} position: {vector} cursor: (\d+) submitted: (\d+) completed: (\d+)')
        if ((float(x), float(y)) != position or int(actual_cursor) != cursor or
                int(submitted) <= 0 or submitted != completed):
            raise RuntimeError(f'incorrect undo, redo, or focus cancellation at phase {phase}')
    previous = 0
    for phase in range(11):
        cursor, submitted, completed = observation(
            rf'page probe step: {phase} cursor: (\d+) submitted: (\d+) completed: (\d+)')
        if int(completed) <= previous or submitted != completed:
            raise RuntimeError(f'native frame did not complete at phase {phase}')
        previous = int(completed)
    ox, oy, ticks, width, height, pw, ph, scale = observation(
        rf'page drag: offset: {vector} ticks: (\d+) width: ({number}) height: ({number}) pixel width: (\d+) pixel height: (\d+) scale: ({number})')
    if ((float(ox), float(oy)) == (0, 0) or int(ticks) == 100 or int(ticks) <= 0 or
            any(float(v) <= 0 for v in (width, height, pw, ph, scale))):
        raise RuntimeError('drag journey did not reach a valid pan and non-unit zoom')
    # Save a separate copy after the same panned and zoomed native drag.
    transformed_path = directory / 'transformed-save.jsonl'
    transformed_path.write_bytes(before)
    transformed = invoke([str(probe), 'open', str(transformed_path), '--page', 'p'],
                         log_dir, 'transformed-save', {**env, 'NODETTO_PAGE_PROBE': 'transform-save',
                                                         'NODETTO_HISTORY_LIMIT': '1000'})
    if transformed.returncode or transformed.stderr != b'Nodetto: Saved\n':
        raise RuntimeError('transformed save failed')
    transformed_lines = transformed.stdout.decode().splitlines()
    def transformed_observation(expression):
        matches = [m for line in transformed_lines if (m := re.fullmatch(expression, line))]
        if len(matches) != 1:
            raise RuntimeError('missing transformed save observation')
        return matches[0].groups()
    dx, dy = map(float, transformed_observation(rf'page transformed save: destination: {vector}'))
    ox, oy, ticks, *_ = transformed_observation(
        rf'page drag: offset: {vector} ticks: (\d+) width: ({number}) height: ({number}) pixel width: (\d+) pixel height: (\d+) scale: ({number})')
    zoom = int(ticks) / 100
    if zoom == 1 or (float(ox), float(oy)) == (0, 0):
        raise RuntimeError('transformed save did not pan and zoom')
    world = (dx / zoom - float(ox), dy / zoom - float(oy))
    original_records = before.splitlines()
    saved_records = transformed_path.read_bytes().splitlines()
    if len(original_records) != len(saved_records):
        raise RuntimeError('transformed save changed record count')
    for original, saved in zip(original_records, saved_records):
        item = json.loads(original)
        if item.get('id') == 'b' and item.get('kind') == 'element':
            updated = json.loads(saved)
            # The drag begins ten world units from the node origin.
            expected_origin = (world[0] - 10, world[1] - 10)
            visual = updated['visual']
            if any(abs(actual - expected) > 1e-6 for actual, expected in
                   zip((visual['x'], visual['y']), expected_origin)):
                raise RuntimeError('saved transformed WORLD endpoint is incorrect')
            item['visual']['x'], item['visual']['y'] = visual['x'], visual['y']
            if updated != item:
                raise RuntimeError('transformed save changed other node fields')
        elif original != saved:
            raise RuntimeError('transformed save changed an unaffected record')
    reopened_transformed = invoke([str(probe), 'open', str(transformed_path), '--page', 'p'],
                                  log_dir, 'transformed-reopen', env)
    if (reopened_transformed.returncode or reopened_transformed.stderr or
            not pattern.fullmatch(reopened_transformed.stdout.decode().strip()) or
            transformed_path.read_bytes().splitlines() != saved_records):
        raise RuntimeError('transformed save did not reopen unchanged')
    for name, path, page in [('invalid-input', paths['invalid'], 'p'), ('invalid-page', paths['larger'], 'missing')]:
        before = path.read_bytes()
        result = invoke([str(binary), 'open', str(path), '--page', page], log_dir, name)
        if result.returncode == 0 or result.stdout or not result.stderr or path.read_bytes() != before:
            raise RuntimeError(f'{name}: expected an unchanged file and diagnostic failure')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
        print(f'page journey failed: {exc}', file=sys.stderr, flush=True)
        sys.exit(1)
