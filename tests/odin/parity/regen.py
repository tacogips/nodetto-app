#!/usr/bin/env python3
"""Regenerate docs/odin-parity/ledger.jsonl and production.jsonl from Git.

Reads only local Git objects at L and O. It never touches roots.jsonl digests,
sources, capabilities or obligations, and it never marks anything verified.
Review the diff, then run check.py --checkpoint.

  python3 -B tests/odin/parity/regen.py            # write both tables
  python3 -B tests/odin/parity/regen.py --print    # show unclaimed markers only
"""

import collections
import json
import sys

import check

FILES = {
    "M": "odin/cmd/nodetto/main.odin",
    "C": "odin/cmd/nodetto/commands.odin",
    "H": "odin/cmd/nodetto/host/host.odin",
    "P": "odin/cmd/nodetto/host/page.odin",
    "E": "odin/editor/page.odin",
    "L": "odin/editor/limit.odin",
    "V": "odin/viewport/viewport.odin",
}

# id file kind state entry guard transition outcome  (exact 1-based lines at O)
# kind: cli, gesture, error, probe, config. state: exposed or internal.
PRODUCTION = """
cli.main.args-dispatch M cli exposed 7 8 9 9
cli.main.no-args-window M cli exposed 7 8 11 11
cli.main.exit-status M error exposed 14 16 15 16
cli.path.split-relative C cli exposed 24 26 26 26
cli.path.split-root C cli exposed 24 27 27 27
cli.open.args.arity-invalid C error exposed 31 32 32 32
cli.open.args.empty-file-invalid C error exposed 31 33 33 33
cli.open.args.page-option C cli exposed 31 34 35 36
cli.open.args.page-invalid C error exposed 31 35 35 35
cli.open.args.file-only C cli exposed 31 34 38 38
cli.command.no-args C error exposed 41 42 42 42
cli.open.usage-error C error exposed 43 45 45 45
cli.open.run C cli exposed 43 44 55 55
cli.open.load-failure C error exposed 43 48 47 48
cli.open.no-pages C error exposed 43 51 51 51
cli.open.default-page C cli exposed 43 50 52 52
cli.open.nonactivating-env C cli internal 43 54 54 55
cli.inspect.arity-invalid C error exposed 57 58 59 59
cli.validate.arity-invalid C error exposed 57 58 59 59
cli.move.arity-invalid C error exposed 57 60 61 61
cli.command.unknown C error exposed 57 62 63 63
cli.source.load-failure C error exposed 65 67 66 67
cli.validate.run C cli exposed 57 69 69 69
cli.inspect.run C cli exposed 57 70 72 80
cli.inspect.encode-failure C error exposed 70 78 77 78
cli.move.invalid-coordinates C error exposed 57 83 82 83
cli.move.invalid-move C error exposed 57 85 84 85
cli.move.destination-option C cli exposed 57 90 92 94
cli.move.destination-open-failure C error exposed 57 96 94 96
cli.move.save-saved C cli exposed 57 99 98 100
cli.move.save-unchanged C cli exposed 57 99 98 101
cli.move.save-failed C error exposed 57 99 98 102
host.pointer.down H gesture exposed 27 32 42 42
host.pointer.drag H gesture exposed 27 33 42 42
host.pointer.up H gesture exposed 27 34 42 42
host.pointer.ignored-kind H gesture exposed 27 35 35 35
host.focus.route H gesture exposed 45 48 51 51
host.scroll.zoom H gesture exposed 54 57 61 61
host.key.undo-redo H gesture exposed 65 71 77 78
host.key.unhandled H gesture exposed 65 72 72 72
host.scene.begin-frame-failure H error exposed 81 82 82 82
host.scene.invalid-connector H error exposed 81 85 84 85
host.scene.invalid-strips H error exposed 81 89 88 89
host.scene.edge-highlight H gesture exposed 81 91 91 91
host.scene.connector-decoration-failure H error exposed 81 95 93 95
host.scene.node-geometry-failure H error exposed 81 99 98 99
host.scene.node-decoration-failure H error exposed 81 100 100 100
host.scene.selection-geometry-failure H error exposed 81 104 103 104
host.scene.selection-decoration-failure H error exposed 81 108 107 108
host.scene.commit-failure H error exposed 81 112 112 112
host.draw.build-failure H error exposed 116 119 119 119
host.draw.paint-failure H error exposed 116 125 124 125
host.run.entry H cli exposed 130 132 132 132
host.run.history-limit-override H cli internal 135 136 137 137
host.run.painter-failure H error exposed 135 144 144 144
host.run.hook-pointer H gesture exposed 135 148 148 148
host.run.hook-focus H gesture exposed 135 149 149 149
host.run.hook-scroll H gesture exposed 135 150 150 150
host.run.hook-key H gesture exposed 135 151 151 151
host.run.window-failure H error exposed 135 155 153 155
host.run.success H cli exposed 135 153 153 156
page.pointer.down-select-node P gesture exposed 50 56 56 85
page.pointer.clear-selection P gesture exposed 50 54 55 55
page.pointer.connector-hit P gesture exposed 50 74 75 75
page.pointer.drag P gesture exposed 50 81 81 85
page.pointer.release P gesture exposed 50 82 82 85
page.pointer.ignored-kind P gesture exposed 50 83 83 83
page.focus.change P gesture exposed 88 90 90 91
page.scroll.pan P gesture exposed 94 97 100 101
page.scroll.zoom P gesture exposed 94 97 99 101
page.key.ignored P gesture exposed 104 106 106 106
page.key.save P gesture exposed 104 107 109 119
page.key.save-saved P gesture exposed 104 109 111 111
page.key.save-unchanged P gesture exposed 104 109 112 112
page.key.save-stale P error exposed 104 109 113 113
page.key.save-postcommit-failed P error exposed 104 109 114 114
page.key.save-failed P error exposed 104 109 115 115
page.key.save-diagnostic-print P error exposed 104 117 109 117
page.key.modifier-reject P gesture exposed 104 121 121 121
page.key.undo P gesture exposed 104 122 123 125
page.key.redo-shift P gesture exposed 104 123 123 125
page.key.redo-meta-y P gesture exposed 104 124 124 125
page.key.unhandled P gesture exposed 104 124 124 124
page.draw.frame P gesture exposed 129 135 182 188
page.draw.endpoint-missing P error exposed 129 151 151 151
page.draw.connector-highlight P gesture exposed 129 156 156 159
page.draw.selection-border P gesture exposed 129 174 175 178
page.preview.start P cli internal 191 195 195 195
page.preview.tick-complete P cli internal 198 201 202 203
page.preview.tick-timeout P error internal 198 204 205 205
page.preview.close P cli internal 209 211 212 212
page.run.entry P cli internal 508 512 512 512
page.run.invalid-page P error exposed 508 523 523 524
page.run.painter-failure P error exposed 508 533 533 533
page.run.hooks P gesture exposed 508 538 539 539
page.run.window-failure P error exposed 508 541 540 541
page.run.preview-incomplete P error internal 508 544 544 544
page.run.preview-report P cli internal 508 542 546 546
page.run.success P cli exposed 508 540 540 556
config.page-probe-default-off P config internal 14 14 14 14
probe.page-draw-and-session P probe internal 215 215 215 505
probe.page-run-config P probe internal 513 513 513 522
probe.page-run-report P probe internal 548 548 548 555
editor.page.init-parse-failure E error exposed 21 23 23 23
editor.page.init-page-not-found E error exposed 21 26 25 26
editor.page.init-history-limit E gesture exposed 21 27 27 27
editor.page.destroy E gesture exposed 30 31 34 35
editor.page.scene-preview E gesture exposed 39 41 42 44
editor.page.cancel E gesture exposed 47 47 47 47
editor.page.blur E gesture exposed 48 48 48 48
editor.page.focus E gesture exposed 49 49 49 49
editor.page.begin-rejected E error exposed 51 52 52 52
editor.page.begin-hit-box-select E gesture exposed 51 57 58 61
editor.page.begin-miss E gesture exposed 51 56 56 64
editor.page.move-preview E gesture exposed 67 68 69 71
editor.page.move-rejected E error exposed 67 68 68 68
editor.page.move-drag-origin-rejected E error exposed 67 70 69 70
editor.page.release-commit E gesture exposed 75 76 80 102
editor.page.release-rejected-unfocused E error exposed 75 76 76 76
editor.page.release-move-rejected E error exposed 75 78 78 78
editor.page.release-unchanged E gesture exposed 75 79 79 79
editor.page.release-candidate-rejected E error exposed 75 81 80 81
editor.page.release-history-disabled E gesture exposed 75 82 101 102
editor.page.release-history-capture-failure E error exposed 75 84 83 84
editor.page.release-history-alloc-failure E error exposed 75 87 86 87
editor.page.release-history-truncate-redo E gesture exposed 75 90 90 91
editor.page.release-history-evict-oldest E gesture exposed 75 92 93 96
editor.page.release-history-record E gesture exposed 75 98 98 99
editor.page.pan E gesture exposed 106 107 108 110
editor.page.pan-rejected E error exposed 106 107 107 107
editor.page.pan-overflow E error exposed 106 109 108 109
editor.page.zoom E gesture exposed 114 115 116 118
editor.page.zoom-rejected-state E error exposed 114 115 115 115
editor.page.zoom-rejected-request E error exposed 114 117 116 117
editor.page.travel-seek E gesture exposed 122 123 125 130
editor.page.travel-unfocused E error exposed 122 123 123 123
editor.page.travel-nothing E error exposed 122 126 125 126
editor.page.travel-restore-failure E error exposed 122 129 128 129
editor.page.undo E gesture exposed 133 133 133 133
editor.page.redo E gesture exposed 134 134 134 134
editor.history-limit.parse-empty L error exposed 11 12 12 12
editor.history-limit.parse-nondecimal L error exposed 11 15 15 15
editor.history-limit.parse-over-max L error exposed 11 17 17 17
editor.history-limit.parse-ok L cli exposed 11 13 16 19
editor.history-limit.env L cli exposed 22 24 23 25
editor.history-limit.set-rejected L error exposed 30 31 31 31
editor.history-limit.set-applied L cli internal 30 34 33 40
editor.history.entry-at L cli internal 44 45 46 46
viewport.zoom-to V gesture exposed 12 15 20 24
viewport.zoom-to-rejected V error exposed 12 15 18 18
viewport.drag-origin V gesture exposed 28 29 30 30
viewport.drag-origin-rejected V error exposed 28 29 29 29
viewport.hit-box V gesture exposed 34 36 38 38
viewport.hit-box-rejected V error exposed 34 36 37 37
"""

TASKS = {
    "root.packages.ir": "P0 ir-jsonl: extract identity, schema, migration and canonical format claims",
    "root.packages.io": "P0 ir-jsonl: extract JSONL read and write, import and export adapter behaviour",
    "root.apps.cli": "P0 cli-roundtrips: extract commands, options, exit codes and file effects",
    "root.crates.native": "P0 save-conflicts: extract native open, save and conflict behaviour",
    "root.test-fixtures": "P0 ir-jsonl: bind fixture to the capability it exercises",
    "root.apps.desktop": "P1 editor-gestures: extract open, edit, history, menu and clipboard behaviour",
    "root.packages.core": "P1 editor-gestures: extract selection, routing, history, text and edit operations",
    "root.packages.ui-solid": "P1 editor-gestures: extract renderer, text, clipboard and menu behaviour",
    "root.docs": "P1 editor-gestures: extract documented user-visible behaviour",
    "root.packages.cad-kernel": "P2 diagram-families: extract kernel behaviour",
    "root.packages.nmesh": "P2 diagram-families: extract mesh behaviour",
    "root.examples": "P2 diagram-families: bind example to a family capability",
    "root.formal": "P2 formal-links: map model to a capability and its Lean or Quint obligation",
    "root.design-docs": "P2 diagram-families: extract specified behaviour and mark superseded text",
    "root.packages.collab": "P3 serve-collab-capture: extract sync, presence and reconnect behaviour",
    "root.crates.capture": "P3 serve-collab-capture: extract capture behaviour",
    "root.impl-plans": "P3 plan-triage: classify as supporting with a reason or extract claims",
    "root.rest": "P3 packaging: extract build, tooling and packaging behaviour",
}


def build_ledger(git, data):
    tree = git.tree(check.REVS["L"])
    roots = {r["id"]: r for r in data["roots"]}
    oids = {p: v[1] for p, v in tree.items()}
    leaf, _counts, _errs = check.partition(roots, sorted(tree), oids)
    by_path = collections.defaultdict(list)
    for src in data["sources"]:
        if src["rev"] == "L":
            by_path[src["path"]].append(src)
    rows = []
    for path in sorted(tree):
        mode, oid = tree[path]
        srcs = sorted(by_path.get(path, []), key=lambda s: s["id"])
        rid = leaf[path]
        row = {"path": path, "git_oid": oid, "mode": mode, "root": rid,
               "state": "mapped" if srcs else "unextracted",
               "source_ids": [s["id"] for s in srcs],
               "extracted_spans": sorted("%d-%d" % (s["start"], s["end"]) for s in srcs),
               "file_lines": None, "next_task": TASKS[rid], "reason": "",
               "consumers": []}
        if srcs:
            lines = git.lines(check.REVS["L"], path)
            row["file_lines"] = len(lines) if lines is not None else None
            row["next_task"] = "continue extraction of the remaining lines; " + TASKS[rid]
        rows.append(row)
    return rows


def build_production(git):
    revision = check.REVS["O"]
    tree = git.tree(revision)
    rows = []
    for raw in PRODUCTION.strip().split("\n"):
        rid, key, kind, state, entry, guard, trans, outcome = raw.split()
        path = FILES[key]
        lines = git.lines(revision, path)
        numbers = [int(entry), int(guard), int(trans), int(outcome)]
        for number in numbers:
            if not 1 <= number <= len(lines):
                raise SystemExit("regen: %s cites line %d outside %s" % (rid, number, path))
        row = {"id": rid, "kind": kind, "state": state, "path": path,
               "blob": tree[path][1], "entry": numbers[0], "guard": numbers[1],
               "transition": numbers[2], "outcome": numbers[3],
               "guard_text": lines[numbers[1] - 1].strip(),
               "transition_text": lines[numbers[2] - 1].strip(),
               "outcome_text": lines[numbers[3] - 1].strip()}
        rows.append(row)
    return sorted(rows, key=lambda r: r["id"])


def dump(path, rows):
    text = "".join(json.dumps(r, separators=(",", ":")) + "\n" for r in rows)
    path.write_text(text, encoding="utf-8")


def main(argv):
    git = check.Git(check.ROOT)
    data = check.load()
    production = build_production(git)
    if "--print" in argv:
        print("production rows: %d" % len(production))
        return 0
    dump(check.MANIFESTS / "production.jsonl", production)
    dump(check.MANIFESTS / "ledger.jsonl", build_ledger(git, data))
    print("wrote production.jsonl (%d rows) and ledger.jsonl" % len(production))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
