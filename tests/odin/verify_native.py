#!/usr/bin/env python3
"""Foreground owner for the native smoke probe; artifacts remain in Raven home."""
import os
import math
import pathlib
import re
import signal
import threading
import subprocess
import sys
import tempfile
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
ARTIFACTS = ROOT / '.raven' / 'native-smoke'

def create_run_directory():
    ARTIFACTS.mkdir(parents=True, exist_ok=True)
    return pathlib.Path(tempfile.mkdtemp(prefix='run-', dir=ARTIFACTS))


def display(value):
    return str(value).replace(str(ROOT) + os.sep, '')


def run_probe(command, log_path, phase, timeout=60, expected_status=0, env=None, cwd=None):
    start = time.monotonic()
    deadline = start + timeout
    child = None
    timed_out = False
    status = None
    cancelled = None
    cleanup_start = None
    previous_handlers = {}

    def cancel(signum, _frame):
        nonlocal cancelled, cleanup_start
        cancelled = signum
        if cleanup_start is None:
            cleanup_start = time.monotonic()
        if child is not None and child.poll() is None:
            try:
                child.kill()
            except ProcessLookupError:
                pass

    if threading.current_thread() is threading.main_thread():
        for signum in (signal.SIGINT, signal.SIGTERM):
            previous_handlers[signum] = signal.signal(signum, cancel)
    with log_path.open('w', encoding='utf-8', buffering=1) as log:
        print('watchdog phase:', phase, file=log, flush=True)
        print('command:', repr([display(arg) for arg in command]), file=log, flush=True)
        try:
            child = subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT, env=env, cwd=cwd)
            if cancelled is not None and child.poll() is None:
                try:
                    child.kill()
                except ProcessLookupError:
                    pass
            try:
                status = child.wait(timeout=max(0, deadline - time.monotonic()))
                if time.monotonic() >= deadline:
                    timed_out = True
                    print('watchdog failure: deadline exceeded', file=log, flush=True)
            except subprocess.TimeoutExpired:
                timed_out = True
                if cleanup_start is None:
                    cleanup_start = time.monotonic()
                print('watchdog failure: deadline exceeded', file=log, flush=True)
                status = child.poll()
        except OSError as exc:
            print('watchdog failure: spawn error:', exc, file=log, flush=True)
        finally:
            if cleanup_start is None:
                cleanup_start = time.monotonic()
            if child is not None and status is None:
                if child.poll() is None:
                    try:
                        child.kill()
                    except ProcessLookupError:
                        # The child may exit between poll and kill; still reap it.
                        pass
                status = child.wait()
            for signum, handler in previous_handlers.items():
                signal.signal(signum, handler)
            cleanup_elapsed = time.monotonic() - cleanup_start
            log.flush()
            lines = log_path.read_text(encoding='utf-8', errors='replace').splitlines()
            milestones = [line for line in lines if line.startswith(('smoke checkpoint:', 'phase:', 'draw rejection:'))]
            print('last milestone:', milestones[-1] if milestones else 'none', file=log)
            if cancelled is not None:
                print('watchdog failure: cancelled by signal', cancelled, file=log)
            print('watchdog cleanup: phase:', phase, 'elapsed:', cleanup_elapsed,
                  'within two seconds:', cleanup_elapsed <= 2, file=log)
            if status is not None and status != expected_status:
                print('watchdog failure: unexpected terminal status', file=log)
            print('elapsed:', time.monotonic() - start, file=log)
            print('timeout:', timed_out, 'terminal status:', status, file=log)
            process_ok = status == expected_status and not timed_out and cancelled is None and cleanup_elapsed <= 2
            print('process status:', 0 if process_ok else 1, file=log)
            if not process_ok:
                print('verifier status: 1', file=log)
            print('log:', display(log_path), file=log, flush=True)
    # Compiler diagnostics may contain the absolute checkout and build roots.
    content = log_path.read_text(encoding="utf-8", errors="replace")
    for prefix in {str(ROOT), str(ROOT.resolve()), str(ARTIFACTS.resolve())}:
        content = content.replace(prefix, "<checkout>" if prefix != str(ARTIFACTS.resolve()) else ".raven/native-smoke")
    log_path.write_text(content, encoding="utf-8")
    return status == expected_status and not timed_out and cancelled is None and cleanup_elapsed <= 2


def evidence(path, required):
    text = path.read_text(encoding='utf-8', errors='replace')
    missing = [pattern for pattern in required if not re.search(pattern, text, re.MULTILINE)]
    if any(pattern.startswith('^workspace: baseline ') for pattern in required):
        records = re.findall(r'^workspace: (\S+) front PID: (\d+) baseline: (\d+)$', text, re.MULTILINE)
        baselines = [int(front) for label, front, baseline in records
                     if label == 'baseline' and front == baseline]
        if len(baselines) != 1 or any(int(front) != baselines[0] or int(baseline) != baselines[0]
                                      for _, front, baseline in records):
            missing.append('consistent workspace identity across milestones')
        elif any(int(pid) != baselines[0] for pid in re.findall(
                r'^workspace activation PID: (\d+)$', text, re.MULTILINE)):
            missing.append('consistent workspace activation identity')
    checkpoints = re.findall(r'^smoke checkpoint: (\S+) generation: \d+ sequence: (\d+)', text, re.MULTILINE)
    gpu = {name: int(count) for name, count in re.findall(
        r'^smoke GPU: (\S+) submitted: (\d+) finished: \2 completed: \2 failed: 0$', text, re.MULTILINE)}
    for name, sequence in checkpoints:
        if name not in gpu or gpu[name] < int(sequence) or int(sequence) == 0:
            missing.append('settled GPU sequence for ' + name)
    if re.search(r'^phase: deadline exceeded', text, re.MULTILINE):
        missing.append('no phase deadline exceeded')
    if re.search(r'^process status: 1$', text, re.MULTILINE):
        missing.append('successful process status')
    if missing:
        with path.open('a', encoding='utf-8') as output:
            print('evidence failure:', missing, file=output)
            print('verifier status: 1', file=output)
        print('FAIL: missing evidence:', missing, '; log:', display(path), file=sys.stderr)
        return False
    with path.open('a', encoding='utf-8') as output:
        print('verifier status: 0', file=output)
    return True


def checkpoint_pattern(name):
    return (r'^smoke checkpoint: ' + re.escape(name) +
            r' generation: [1-9][0-9]* sequence: [1-9][0-9]* BGRA samples: [1-9][0-9]*$')


CONTROL_PATTERNS = {
    'blank-scene': [checkpoint_pattern('initial'), checkpoint_pattern('preview'),
                    r'^control: blank-scene pixel mismatch$', r'^smoke decoded pointer: Down .+$', r'^smoke decoded pointer: Drag .+$', *[r'^smoke snapshot: nodetto-' + n + r'-[0-9]+\.bgra .+$' for n in ('initial', 'preview')], r'^smoke close: Requested requested: true accepted: true$'],
    'disconnected-down': [checkpoint_pattern('initial'),
                          r'^control: disconnected-down input routing$', r'^control state: selected: -1 dragging: false history: 0$', r'^smoke decoded pointer: Down .+$', r'^smoke close: Requested requested: true accepted: true$'],
}


def pixels_match(expected, actual, tolerance):
    try:
        a = [int(x) for x in expected.strip('[]').split(',')]
        b = [int(x) for x in actual.strip('[]').split(',')]
        return len(a) == len(b) == 4 and all(0 <= y <= 255 and abs(x-y) <= tolerance for x, y in zip(a, b))
    except ValueError:
        return False


def pointers_match(text, expected):
    records = re.findall(r'^smoke decoded pointer: (Down|Drag|Up) (\S+) (\S+) bit_set\[Modifier; u8\]\{\}$', text, re.MULTILINE)
    if len(records) != len(expected):
        return False
    try:
        return all(kind == want and abs(float(x)-wx) <= 1e-9 and abs(float(y)-wy) <= 1e-9
                   for (kind, x, y), (want, wx, wy) in zip(records, expected))
    except ValueError:
        return False


LANDMARKS = {
    'initial': [(100, 120, '[204, 128, 77, 255]'), (380, 120, '[204, 128, 77, 255]'), (290, 130, '[230, 230, 230, 255]')],
    'preview': [(90, 110, '[20, 20, 20, 255]'), (140, 150, '[204, 128, 77, 255]'), (380, 120, '[204, 128, 77, 255]'), (290, 145, '[230, 230, 230, 255]'), (290, 155, '[20, 20, 20, 255]')],
}


BLUE = '[204, 128, 77, 255]'
CLEAR = '[20, 20, 20, 255]'
WHITE = '[230, 230, 230, 255]'
STROKE = '[255, 255, 255, 255]'

def journey_landmarks(frame, text):
    original = [(100,120,BLUE),(160,200,CLEAR),(380,120,BLUE),(290,130,WHITE),(300,150,CLEAR)]
    selected = [(100,120,BLUE),(380,120,BLUE),(80,110,STROKE),(290,130,WHITE),(290,145,CLEAR),(200,150,CLEAR)]
    if frame in LANDMARKS:
        return LANDMARKS[frame]
    if frame == 'selected': return [(80,110,STROKE),(100,120,BLUE),(380,120,BLUE)]
    if frame in ('a-noop-release','a-focus-loss','a-stale-up','a-refocused-up'): return selected
    if frame in ('a-cancel-preview','a-repeat-preview'):
        return LANDMARKS['preview'][:5 if frame == 'a-cancel-preview' else 4]
    if frame == 'release': return [(90,110,CLEAR),(160,160,BLUE),(380,120,BLUE),(300,150,WHITE)]
    if frame == 'cancel-down': return [(100,120,BLUE),(360,110,STROKE),(380,120,BLUE)]
    if frame == 'cancel-preview': return [(380,110,CLEAR),(420,150,BLUE)]
    if frame in ('focus-loss','stale-up'):
        return [(100,120,BLUE),(380,120,BLUE),(360,110,STROKE),(290,130,WHITE),(290,145,CLEAR),(480,150,CLEAR)]
    if frame == 'redo': return [(100,120,CLEAR),(160,160,BLUE),(380,120,BLUE),(290,130,CLEAR),(300,150,WHITE)]
    if frame.startswith('branch-') or frame == 'zoom':
        if frame == 'zoom': ox, oy = -20, -137 / 6
        else:
            wheel = re.findall(r'^smoke wheel: .* offset: \[([^,]+), ([^\]]+)\] anchor preserved: true$', text, re.MULTILINE)
            if len(wheel) != 1: return []
            try: ox, oy = map(float, wheel[0])
            except ValueError: return []
        moved = frame in ('branch-preview','branch-release','branch-exhausted-redo')
        points = [(100,120,BLUE),(380,120,CLEAR if moved else BLUE),(420,180,BLUE if moved else CLEAR),(290,150 if moved else 130,WHITE),(290,130 if moved else 150,CLEAR)]
        result = [((x+ox)*1.2,(y+oy)*1.2,c) for x,y,c in points]
        if frame == 'zoom': result.append((380,120,CLEAR))
        return result
    return original


def landmark_samples(text, frame, samples, blank=False, landmarks=None):
    pattern = (r'^smoke snapshot: nodetto-' + re.escape(frame) +
               r'-\d+\.bgra width: (\d+) height: (\d+) stride: \d+ generation: \d+ revision: \d+ sequence: \d+ scale: \S+ logical: (\S+) (\S+) drawable: (\d+) (\d+)$')
    records = re.findall(pattern, text, re.MULTILINE)
    if len(records) != 1:
        return False
    try:
        width, height, logical_w, logical_h, drawable_w, drawable_h = map(float, records[0])
        if min(width, height, logical_w, logical_h) <= 0 or (width, height) != (drawable_w, drawable_h):
            return False
        expected = {(str(math.floor(x * width / logical_w)), str(math.floor(y * height / logical_h)),
                     '[20, 20, 20, 255]' if blank else color)
                    for x, y, color in (landmarks if landmarks is not None else LANDMARKS[frame])}
        return {(x, y, color) for x, y, color, _, _ in samples} == expected
    except (ValueError, OverflowError):
        return False


def edge_evidence(path, suppressed=False):
    text = path.read_text(encoding='utf-8', errors='replace')
    frames = ['edge-before', 'edge-selected'] if suppressed else ['edge-before', 'edge-selected', 'edge-cleared']
    records = []
    errors = []
    for name in frames:
        snapshots = re.findall(r'^smoke snapshot: nodetto-' + name + r'-(\d+)\.bgra .* generation: (\d+) revision: (\d+) sequence: (\d+) scale: \S+ logical: .+ drawable: .+$', text, re.MULTILINE)
        samples = re.findall(r'^smoke sample: ' + name + r' x: (\d+) y: (\d+) expected: (\[[^\n]+?\]) actual: (\[[^\n]+?\]) tolerance: (\d+)$', text, re.MULTILINE)
        if len(snapshots) != 1:
            errors.append('missing edge snapshot ' + name)
            continue
        seq, generation, revision, sequence = map(int, snapshots[0])
        records.append((generation, sequence, revision))
        if seq != sequence or not generation or not sequence:
            errors.append('invalid edge frame identity ' + name)
        color = '[51, 179, 255, 255]' if name == 'edge-selected' else WHITE
        landmarks = [(270, 130, color), (100, 120, BLUE), (380, 120, BLUE), (40, 40, CLEAR)]
        if suppressed and name == 'edge-selected':
            # Capture stops at the deliberately failing first comparison.
            if len(samples) != 1 or not landmark_samples(text, name, samples, landmarks=landmarks[:1]) or samples[0][2] != color or not pixels_match(WHITE, samples[0][3], 3):
                errors.append('suppressed edge highlight comparison')
        elif (len(samples) != 4 or not landmark_samples(text, name, samples, landmarks=landmarks) or
              any(t != '3' or not pixels_match(e, a, 3) for _, _, e, a, t in samples)):
            errors.append('edge pixels ' + name)
        if not (suppressed and name == 'edge-selected'):
            if not re.search(checkpoint_pattern(name), text, re.MULTILINE) or not re.search(gpu_pattern(name), text, re.MULTILINE):
                errors.append('settled edge frame ' + name)
    if len(records) != len(frames) or any(a[0] >= b[0] or a[1] >= b[1] or a[2] != b[2] for a, b in zip(records, records[1:])):
        errors.append('fresh edge frames with stable revision')
    expected = [('Down', 270, 130), ('Up', 270, 130)]
    if not suppressed:
        expected += [('Down', 40, 40), ('Up', 40, 40)]
    pointers = re.findall(r'^smoke decoded pointer: (Down|Drag|Up) (\S+) (\S+) bit_set\[Modifier; u8\]\{\}$', text, re.MULTILINE)
    try:
        if len(pointers) < len(expected) or any(k != w or float(x) != wx or float(y) != wy for (k,x,y),(w,wx,wy) in zip(pointers, expected)):
            errors.append('edge pointer delivery')
    except ValueError:
        errors.append('edge pointer delivery')
    if errors:
        with path.open('a', encoding='utf-8') as output:
            print('evidence failure:', errors, file=output)
            print('verifier status: 1', file=output)
        return False
    return True


def journey_evidence(path):
    text = path.read_text(encoding='utf-8', errors='replace')
    counts = [3, 3, 5, 6, 5, 5, 6, 6, 6, 5, 4, 4, 5, 5, 5, 5, 3, 2, 6, 6, 5, 5, 6, 5, 5, 5, 5]
    errors = []
    frames = []
    for name, count in zip(JOURNEY_CHECKPOINTS, counts):
        escaped = re.escape(name)
        checkpoints = re.findall(r'^smoke checkpoint: ' + escaped + r' generation: (\d+) sequence: (\d+) BGRA samples: (\d+)$', text, re.MULTILINE)
        snapshots = re.findall(r'^smoke snapshot: nodetto-' + escaped + r'-(\d+)\.bgra .* generation: (\d+) revision: \d+ sequence: (\d+) scale: \S+ logical: .+ drawable: .+$', text, re.MULTILINE)
        samples = re.findall(r'^smoke sample: ' + escaped + r' x: (\d+) y: (\d+) expected: (\[[^\n]+?\]) actual: (\[[^\n]+?\]) tolerance: (\d+)$', text, re.MULTILINE)
        if len(checkpoints) != 1 or len(snapshots) != 1 or int(checkpoints[0][2]) != count or snapshots[0] != (checkpoints[0][1], checkpoints[0][0], checkpoints[0][1]):
            errors.append('matched frame ' + name)
        if len(checkpoints) == 1:
            frames.append((int(checkpoints[0][0]), int(checkpoints[0][1])))
        if not landmark_samples(text, name, samples, landmarks=journey_landmarks(name, text)):
            errors.append('fixture landmarks ' + name)
        if len(samples) != count or len({(x, y) for x, y, _, _, _ in samples}) != count or any(t != '3' or not pixels_match(e, a, 3) for _, _, e, a, t in samples):
            errors.append('complete samples ' + name)
    expected = [('Down',270,130),('Up',270,130),('Down',40,40),('Up',40,40),('Down',90,110),('Drag',130,140),('Up',90,110),('Down',90,110),('Drag',130,140),('Up',150,150),('Up',150,150),('Down',90,110),('Drag',130,140),('Up',150,150),('Down',100,120),('Up',100,120),('Down',370,110),('Drag',410,140),('Up',430,150),('Down',420,104.6),('Drag',468,152.6),('Up',468,152.6)]
    if len(frames) != len(JOURNEY_CHECKPOINTS) or any(a >= c or b >= d for (a, b), (c, d) in zip(frames, frames[1:])):
        errors.append('increasing frame generations and sequences')
    wheel = re.findall(r'^smoke wheel: .* offset: \[([^,]+), ([^\]]+)\] anchor preserved: true$', text, re.MULTILINE)
    try:
        if len(wheel) != 1:
            raise ValueError('missing camera offset')
        ox, oy = map(float, wheel[0])
        expected[-3:] = [(kind, (x + ox) * 1.2, (y + oy) * 1.2) for kind, x, y in [('Down', 370, 110), ('Drag', 410, 150), ('Up', 410, 150)]]
    except ValueError:
        errors.append('wheel camera offset')
    if not pointers_match(text, expected):
        errors.append('complete pointer delivery')
    if errors:
        with path.open('a', encoding='utf-8') as output:
            print('evidence failure:', errors, file=output)
            print('verifier status: 1', file=output)
        return False
    return evidence(path, JOURNEY_PATTERNS)


def control_evidence(path, name):
    """Validate the observations belonging to this control's own frames."""
    if name not in CONTROL_PATTERNS:
        raise ValueError('unknown control: ' + name)
    required = list(CONTROL_PATTERNS[name])
    required += [r'^smoke terminal GPU: settled: true submitted: (\d+) finished: \1 completed: \1 failed: 0 close count: 1$']
    text = path.read_text(encoding='utf-8', errors='replace')
    errors = []
    expected_pointers = [('Down', 90, 110)] + ([('Drag', 130, 140)] if name == 'blank-scene' else [])
    if not pointers_match(text, expected_pointers):
        errors.append('control pointer coordinates')
    frames = []
    for frame, count in ([('initial', 3), ('preview', 5)] if name == 'blank-scene' else [('initial', 3)]):
        checkpoints = re.findall(r'^smoke checkpoint: ' + frame + r' generation: (\d+) sequence: (\d+) BGRA samples: (\d+)$', text, re.MULTILINE)
        snapshots = re.findall(r'^smoke snapshot: nodetto-' + frame + r'-(\d+)\.bgra .* generation: (\d+) revision: \d+ sequence: (\d+) scale: \S+ logical: .+ drawable: .+$', text, re.MULTILINE)
        samples = re.findall(r'^smoke sample: ' + frame + r' x: (\d+) y: (\d+) expected: (\[[^\n]+?\]) actual: (\[[^\n]+?\]) tolerance: (\d+)$', text, re.MULTILINE)
        if len(checkpoints) != 1 or len(snapshots) != 1 or snapshots[0] != (checkpoints[0][1], checkpoints[0][0], checkpoints[0][1]) or int(checkpoints[0][2]) != count:
            errors.append('matched checkpoint and snapshot for ' + frame)
        if len(checkpoints) == 1:
            frames.append((int(checkpoints[0][0]), int(checkpoints[0][1])))
        if not landmark_samples(text, frame, samples, blank=name == 'blank-scene'):
            errors.append('fixture landmarks for ' + frame)
        if len(samples) != count or len({(x, y) for x, y, _, _, _ in samples}) != count:
            errors.append('complete distinct samples for ' + frame)
        if any(tolerance != '3' or not pixels_match(expected, actual, 3) or (name == 'blank-scene' and expected != '[20, 20, 20, 255]') for _, _, expected, actual, tolerance in samples):
            errors.append('clear pixel comparisons for ' + frame)
    if name == 'blank-scene' and (len(frames) != 2 or any(a >= b for a, b in zip(frames[0], frames[1]))):
        errors.append('increasing control frame generations and sequences')
    if errors:
        with path.open('a', encoding='utf-8') as output:
            print('evidence failure:', errors, file=output)
            print('verifier status: 1', file=output)
        return False
    return evidence(path, required)

REJECTION_PATTERNS = [
    r'^draw rejection: 1 paint reason: None window reason: Failure failure: Draw_Rejected diagnostic: .+$',
    r'^draw rejection: 2 paint reason: Bad_Input window reason: Failure failure: Draw_Rejected diagnostic: .+$',
]

JOURNEY_CHECKPOINTS = [
    'initial', 'selected', 'preview', 'a-noop-release', 'a-cancel-down', 'a-cancel-preview', 'a-focus-loss', 'a-stale-up', 'a-refocused-up', 'a-repeat-down', 'a-repeat-preview', 'release', 'undo', 'option-z-inert', 'unchanged-down', 'unchanged-release',
    'cancel-down', 'cancel-preview', 'focus-loss', 'stale-up', 'redo', 'undo-again',
    'zoom', 'branch-down', 'branch-preview', 'branch-release', 'branch-exhausted-redo',
]


def gpu_pattern(name):
    return (r'^smoke GPU: ' + re.escape(name) +
            r' submitted: ([1-9][0-9]*) finished: \1 completed: \1 failed: 0$')


JOURNEY_PATTERNS = ([checkpoint_pattern(name) for name in JOURNEY_CHECKPOINTS] +
                    [gpu_pattern(name) for name in JOURNEY_CHECKPOINTS] + [
    r'^smoke decoded pointer: .+$',
    *[r'^focus-observation: ' + label + r' callback delta: 1 key: true view responder: ' + responder + r' hook focused: ' + responder + r' editor focused: ' + responder + r'$' for label, responder in (('a-focus-loss', 'false'), ('a-refocus', 'true'), ('focus-loss', 'false'), ('refocus', 'true'))],
    *[r'^smoke key: code: 6 kind: Down command: true shift: ' + shift + r' option: ' + option + r' consumed: ' + consumed + r'$' for shift, option, consumed in (('false', 'false', 'true'), ('true', 'false', 'true'), ('false', 'true', 'false'))],
    r'^smoke wheel: dx: 0 dy: [1-9][0-9]*(?:\.[0-9]+)? precise: true command: true anchor: .+ ticks: [1-9][0-9]* offset: .+ anchor preserved: true$',
    r'^smoke history limit: 3$',
    r'^smoke fixture close: .+$',
    r'^smoke terminal GPU: settled: true submitted: (\d+) finished: \1 completed: \1 failed: 0 close count: 1$',
    *[r'^smoke snapshot: nodetto-' + re.escape(name) + r'-[0-9]+\.bgra .* generation: [1-9][0-9]* revision: [0-9]+ sequence: [1-9][0-9]* scale: \S+ logical: .+ drawable: .+$' for name in JOURNEY_CHECKPOINTS],
    *[r'^smoke sample: ' + re.escape(name) + r' x: .* expected: .* actual: .* tolerance: .*' for name in JOURNEY_CHECKPOINTS],
    r'^initial focus: key: true .*view responder: true .*responder accepted: true editor focused: true focus callbacks: [1-9][0-9]* hook focused: true$',
    r'^workspace: baseline front PID: ([0-9]+) baseline: \1$',
    *[r'^workspace: ' + label + r' front PID: ([0-9]+) baseline: \1$'
      for label in ('a-focus-loss', 'a-refocus', 'focus-loss', 'refocus')],
    r'^workspace: return front PID: ([0-9]+) baseline: \1$',
    r'^smoke close: Requested requested: true accepted: true$',
    r'^smoke: zoom, branch edit and exhausted redo passed$',
])


def verify_home():
    home = subprocess.check_output([str(ROOT / '.raven' / 'raven'), 'home'],
                                   cwd=ROOT, text=True, timeout=10).strip()
    if pathlib.Path(home).resolve(strict=True) != (ROOT / '.raven').resolve(strict=True):
        raise ValueError('Raven home does not match checkout .raven')


def main():
    artifacts = create_run_directory()
    try:
        verify_home()
    except (OSError, subprocess.SubprocessError, ValueError) as exc:
        print('FAIL: Raven home:', exc, file=sys.stderr)
        return 1
    probe = artifacts / 'nodetto-smoke'
    log = artifacts / 'verify.log'
    build_log = artifacts / 'build.log'
    if not run_probe(['mise', 'exec', '--', 'odin', 'build',
                      str(ROOT / 'odin/cmd/nodetto/smoke_probe'), '-out:' + str(probe)], build_log, 'build', cwd=ROOT):
        print('FAIL: native smoke build; log:', display(build_log), file=sys.stderr)
        return 1
    probe_env = os.environ.copy()
    probe_env.pop("NODETTO_SMOKE_CONTROL", None)
    probe_env['NODETTO_HISTORY_LIMIT'] = '3'
    journey_patterns = JOURNEY_PATTERNS
    if not run_probe([str(probe)], log, 'native journey', env=probe_env, cwd=artifacts):
        print('FAIL: native smoke probe; log:', display(log), file=sys.stderr)
        return 1
    if not edge_evidence(log) or not journey_evidence(log):
        return 1

    # These must be separate processes: a successful ordinary journey cannot
    # stand in for a control that proves the oracle detects a broken path.
    controls = [
        ('suppress-edge-highlight', 14, [r'^control: edge-selected highlight pixel mismatch$', r'^smoke close: Requested requested: true accepted: true$', r'^smoke terminal GPU: settled: true submitted: (\d+) finished: \1 completed: \1 failed: 0 close count: 1$']),
        ('blank-scene', 10, CONTROL_PATTERNS['blank-scene']),
        ('disconnected-down', 11, CONTROL_PATTERNS['disconnected-down']),
        ('strip-8193', 12, [r'^Nodetto draw: invalid or over-capacity connector strips$',
                           r'^draw rejection: 1 paint reason: None window reason: Failure failure: Draw_Rejected diagnostic: .+ dispositions: 1 uncommitted: 1 baseline submissions: (\d+) terminal submissions: \1 settled: true finished: \1 completed: \1 failed: 0$']),
        ('metric-mismatch', 13, [r'^draw rejection: 2 paint reason: Bad_Input window reason: Failure failure: Draw_Rejected diagnostic: .+ dispositions: 1 uncommitted: 1 baseline submissions: (\d+) terminal submissions: \1 settled: true finished: \1 completed: \1 failed: 0$']),
    ]
    for name, expected_status, patterns in controls:
        control_dir = artifacts / name
        control_dir.mkdir()
        control_log = control_dir / 'verify.log'
        control_env = probe_env.copy()
        control_env['NODETTO_SMOKE_CONTROL'] = name
        if not run_probe([str(probe)], control_log, name, expected_status=expected_status,
                         env=control_env, cwd=control_dir):
            print('FAIL: native control', name, '; log:', display(control_log), file=sys.stderr)
            return 1
        if name == 'suppress-edge-highlight' and not edge_evidence(control_log, suppressed=True):
            return 1
        if not (control_evidence(control_log, name) if name in CONTROL_PATTERNS else evidence(control_log, patterns)):
            return 1
    print('PASS: native journey and controls; logs:', display(artifacts))
    return 0


if __name__ == '__main__':
    sys.exit(main())
