#!/usr/bin/env python3
"""Drive the real `nodetto open FILE --page ID` command through multi-selection journeys.

usage: native.py MODE RUN_DIRECTORY LOG_DIRECTORY   (MODE is none or speed)

Input boundaries, reported separately:
  mouse/key/scroll   native synthetic events routed through the owned window and view
  wmouse             the same mouse path after mapping world points through the live camera
  shift/wshift       the real pointer callback with a modified window.Pointer, because the
                     pinned window/synthetic.odin cannot inject mouse modifiers
  blur/focus         the focus callback, because request_focus has no public resign pair
  resign/become      the native responder change of the owned window
Every expectation below is computed here from fixture geometry, never from the app.
"""
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[3]
CMD, SHIFT, CTRL = 1 << 20, 1 << 17, 1 << 18
NUMBER = r'[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?'
STATE = re.compile(
    r'multi state: step: (\d+) sel:(\S*) gesture: (\w+) latched: (\w+) focused: (\w+) cursor: (\d+) count: (\d+) '
    rf'offset: ({NUMBER}),({NUMBER}) ticks: (\d+) diag: "([^"]*)" hash: (\d+) len: (\d+) dirty: (\w+) nodes:(.*?) '
    rf'scene:(.*?) routes:(.*?)(?: brush: ({NUMBER}),({NUMBER}),({NUMBER}),({NUMBER}))? metrics: (.*)$')
CAPTURE = re.compile(rf'multi capture: (\S+) width: (\d+) height: (\d+) scale: ({NUMBER}) logical: ({NUMBER}) ({NUMBER})')
EPS = 1e-6


def record(**fields):
    return json.dumps(fields, separators=(',', ':'))


def node(identity, page, x, y, w, h, raw=None):
    line = record(kind='element', id=identity, page=page, type='shape.geo', semantic={'geo': 'rect'},
                  visual={'x': 0, 'y': 0, 'width': w, 'height': h})
    token = '"x":0,"y":0'
    return line.replace(token, raw if raw else f'"x":{x},"y":{y}', 1)


def edge(identity, page, source, target):
    return record(kind='element', id=identity, page=page, type='edge.generic', semantic={'from': source, 'to': target})


HEADER = [record(kind='document', schemaVersion=1, id='d'), record(kind='page', id='p', name='P', pageKind='freeform'),
          record(kind='page', id='q', name='Q', pageKind='freeform')]
OPAQUE = record(kind='element', id='o', page='p', type='future', data={'v': 42})

# Heterogeneous page: zero and negative origins, unequal sizes, an edge crossing b and an opaque record.
TRIO = {'z': (0, 0, 40, 30), 'a': (-30, 60, 90, 50), 'b': (120, 40, 100, 120), 'c': (300, 70, 60, 80)}
TRIO_LINES = HEADER + [node(i, 'p', *g) for i, g in TRIO.items()] + [
    edge('e', 'p', 'a', 'c'), OPAQUE, node('n1', 'q', 0, 0, 40, 30), node('n2', 'q', 120, 40, 100, 120)]


class Failure(RuntimeError):
    pass


def check(condition, message):
    if not condition:
        raise Failure(message)


class State:
    def __init__(self, line):
        m = STATE.fullmatch(line)
        check(m, f'unparseable state line: {line}')
        g = m.groups()
        self.step, self.sel = int(g[0]), set(filter(None, g[1].split(',')))
        self.gesture, self.latched, self.focused = g[2], g[3] == 'true', g[4] == 'true'
        self.cursor, self.count = int(g[5]), int(g[6])
        self.offset, self.ticks = (float(g[7]), float(g[8])), int(g[9])
        self.diag, self.hash, self.length, self.dirty = g[10], int(g[11]), int(g[12]), g[13] == 'true'
        self.nodes = {}
        for item in g[14].split():
            page_id, x, y = item.rsplit(':', 2)
            self.nodes[page_id] = (float(x), float(y))
        self.scene = {}
        for item in g[15].split():
            ident, x, y = item.rsplit(':', 2)
            self.scene[ident] = (float(x), float(y))
        self.routes = {}
        for item in g[16].split():
            ident, *vals = item.split(':')
            self.routes[ident] = tuple(map(float, vals))
        self.brush = tuple(float(v) for v in g[17:21]) if g[17] is not None else None

    def logical(self, wx, wy):
        scale = self.ticks / 100
        return ((wx + self.offset[0]) * scale, (wy + self.offset[1]) * scale)


class Capture:
    def __init__(self, path, match):
        self.width, self.height, self.scale = int(match[2]), int(match[3]), float(match[4])
        data = path.read_bytes()
        check(len(data) == self.width * self.height * 4, 'capture has an unexpected size')
        self.data = data

    def at(self, lx, ly):
        px, py = int(lx * self.scale), int(ly * self.scale)
        check(0 <= px < self.width and 0 <= py < self.height, f'sample ({lx}, {ly}) outside the capture')
        i = (py * self.width + px) * 4
        b, g, r, a = self.data[i:i + 4]
        return r, g, b


def near(color, expected, tolerance=12):
    return all(abs(c - e) <= tolerance for c, e in zip(color, expected))


YELLOW, WHITE, ORANGE, CYAN, NODE_FILL, CLEAR, EDGE_GREY = (255, 230, 0), (255, 255, 255), (255, 166, 26), (51, 230, 255), (77, 128, 204), (20, 20, 20), (230, 230, 230)


def corners(rect):
    x, y, w, h = rect
    return [(x, y), (x + w, y), (x, y + h), (x + w, y + h)]


def shifted(rect, d):
    return (rect[0] + d[0], rect[1] + d[1], rect[2], rect[3])


def marks_present(capture, state, rects):
    """Every outlined rectangle shows contrasting corner marks."""
    return all(near(capture.at(*state.logical(*c)), YELLOW) for r in rects for c in corners(r))


class Harness:
    def __init__(self, mode, run, logs):
        self.mode, self.run, self.logs = mode, run, logs
        run.mkdir(parents=True)
        logs.mkdir(mode=0o700, parents=True)
        self.probe = run / 'nodetto-probe'
        self.invoke(['mise', 'exec', '--', 'odin', 'build', 'odin/cmd/nodetto', '-o:' + mode,
                     '-define:NODETTO_PAGE_PROBE=true', '-define:NODETTO_DOCUMENT_PROBE=true', '-out:' + str(self.probe)],
                    'build', timeout=600, check_status=True)

    def invoke(self, command, name, env=None, timeout=300, check_status=False):
        result = subprocess.run(command, cwd=ROOT, env=env, capture_output=True, timeout=timeout)
        log = self.logs / (name + '.log')
        log.write_bytes(b'command: ' + repr(command).encode() + b'\nstdout:\n' + result.stdout +
                        b'\nstderr:\n' + result.stderr + f'\nexit status: {result.returncode}\n'.encode())
        print(f'{self.mode} {name}: exit {result.returncode}; complete log: {log}', flush=True)
        if check_status and result.returncode:
            raise Failure(f'{name} failed')
        return result

    def launch(self, name, lines, script, history=None, page='p', before=None):
        d = self.run / name
        parent = d / 'parent'
        parent.mkdir(parents=True)
        out = d / 'out'
        out.mkdir()
        doc = parent / 'doc.jsonl'
        doc.write_text('\n'.join(lines) + '\n', encoding='utf-8')
        original = doc.read_bytes()
        if before:
            before(d, doc)
        (d / 'script.txt').write_text('\n'.join(script) + '\n', encoding='utf-8')
        env = {**os.environ, 'NODETTO_NONACTIVATING': '1', 'NODETTO_PAGE_PROBE': 'multi',
               'NODETTO_MULTI_SCRIPT': str(d / 'script.txt'), 'NODETTO_MULTI_OUT': str(out)}
        env.pop('NODETTO_DOCUMENT_PROBE', None)
        env.pop('NODETTO_HISTORY_LIMIT', None)
        if history is not None:
            env['NODETTO_HISTORY_LIMIT'] = str(history)
        result = self.invoke([str(self.probe), 'open', str(doc), '--page', page], f'{name}', env, timeout=360)
        text = result.stdout.decode()
        states = [State(line) for line in text.splitlines() if line.startswith('multi state:')]
        captures = {}
        for line in text.splitlines():
            m = CAPTURE.fullmatch(line)
            if m:
                captures[m[1]] = Capture(out / (m[1] + '.bgra'), m)
        check(result.returncode == 0, f'{name}: nonzero exit status {result.returncode}: {result.stderr.decode()}')
        check(re.search(r'^page probe: page: p ', text, re.M), f'{name}: no completed-frame summary')
        completed = re.search(r'submitted: (\d+) completed: (\d+)$', text, re.M)
        check(completed and int(completed[1]) > 0 and completed[1] == completed[2], f'{name}: incomplete presentation')
        return states, captures, doc, original, result.stderr.decode()


def lines_of(path):
    return path.read_bytes().split(b'\n')


def expect_positions(state, expected, label):
    for key, (x, y) in expected.items():
        check(key in state.nodes, f'{label}: {key} missing')
        ax, ay = state.nodes[key]
        check(abs(ax - x) < EPS and abs(ay - y) < EPS, f'{label}: {key} at {state.nodes[key]}, expected {(x, y)}')


def trio_positions(delta=(0, 0), moved=()):
    result = {f'p/{i}': (g[0] + (delta[0] if i in moved else 0), g[1] + (delta[1] if i in moved else 0)) for i, g in TRIO.items()}
    result.update({'q/n1': (0, 0), 'q/n2': (120, 40)})
    return result


def center(rect):
    return (rect[0] + rect[2] / 2, rect[1] + rect[3] / 2)


def s_trio_drag(h):
    """Toggle, shift-drag three nodes across pan and zoom, undo, redo, save and reload."""
    script = ['state', 'scroll 20 15 50 40 n', 'state', 'scroll 20 0 50 40 cmd', 'state', 'capture base']
    a, b, c = (TRIO[k] for k in 'abc')
    cc = center(c); bc = center(b); ac = center(a)
    delta = (40, 30)
    script += [f'wmouse down {cc[0]} {cc[1]}', f'wmouse up {cc[0]} {cc[1]}', 'state',
               f'wshift down {bc[0]} {bc[1]}', f'wshift up {bc[0]} {bc[1]}', 'state', 'capture sel2',
               f'wshift down {ac[0]} {ac[1]}', f'wshift drag {ac[0] + delta[0]} {ac[1] + delta[1]}', 'state', 'capture during',
               f'wshift up {ac[0] + delta[0]} {ac[1] + delta[1]}', 'state', 'capture after',
               f'key 6 z {CMD}', 'state', f'key 6 Z {CMD | SHIFT}', 'state', f'key 1 s {CMD}', 'state']
    states, caps, doc, original, stderr = h.launch('trio-drag', TRIO_LINES, script, history=1000)
    s0, pan, zoom, click_c, sel_b, dragging, committed, undone, redone, saved = states
    check(s0.cursor == 0 and not s0.dirty and not s0.sel and s0.gesture == 'None', 'trio: initial state')
    expect_positions(s0, trio_positions(), 'trio initial')
    check(pan.offset != (0.0, 0.0) and zoom.ticks != 100, 'trio: pan and zoom did not change the camera')
    check(click_c.sel == {'c'} and sel_b.sel == {'b', 'c'}, f'trio: toggled selection {click_c.sel} {sel_b.sel}')
    check(dragging.gesture == 'Move' and dragging.latched and dragging.sel == {'a', 'b', 'c'}, 'trio: live drag state')
    moved = ('a', 'b', 'c')
    for ident, g in TRIO.items():
        x, y = dragging.scene[ident]
        want = (g[0] + delta[0], g[1] + delta[1]) if ident in moved else (g[0], g[1])
        check(abs(x - want[0]) < EPS and abs(y - want[1]) < EPS, f'trio: preview of {ident} is {(x, y)}, expected {want}')
    # Routes are reported in screen space: (world + offset) * scale.
    ra, rc = dragging.logical(*center(shifted(a, delta))), dragging.logical(*center(shifted(c, delta)))
    route = dragging.routes['e']
    check(all(abs(p - q) < EPS for p, q in zip(route, (*ra, *rc))), f'trio: rerouted connector {route}')
    check(dragging.hash == s0.hash and dragging.cursor == 0, 'trio: preview changed committed bytes')
    expect_positions(committed, trio_positions(delta, moved), 'trio committed')
    check(committed.cursor == 1 and committed.count == 1 and committed.dirty and committed.gesture == 'None', 'trio: commit state')
    check(committed.sel == {'a', 'b', 'c'} and committed.hash != s0.hash, 'trio: selection or bytes after commit')
    check(undone.hash == s0.hash and undone.cursor == 0, 'trio: undo is not byte exact')
    check(redone.hash == committed.hash and redone.cursor == 1, 'trio: redo is not byte exact')
    check(saved.diag == 'Saved' and not saved.dirty, 'trio: save did not complete')
    # Saved geometry and byte differences.
    new = lines_of(doc)
    old = original.split(b'\n')
    check(len(new) == len(old), 'trio: record count changed')
    for before_line, after_line in zip(old, new):
        if not before_line:
            continue
        item = json.loads(before_line)
        if item.get('kind') == 'element' and item['id'] in moved:
            visual = json.loads(after_line)['visual']
            g = TRIO[item['id']]
            check(abs(visual['x'] - (g[0] + delta[0])) < EPS and abs(visual['y'] - (g[1] + delta[1])) < EPS, 'trio: saved geometry')
            item['visual']['x'], item['visual']['y'] = visual['x'], visual['y']
            check(json.loads(after_line) == item, f'trio: unrelated fields of {item["id"]} changed')
        else:
            check(before_line == after_line, f'trio: unselected record changed: {before_line!r}')
    states2, _, _, _, _ = h.launch('trio-reload', [x.decode() for x in new if x], ['state'], history=1000)
    expect_positions(states2[0], trio_positions(delta, moved), 'trio reload')
    check(not states2[0].sel and states2[0].cursor == 0 and not states2[0].dirty, 'trio: reload started with leaked state')
    # Pixels: highlights appear for selected rectangles, follow the preview and vanish elsewhere.
    base_cap, sel_cap, during, post = caps['base'], caps['sel2'], caps['during'], caps['after']
    check(not marks_present(base_cap, zoom, [b, c]), 'trio: unselected frame already has marks')
    check(marks_present(sel_cap, sel_b, [b, c]), 'trio: selected corner marks missing')
    check(marks_present(during, dragging, [shifted(b, delta), shifted(c, delta)]), 'trio: preview marks missing')
    old_tl = dragging.logical(c[0], c[1])
    check(near(during.at(*old_tl), CLEAR), f'trio: moved node left a ghost at {during.at(*old_tl)}')
    check(near(post.at(*committed.logical(*corners(shifted(b, delta))[1])), YELLOW), 'trio: marks vanished after commit')
    # Negative control: the same predicate must reject a frame where highlights were suppressed.
    suppressed = False
    try:
        check(marks_present(base_cap, sel_b, [b, c]), 'suppressed highlight')
    except Failure:
        suppressed = True
    check(suppressed, 'trio: highlight suppression did not fail the pixel check')
    print(f'{h.mode} trio-drag: pixel and byte checks passed', flush=True)


def route_point(rect_a, rect_c, t):
    ax, ay = center(rect_a)
    cx, cy = center(rect_c)
    return (ax + (cx - ax) * t, ay + (cy - ay) * t)


def inside(point, rects):
    return any(r[0] <= point[0] < r[0] + r[2] and r[1] <= point[1] < r[1] + r[3] for r in rects)


def overlaps(rect, brush):
    return rect[0] <= brush[2] and rect[0] + rect[2] >= brush[0] and rect[1] <= brush[3] and rect[1] + rect[3] >= brush[1]


def s_marquee(h):
    """Marquee in several directions, shift base, Escape, select-all, modifiers, edge pick and mixed drag."""
    esc = '\x1b'
    rects = list(TRIO.values())
    exposed = route_point(TRIO['a'], TRIO['c'], 0.8)
    check(not inside(exposed, rects), 'fixture: chosen route point is covered')
    script = ['state',
              'wmouse down 380 200', 'wmouse drag 310 120', 'state', 'capture brush1', 'wmouse drag -20 100', 'state', 'wmouse up -20 100', 'state',
              'wshift down 380 300', 'wshift drag 10 10', 'state', f'key 53 {esc} 0', 'state', f'key 53 {esc} 0', 'state',
              f'key 0 a 0', 'state', f'key 0 a {CMD | SHIFT}', 'state', f'key 0 a {CMD}', 'state', f'key 53 {esc} 0',
              f'key 0 a {CTRL}', 'state', f'key 53 {esc} 0',
              f'wmouse down {exposed[0]} {exposed[1]}', 'state', 'capture edge', f'wmouse up {exposed[0]} {exposed[1]}',
              f'wmouse down {center(TRIO["b"])[0]} {center(TRIO["b"])[1]}', 'state', f'wmouse up {center(TRIO["b"])[0]} {center(TRIO["b"])[1]}',
              f'wmouse down {exposed[0]} {exposed[1]}', f'wmouse up {exposed[0]} {exposed[1]}',
              f'wshift down {center(TRIO["a"])[0]} {center(TRIO["a"])[1]}', f'wshift up {center(TRIO["a"])[0]} {center(TRIO["a"])[1]}', 'state',
              f'wmouse down {exposed[0]} {exposed[1]}', f'wmouse drag {exposed[0]} {exposed[1] + 40}', 'state', f'wmouse up {exposed[0]} {exposed[1] + 40}', 'state']
    states, caps, doc, original, _ = h.launch('marquee', TRIO_LINES, script, history=1000)
    (s0, brush1, brush2, released, shift_brush, escaped, cleared, bare, cmd_shift, cmd_a, ctrl_a, edge_pick, node_wins,
     toggled, mixed_live, mixed_done) = states
    check(not s0.sel, 'marquee: initial selection')
    check(brush1.gesture == 'Brush' and brush1.latched and brush1.brush == (310.0, 120.0, 380.0, 200.0), f'marquee: first brush {brush1.brush}')
    check(brush1.sel == {'c'}, f'marquee: first brush selected {brush1.sel}')
    check(near(caps['brush1'].at(345, 120), CYAN), 'marquee: live outline missing from the pixels')
    brush = (-20.0, 100.0, 380.0, 200.0)
    check(brush2.brush == brush, f'marquee: normalized brush {brush2.brush}')
    want = {k for k, g in TRIO.items() if overlaps(g, brush)}
    check(want == {'a', 'b', 'c'}, 'fixture: independent overlap')
    # The route crosses the brush in an exposed span, so the edge joins the set.
    check(brush2.sel == want | {'e'}, f'marquee: second brush {brush2.sel}')
    check(not ({'n1', 'n2', 'o'} & brush2.sel), 'marquee: other-page or opaque item selected')
    check(released.gesture == 'None' and released.sel == brush2.sel and released.hash == s0.hash, 'marquee: release changed state')
    check(shift_brush.gesture == 'Brush' and shift_brush.sel == released.sel | {'z'}, f'marquee: shift base {shift_brush.sel}')
    check(escaped.sel == released.sel and escaped.gesture == 'None', 'marquee: Escape did not restore the base')
    check(not cleared.sel, 'marquee: idle Escape did not clear')
    check(not bare.sel and not cmd_shift.sel, 'marquee: select-all accepted bare A or extra modifiers')
    every = {'z', 'a', 'b', 'c', 'e'}
    check(cmd_a.sel == every and ctrl_a.sel == every, f'marquee: select-all {cmd_a.sel} {ctrl_a.sel}')
    check(edge_pick.sel == {'e'} and edge_pick.gesture == 'Press', f'marquee: edge pick {edge_pick.sel}')
    check(near(caps['edge'].at(*edge_pick.logical(*exposed)), ORANGE), 'marquee: selected route is not tinted')
    check(node_wins.sel == {'b'}, 'marquee: a node must win over the route behind it')
    check(toggled.sel == {'a', 'e'}, f'marquee: toggle {toggled.sel}')
    check(mixed_live.gesture == 'Move' and mixed_live.latched, 'marquee: selected edge did not start a mixed drag')
    expect_positions(mixed_done, trio_positions((0, 40), ('a',)), 'marquee mixed drag')
    check(abs(mixed_live.scene['a'][1] - (TRIO['a'][1] + 40)) < EPS and abs(mixed_live.scene['c'][1] - TRIO['c'][1]) < EPS, 'marquee: preview moved the wrong nodes')
    check(mixed_done.cursor == 1 and mixed_done.sel == {'a', 'e'}, 'marquee: mixed drag history or selection')
    print(f'{h.mode} marquee: selection geometry checks passed', flush=True)


def s_dense(h):
    """65 movers of unequal size: select-all, one batch drag, bounded history of one entry."""
    grid = {}
    for i in range(65):
        grid[f'n{i}'] = ((i % 13) * 60, (i // 13) * 50, 30 + (i % 5) * 4, 20 + (i % 3) * 5)
    lines = HEADER + [node(k, 'p', *g) for k, g in grid.items()] + [edge('e', 'p', 'n0', 'n64')] + [
        node(f'm{i}', 'q', (i % 13) * 60, (i // 13) * 50, 30, 20) for i in range(65)]
    start = center(grid['n7'])
    d1, d2 = (12, 9), (-5, 4)
    s1 = (start[0] + d1[0], start[1] + d1[1])
    script = ['state', f'viewkey 0 a {CMD}', 'state', f'wmouse down {start[0]} {start[1]}', f'wmouse drag {start[0] + d1[0]} {start[1] + d1[1]}', 'state',
              f'wmouse up {start[0] + d1[0]} {start[1] + d1[1]}', 'state',
              f'wmouse down {s1[0]} {s1[1]}', f'wmouse drag {s1[0] + d2[0]} {s1[1] + d2[1]}', f'wmouse up {s1[0] + d2[0]} {s1[1] + d2[1]}', 'state',
              f'key 6 z {CMD}', 'state', f'key 6 z {CMD}', 'state', f'key 6 Z {CMD | SHIFT}', 'state']
    states, _, _, _, _ = h.launch('dense', lines, script, history=1)
    s0, selected, live, first, second, undo1, undo2, redo1 = states
    check(len(selected.sel) == 66 and selected.sel == {f'n{i}' for i in range(65)} | {'e'}, f'dense: select-all {len(selected.sel)}')
    for k, g in grid.items():
        x, y = live.scene[k]
        check(abs(x - g[0] - d1[0]) < EPS and abs(y - g[1] - d1[1]) < EPS, f'dense: preview of {k}')
    def positions(delta):
        out = {f'p/{k}': (g[0] + delta[0], g[1] + delta[1]) for k, g in grid.items()}
        out.update({f'q/m{i}': ((i % 13) * 60, (i // 13) * 50) for i in range(65)})
        return out
    expect_positions(first, positions(d1), 'dense first')
    expect_positions(second, positions((d1[0] + d2[0], d1[1] + d2[1])), 'dense second')
    check(first.cursor == 1 and second.cursor == 1 and second.count == 1, 'dense: limit one must evict the oldest batch')
    expect_positions(undo1, positions(d1), 'dense undo')
    check(undo1.cursor == 0 and undo2.cursor == 0 and undo2.hash == undo1.hash, 'dense: second undo must be a no-op')
    check(redo1.hash == second.hash, 'dense: redo is not byte exact')
    print(f'{h.mode} dense: 65 movers checked', flush=True)


def s_failures(h):
    """Failed batch, reserve failure, lost focus, native responder change, stale and failed saves."""
    far = node('far', 'p', 0, 0, 10, 10, raw='"x":999999995,"y":0')
    lines = HEADER + [node('z', 'p', 0, 0, 40, 30), node('a', 'p', 100, 100, 60, 40), far]
    z, a = (20, 15), (130, 120)
    script = ['state', f'key 0 a {CMD}', f'wmouse down {z[0]} {z[1]}', f'wmouse drag {z[0] + 10} {z[1]}', 'state', f'wmouse up {z[0] + 10} {z[1]}', 'state',
              'wmouse down 700 500', 'wmouse up 700 500',
              f'wmouse down {z[0]} {z[1]}', f'wmouse up {z[0]} {z[1]}',
              f'wshift down {a[0]} {a[1]}', f'wshift up {a[0]} {a[1]}', 'state',
              'failreserve', f'wmouse down {z[0]} {z[1]}', f'wmouse drag {z[0] + 20} {z[1]}', f'wmouse up {z[0] + 20} {z[1]}', 'failreserve off', 'state',
              f'wmouse down {z[0]} {z[1]}', f'wmouse drag {z[0] + 20} {z[1]}', 'blur', 'state', f'wmouse up {z[0] + 20} {z[1]}', 'focus', 'state',
              f'wmouse down {z[0]} {z[1]}', f'wmouse drag {z[0] + 20} {z[1]}', 'resign', 'state', f'wmouse up {z[0] + 20} {z[1]}', 'become', 'state',
              f'wmouse down {z[0]} {z[1]}', f'wmouse drag {z[0] + 20} {z[1]}', f'wmouse up {z[0] + 20} {z[1]}', 'state',
              'conflict', f'key 1 s {CMD}', 'state', f'key 6 z {CMD}', 'state']
    replacement = HEADER + [node('r', 'p', 5, 5, 20, 20)]

    def prepare(d, doc):
        other = d / 'parent-replacement'
        other.mkdir()
        (other / 'doc.jsonl').write_text('\n'.join(replacement) + '\n')

    states, _, doc, original, stderr = h.launch('failures', lines, script, history=1000, before=prepare)
    (s0, live, rejected, cleared_sel, reserve, blurred, refocused, resigned, became, committed, conflict, undone) = states
    pos = {'p/z': (0, 0), 'p/a': (100, 100), 'p/far': (999999995, 0)}
    check(live.gesture == 'Move' and live.scene['z'] == (10.0, 0.0) and live.scene['far'][0] == 1000000005.0, 'failures: preview of the offscreen mover')
    check(rejected.hash == s0.hash and rejected.cursor == 0 and rejected.count == 0 and rejected.gesture == 'None', 'failures: failed second target changed the document')
    expect_positions(rejected, pos, 'failures rejected')
    check(rejected.sel == {'z', 'a', 'far'}, f'failures: selection after refusal {rejected.sel}')
    check(cleared_sel.sel == {'z', 'a'}, f'failures: rebuilt selection {cleared_sel.sel}')
    check(reserve.hash == s0.hash and reserve.cursor == 0 and reserve.sel == {'z', 'a'}, 'failures: reserve failure published')
    check(blurred.gesture == 'None' and not blurred.focused and blurred.hash == s0.hash, 'failures: blur did not cancel')
    check(refocused.focused and refocused.cursor == 0 and refocused.hash == s0.hash, 'failures: release after blur edited')
    check(resigned.gesture == 'None' and not resigned.focused and became.focused, 'failures: native responder change did not cancel')
    check(committed.cursor == 1 and committed.nodes['p/z'][0] == 20.0, 'failures: later drag did not commit exactly once')
    check(conflict.diag == 'Save conflict: source changed' and conflict.dirty and conflict.cursor == 1, f'failures: stale save {conflict.diag!r}')
    check(undone.cursor == 0 and undone.nodes['p/z'] == (0.0, 0.0), 'failures: dirty edit is not undoable after a conflict')
    check((doc.parent.parent / 'parent-aside' / 'doc.jsonl').read_bytes() == original, 'failures: conflict changed the original file')
    check(doc.read_text().strip().split('\n') == replacement, 'failures: conflict overwrote the replacement file')
    print(f'{h.mode} failures: atomic refusal, cancellation and stale save checked', flush=True)
    # A publication failure keeps the edit dirty and the file untouched.
    lines2 = HEADER + [node('z', 'p', 0, 0, 40, 30)]
    script2 = [f'wmouse down {z[0]} {z[1]}', f'wmouse drag {z[0] + 30} {z[1]}', f'wmouse up {z[0] + 30} {z[1]}', 'env fail_publish',
               f'key 1 s {CMD}', 'state', 'env clear', f'key 1 s {CMD}', 'state']
    states2, _, doc2, original2, _ = h.launch('publish-failure', lines2, script2, history=1000)
    failed, saved = states2
    check(failed.diag == 'Save failed' and failed.dirty, 'failures: publication failure lost the dirty state')
    check(saved.diag == 'Saved' and not saved.dirty and doc2.read_bytes() != original2, 'failures: retry did not save')
    check(json.loads(doc2.read_text().split('\n')[3])['visual']['x'] == 30, 'failures: saved geometry after retry')


def s_history(h):
    """Limits 0, 1 and 1000 with variable length coordinate tokens."""
    raw = ['"x":1e-100,"y":0', '"x":123456789.123456,"y":-0.0', '"x":-7,"y":0.5']
    lines = HEADER + [node(f'n{i}', 'p', 0, 0, 30, 20, raw=r) for i, r in enumerate(raw)]
    positions = [(1e-100, 0), (123456789.123456, 0), (-7, 0.5)]
    # Nodes sit far apart in x, so press on the first node, which is visible near the origin.
    script = ['state', f'key 0 a {CMD}']
    for k in range(3):
        step = 40
        px = 15 + k * step
        script += [f'wmouse down {px} 10', f'wmouse drag {px + step} 10', f'wmouse up {px + step} 10', 'state']
    script += [f'key 6 z {CMD}', 'state'] * 3 + [f'key 6 Z {CMD | SHIFT}', 'state'] * 3
    for limit in (0, 1, 1000):
        states, _, doc, _, _ = h.launch(f'history-{limit}', lines, script, history=limit)
        s0, m1, m2, m3 = states[0], states[1], states[2], states[3]
        undos, redos = states[4:7], states[7:10]
        check(m3.cursor == m3.count == min(limit, 3), f'history {limit}: count {m3.count}')
        check(all(s.hash != s0.hash for s in (m1, m2, m3)), f'history {limit}: moves did not change bytes')
        if limit == 0:
            check(all(u.hash == m3.hash and u.cursor == 0 for u in undos), 'history 0: undo must not travel')
        elif limit == 1:
            check(undos[0].hash == m2.hash and undos[1].hash == m2.hash, 'history 1: only the newest batch is retained')
        else:
            check(undos[0].hash == m2.hash and undos[1].hash == m1.hash and undos[2].hash == s0.hash,
                  'history 1000: undo is not byte exact across variable-length tokens')
            check(redos[2].hash == m3.hash and redos[0].hash == m1.hash, 'history 1000: redo is not byte exact')
        check(all(0 <= s.cursor <= min(limit, 3) for s in states[1:]), f'history {limit}: cursor out of bounds')
    print(f'{h.mode} history: limits 0, 1 and 1000 checked', flush=True)


def s_small(h):
    """Empty, singleton and overlapping pages tolerate every gesture without leaking state."""
    empty = HEADER
    states, _, doc, original, _ = h.launch('empty', empty, ['state', f'key 0 a {CMD}', 'state', 'wmouse down 100 100', 'wmouse drag 200 200', 'state', 'wmouse up 200 200', 'state'])
    check(all(not s.sel for s in states) and doc.read_bytes() == original, 'empty: spurious selection or edit')
    one = HEADER + [node('only', 'p', 50, 50, 80, 40)]
    states, _, doc, original, _ = h.launch('singleton', one, ['state', 'wmouse down 60 60', 'wmouse up 60 60', 'state', f'key 53 \x1b 0', 'state',
                                                              'wmouse down 60 60', 'wmouse drag 62 60', 'wmouse up 62 60', 'state'])
    check(states[1].sel == {'only'} and not states[2].sel and states[3].cursor == 0, 'singleton: click, Escape or subthreshold drag misbehaved')
    check(states[3].nodes['p/only'] == (50.0, 50.0) and doc.read_bytes() == original, 'singleton: subthreshold drag edited')
    over = HEADER + [node('back', 'p', 0, 0, 100, 100), node('front', 'p', 50, 50, 100, 100), node('other', 'q', 0, 0, 100, 100)]
    states, _, _, _, _ = h.launch('overlap', over, ['state', 'wmouse down 75 75', 'wmouse up 75 75', 'state', 'wmouse down 10 10', 'wmouse drag 17 10', 'wmouse up 17 10', 'state'])
    check(states[1].sel == {'front'} and states[2].sel == {'back'} and states[2].nodes['p/back'] == (7.0, 0.0), 'overlap: topmost hit')
    check(states[2].nodes['q/other'] == (0.0, 0.0) and states[2].nodes['p/front'] == (50.0, 50.0), 'overlap: page isolation')
    print(f'{h.mode} small pages: checked', flush=True)


def main():
    if len(sys.argv) != 4 or sys.argv[1] not in ('none', 'speed'):
        raise ValueError('usage: native.py none|speed RUN_DIRECTORY LOG_DIRECTORY')
    raven = (ROOT / '.raven').resolve(strict=True)
    run, logs = Path(sys.argv[2]).resolve(), Path(sys.argv[3]).resolve()
    if not run.is_relative_to(raven) or not logs.is_relative_to(raven):
        raise ValueError('native directories must stay inside Raven home')
    h = Harness(sys.argv[1], run, logs)
    for scenario in (s_trio_drag, s_marquee, s_dense, s_failures, s_history, s_small):
        scenario(h)
    print(f'{h.mode}: all native multi-selection scenarios passed', flush=True)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, KeyError, IndexError, Failure, subprocess.SubprocessError) as exc:
        print(f'native multi-selection failed: {type(exc).__name__}: {exc}', file=sys.stderr, flush=True)
        sys.exit(1)
