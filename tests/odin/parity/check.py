#!/usr/bin/env python3
"""Offline, fail-closed integrity check for the Nodetto parity manifests.

Reads docs/odin-parity/*.jsonl, validates them against the frozen legacy
commit (L) and the Odin production commit (O) using local git plumbing only,
runs in-memory negative mutations, and prints deterministic totals.

Modes: default and --release exit 3 (PENDING) while any path is unextracted,
any capability is unverified or any release gate lacks retained evidence;
--checkpoint exits 0 after the inventory integrity checks and still prints
PENDING; --list-pending prints the unextracted ledger rows and exits 3. A
structural error, failed selftest or unknown argument exits 1. No flag or
environment variable can force 0, and a gate evidence file is rejected.

Success means the tracking data is internally consistent and anchored in git.
It never means a capability is migrated: every release state is derived as
pending, and no manifest field can carry a pass.
"""

import collections
import copy
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

L = "29f34c14c196cafe52ee4da996920f050924f308"
O = "5e700e0d489271a830a3f495cd88d82a8f5a7c02"
REVS = {"L": L, "O": O}
L_TOTAL = 3305
ROOT = Path(__file__).resolve().parents[3]
MANIFESTS = ROOT / "docs" / "odin-parity"

REGULAR_MODES = ("100644", "100755")
ROOT_STATUS = ("pending-extraction",)
LEDGER_STATES = ("unextracted", "mapped", "supporting")
PROD_KINDS = ("cli", "gesture", "error", "probe", "config")
PROD_STATES = ("exposed", "internal")
EXIT_OK, EXIT_STRUCTURE, EXIT_PENDING = 0, 1, 3
ROLES = ("doc", "code", "test", "formal")
CLAIMS = {"documented": "doc", "implemented": "code", "tested": "test"}
ORIGINS = ("legacy", "odin-only")
REPLACEMENTS = ("port", "adapt", "redesign", "pending-legacy-mapping")
PRIORITY = {"P0": 0, "P1": 1, "P2": 2, "P3": 3}
REACH_STATES = ("absent", "internal", "partial", "exposed")
ROUTE_KEYS = ("entry", "guard", "transition", "effect")
UNMET_KINDS = ("lean", "quint", "negative", "replay", "journey", "gate")
GENERIC_WORDS = ("all", "misc", "other", "generic", "wrapper", "everything", "*")
MACHINE_PATH = re.compile(r"(/Users/|/Volumes/|/private/|/home/)")

NONE = type(None)
SPEC = {
    "roots": {"id": str, "prefix": str, "parent": str, "count": (int, NONE),
              "status": str, "reason": str, "digest": str},
    "sources": {"id": str, "rev": str, "path": str, "start": int, "end": int,
                "anchor": str, "role": str},
    "capabilities": {"id": str, "surface": str, "object": str, "action": str,
                     "variant": str, "condition": str, "precondition": str,
                     "input": str, "result": str, "preserved": str,
                     "origin": str, "replacement": str, "priority": str,
                     "deps": list, "token": str},
    "links": {"id": str, "cap": str, "src": str, "claim": str},
    "reach": {"id": str, "state": str, "route": (dict, NONE), "searched": list,
              "gaps": str},
    "obligations": {"id": str, "lean": str, "quint": str, "negative": str,
                    "replay": str, "journey": str, "gate": str, "existing": list},
    "ledger": {"path": str, "git_oid": str, "mode": str, "root": str, "state": str,
               "source_ids": list, "extracted_spans": list, "file_lines": (int, NONE),
               "next_task": str, "reason": str, "consumers": list},
    "production": {"id": str, "kind": str, "state": str, "path": str, "blob": str,
                   "entry": int, "guard": int, "transition": int, "outcome": int,
                   "guard_text": str, "transition_text": str, "outcome_text": str},
}
KEYS = {"ledger": "path"}

# Odin production files scanned for dispatch, guard and error markers at O.
# Every marker line must be an exact cited line of a production row.
SCAN_FILES = (
    "odin/cmd/nodetto/main.odin", "odin/cmd/nodetto/commands.odin",
    "odin/cmd/nodetto/host/host.odin", "odin/cmd/nodetto/host/page.odin",
    "odin/editor/page.odin", "odin/editor/limit.odin", "odin/viewport/viewport.odin",
)
MARKERS = tuple(re.compile(p) for p in (
    r"eprintln\(", r"fmt\.println\(", r"os\.get_env\(", r"os\.exit\(",
    r"args\[0\] ==", r"^\s*case\b[^\n]*:", r"hooks\.\w+\s*=", r"^\w+ :: proc"))
PROBE_FLAG = "NODETTO_PAGE_PROBE"
# Independent pins for the reachable production actions (CLI actions and
# options, open and edit gestures, error branches).
REQUIRED_PRODUCTION = (
    "cli.main.no-args-window", "cli.open.args.page-option", "cli.open.args.arity-invalid",
    "cli.open.usage-error", "cli.open.load-failure", "cli.open.no-pages",
    "cli.validate.run", "cli.inspect.run", "cli.move.destination-option",
    "cli.move.invalid-coordinates", "cli.move.save-saved", "cli.move.save-failed",
    "cli.command.unknown", "page.key.save", "page.key.save-saved",
    "page.key.save-stale", "page.key.save-postcommit-failed", "page.key.save-failed",
    "page.key.undo", "page.key.redo-shift", "page.key.redo-meta-y",
    "page.pointer.down-select-node", "page.pointer.drag", "page.pointer.release",
    "page.pointer.connector-hit", "page.scroll.pan", "page.scroll.zoom",
    "page.focus.change", "page.run.invalid-page", "editor.page.begin-hit-box-select",
    "editor.page.move-preview", "editor.page.release-commit", "editor.page.zoom",
    "editor.history-limit.parse-over-max", "editor.history-limit.env",
    "viewport.zoom-to", "viewport.drag-origin", "viewport.hit-box",
    "config.page-probe-default-off", "probe.page-draw-and-session",
)

# Independent pins. They are deliberately repeated here so that editing a
# manifest alone cannot silently change reviewed semantic mappings.
EXPECTED_CAPABILITIES = 72
REQUIRED_IDS = (
    "cli.arrange.check", "cli.bpmn.export-check", "cli.ddl.check",
    "cli.ddl.strict", "cli.format.write", "cli.inspect.run",
    "cli.lint.strict.rejected", "cli.move.run", "cli.open.page-option",
    "cli.sample.run", "cli.table.create.csv", "cli.validate.run",
    "desktop.history.redo.shift-meta-z", "desktop.history.undo.ctrl-z",
    "desktop.history.undo.meta-z", "desktop.page.save.meta-s",
)
PINNED_LINKS = {
    "cli.ddl.check": ("L.cli.ddl-check", "L.cli.ddl-drift-exit"),
    "cli.ddl.strict": ("L.cli.ddl-strict",),
    "desktop.history.undo.meta-z": ("L.hist.undo",),
    "desktop.history.undo.ctrl-z": ("L.hist.ctrl",),
    "cli.move.run": ("O.cmd-plan",),
}
PINNED_REACH = {
    "cli.ddl.emit": "absent",
    "cli.format.write": "absent",
    "cli.validate.run": "partial",
    "cli.inspect.run": "partial",
    "cli.move.run": "exposed",
    "desktop.history.undo.meta-z": "exposed",
    "desktop.history.undo.ctrl-z": "absent",
    "desktop.history.guard.composing": "absent",
}


class Git:
    """Read-only local git access with replacement objects disabled."""

    def __init__(self, root):
        self.root = str(root)
        self.env = dict(os.environ)
        self.env["GIT_NO_REPLACE_OBJECTS"] = "1"
        self.env["GIT_NO_LAZY_FETCH"] = "1"
        self.env["GIT_TERMINAL_PROMPT"] = "0"
        self._trees = {}
        self._lines = {}

    def run(self, *args):
        proc = subprocess.run(
            ["git", "--no-replace-objects", "-C", self.root] + list(args),
            capture_output=True, env=self.env)
        return proc.returncode, proc.stdout

    def commit_ok(self, rev):
        code, out = self.run("rev-parse", "--verify", "--quiet", rev + "^{commit}")
        return code == 0 and out.decode("ascii", "replace").strip() == rev

    def tree(self, rev):
        if rev in self._trees:
            return self._trees[rev]
        result = {}
        code, out = self.run("ls-tree", "-rz", "--full-tree", rev)
        if code == 0:
            for entry in out.split(b"\0"):
                if not entry:
                    continue
                meta, path = entry.split(b"\t", 1)
                mode, _kind, oid = meta.split(b" ")
                result[path.decode("utf-8", "surrogateescape")] = (
                    mode.decode("ascii"), oid.decode("ascii"))
        self._trees[rev] = result
        return result

    def lines(self, rev, path):
        key = (rev, path)
        if key in self._lines:
            return self._lines[key]
        entry = self.tree(rev).get(path)
        result = None
        if entry is not None and entry[0] in REGULAR_MODES:
            code, out = self.run("show", entry[1])
            if code == 0:
                parts = out.decode("utf-8", "replace").split("\n")
                if parts and parts[-1] == "":
                    parts.pop()
                result = parts
        self._lines[key] = result
        return result


class DuplicateKey(ValueError):
    pass


def _no_duplicates(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise DuplicateKey("duplicate key %r" % key)
        out[key] = value
    return out


def parse_jsonl(text, name):
    rows, errs = [], []
    lines = text.split("\n")
    for number, line in enumerate(lines, 1):
        if line == "":
            if number != len(lines):
                errs.append("%s:%d: blank line" % (name, number))
            continue
        try:
            row = json.loads(line, object_pairs_hook=_no_duplicates)
        except ValueError as exc:
            errs.append("%s:%d: %s" % (name, number, exc))
            continue
        if not isinstance(row, dict):
            errs.append("%s:%d: row is not an object" % (name, number))
            continue
        rows.append(row)
    return rows, errs


def load(directory=MANIFESTS):
    data = {"_load": []}
    for name in SPEC:
        path = directory / (name + ".jsonl")
        if not path.is_file():
            data["_load"].append("missing manifest file %s.jsonl" % name)
            data[name] = []
            continue
        rows, errs = parse_jsonl(path.read_text(encoding="utf-8"), name + ".jsonl")
        data[name] = rows
        data["_load"].extend(errs)
    if (directory / "evidence.jsonl").exists():
        data["evidence"] = [{"file": "evidence.jsonl"}]
    return data


def index_rows(name, rows, add):
    spec = SPEC[name]
    seen = {}
    for position, row in enumerate(rows, 1):
        label = "%s row %d" % (name, position)
        keys = set(row)
        for key in sorted(keys - set(spec)):
            add("%s: unknown field %r" % (label, key))
        for key in sorted(set(spec) - keys):
            add("%s: missing field %r" % (label, key))
        good = keys == set(spec)
        if good:
            for key, kind in spec.items():
                value = row[key]
                kinds = kind if isinstance(kind, tuple) else (kind,)
                if isinstance(value, bool) or not isinstance(value, kinds):
                    add("%s: field %r has the wrong type" % (label, key))
                    good = False
        if not good:
            continue
        key = row[KEYS.get(name, "id")]
        if key == "":
            add("%s: empty id" % label)
            continue
        if key in seen:
            add("%s: duplicate id %r" % (label, key))
            continue
        seen[key] = row
    return seen


def partition(roots, paths, oids=None):
    oids = oids or {}
    """Assign every git path to exactly one leaf rule."""
    errs = []
    tops = [r for r in roots.values() if r["parent"] == ""]
    rests = [r for r in tops if r["prefix"] == "*"]
    if len(rests) != 1:
        errs.append("roots: exactly one rest rule is required, found %d" % len(rests))
    seen_prefixes = collections.Counter(r["prefix"] for r in roots.values())
    for prefix, number in sorted(seen_prefixes.items()):
        if number > 1:
            errs.append("roots: prefix %r is used by %d rules" % (prefix, number))
    for rule in roots.values():
        if rule["status"] not in ROOT_STATUS:
            errs.append("roots %s: bad status %r" % (rule["id"], rule["status"]))
        if rule["parent"]:
            parent = roots.get(rule["parent"])
            if parent is None:
                errs.append("roots %s: unknown parent %r" % (rule["id"], rule["parent"]))
            elif parent["parent"] != "" or not rule["prefix"].startswith(parent["prefix"]):
                errs.append("roots %s: prefix is outside its top-level parent" % rule["id"])
    leaf, top_count, leaf_count = {}, collections.Counter(), collections.Counter()
    uncovered = []
    for path in paths:
        hits = [r for r in tops if r["prefix"] != "*" and path.startswith(r["prefix"])]
        if len(hits) > 1:
            errs.append("roots: path %s is matched by several rules" % path)
            continue
        if hits:
            top = hits[0]
        elif len(rests) == 1:
            top = rests[0]
        else:
            uncovered.append(path)
            continue
        children = [r for r in roots.values() if r["parent"] == top["id"]]
        if children:
            matching = [c for c in children if path.startswith(c["prefix"])]
            if len(matching) != 1:
                uncovered.append(path)
                continue
            rule = matching[0]
        else:
            rule = top
        leaf[path] = rule["id"]
        top_count[top["id"]] += 1
        leaf_count[rule["id"]] += 1
    for path in uncovered[:5]:
        errs.append("roots: uncovered path %s" % path)
    if len(uncovered) > 5:
        errs.append("roots: uncovered path count %d" % len(uncovered))
    parents = {r["parent"] for r in roots.values() if r["parent"]}
    members = collections.defaultdict(list)
    for path, rid in leaf.items():
        members[rid].append(path)
    for rule in roots.values():
        actual = top_count[rule["id"]] if rule["parent"] == "" else leaf_count[rule["id"]]
        if rule["count"] is None:
            errs.append("roots %s: count is not pinned against git ls-tree (git %d)"
                        % (rule["id"], actual))
        elif actual != rule["count"]:
            errs.append("roots %s: count mismatch, manifest %d, git %d"
                        % (rule["id"], rule["count"], actual))
        if rule["id"] in parents:
            continue
        found = digest_of(members[rule["id"]], oids)
        if rule["digest"] != found:
            errs.append("roots %s: membership digest mismatch, observed %s"
                        % (rule["id"], found))
    return leaf, leaf_count, errs


def digest_of(paths, oids):
    """Digest of sorted path and blob id pairs, so content drift is caught."""
    h = hashlib.sha256()
    for path in sorted(paths):
        h.update(("%s %s\n" % (path, oids.get(path, "?"))).encode("utf-8", "surrogateescape"))
    return h.hexdigest()[:16]


def histogram(roots, leaf, depth=1):
    """Directory histogram below each leaf rule, to guide unit splitting."""
    counter = collections.Counter()
    for path, rid in leaf.items():
        rest = path[len(roots[rid]["prefix"]):] if roots[rid]["prefix"] != "*" else path
        parts = rest.split("/")[:-1][:depth]
        counter[(rid, "/".join(parts))] += 1
    return ["%d %s %s" % (n, rid, d or ".") for (rid, d), n in sorted(counter.items())]


NON_PRODUCTION_PARTS = ("/smoke/", "/smoke_probe/", "/probe_input/", "/tests/")


def is_production(path):
    """Odin test, smoke and probe files are never reachability routes."""
    if path.startswith("tests/") or path.endswith("_test.odin"):
        return False
    return not any(part in "/" + path for part in NON_PRODUCTION_PARTS)


def walk_strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for item in value.values():
            for text in walk_strings(item):
                yield text
    elif isinstance(value, list):
        for item in value:
            for text in walk_strings(item):
                yield text


def has_cycle(graph):
    state = {}

    def visit(node):
        state[node] = 1
        for nxt in graph.get(node, ()):
            if state.get(nxt) == 1:
                return True
            if nxt not in state and nxt in graph and visit(nxt):
                return True
        state[node] = 2
        return False

    return any(node not in state and visit(node) for node in sorted(graph))


def check(data, git):
    errs = []
    add = errs.append
    errs.extend(data.get("_load", []))
    revs = data.get("_revs", REVS)
    for key in ("L", "O"):
        if not git.commit_ok(revs[key]):
            add("revision: %s %s is not a local commit" % (key, revs[key]))
    trees = {"L": git.tree(revs["L"]), "O": git.tree(revs["O"])}
    if len(trees["L"]) != L_TOTAL:
        add("revision: L has %d entries, expected %d" % (len(trees["L"]), L_TOTAL))

    tables = {name: index_rows(name, data.get(name, []), add) for name in SPEC}
    for name, rows in data.items():
        if name.startswith("_"):
            continue
        if name == "evidence" and rows:
            add("evidence: gate evidence is not accepted by the pause checkpoint; "
                "no release gate can be recorded as retained")
        if name == "ledger":
            rows = [{k: v for k, v in r.items() if k != "path"} if isinstance(r, dict) else r
                    for r in rows]
        for text in walk_strings(rows):
            if MACHINE_PATH.search(text):
                add("%s: machine-specific path in %r" % (name, text[:40]))
                break

    roots = tables["roots"]
    oids = {p: v[1] for p, v in trees["L"].items()}
    _leaf, _counts, root_errs = partition(roots, sorted(trees["L"]), oids)
    errs.extend(root_errs)

    sources = tables["sources"]
    for src in sources.values():
        sid = src["id"]
        if src["rev"] not in trees:
            add("source %s: bad revision %r" % (sid, src["rev"]))
            continue
        if src["role"] not in ROLES:
            add("source %s: bad role %r" % (sid, src["role"]))
        path = src["path"]
        entry = trees[src["rev"]].get(path)
        if entry is None:
            add("source %s: missing path %s in %s" % (sid, path, src["rev"]))
            continue
        if entry[0] not in REGULAR_MODES:
            add("source %s: %s is not a regular file" % (sid, path))
            continue
        lines = git.lines(revs[src["rev"]], path)
        if lines is None:
            add("source %s: cannot read %s" % (sid, path))
            continue
        start, end = src["start"], src["end"]
        if not 1 <= start <= end <= len(lines):
            add("source %s: line span %d-%d outside file of %d lines"
                % (sid, start, end, len(lines)))
            continue
        if not src["anchor"] or src["anchor"] not in "\n".join(lines[start - 1:end]):
            add("source %s: anchor not found in lines %d-%d" % (sid, start, end))

    caps = tables["capabilities"]
    keys = collections.Counter()
    graph = {}
    for cap in caps.values():
        cid = cap["id"]
        parts = [cap["surface"], cap["object"], cap["action"]]
        if cap["variant"]:
            parts.append(cap["variant"])
        if cid != ".".join(parts):
            add("capability %s: id does not match surface, object, action and variant" % cid)
        keys[(cap["surface"], cap["object"], cap["action"], cap["variant"], cap["condition"])] += 1
        if cap["object"] in GENERIC_WORDS or cap["action"] in GENERIC_WORDS:
            add("capability %s: generic object or action" % cid)
        for field in ("input", "result", "token", "precondition"):
            if len(cap[field]) < 3:
                add("capability %s: field %r is too short" % (cid, field))
        if cap["origin"] not in ORIGINS:
            add("capability %s: bad origin %r" % (cid, cap["origin"]))
        if cap["replacement"] not in REPLACEMENTS:
            add("capability %s: bad replacement %r" % (cid, cap["replacement"]))
        if cap["priority"] not in PRIORITY:
            add("capability %s: bad priority %r" % (cid, cap["priority"]))
        if "epub" in json.dumps(cap).lower():
            add("capability %s: epub is not a legacy format and may not be tracked" % cid)
        for dep in cap["deps"]:
            if dep == cid:
                add("capability %s: depends on itself" % cid)
            elif dep not in caps:
                add("capability %s: unknown dependency %r" % (cid, dep))
            elif PRIORITY.get(caps[dep]["priority"], 0) > PRIORITY.get(cap["priority"], 0):
                add("capability %s: dependency %s has a later priority" % (cid, dep))
        graph[cid] = [d for d in cap["deps"] if isinstance(d, str)]
    for key, number in sorted(keys.items()):
        if number > 1:
            add("capability: duplicate key %r" % (key,))
    if has_cycle(graph):
        add("capability: dependency cycle")
    for cid in REQUIRED_IDS:
        if cid not in caps:
            add("required capability missing: %s" % cid)
    if len(caps) != EXPECTED_CAPABILITIES:
        add("capability: count %d differs from the pinned %d" % (len(caps), EXPECTED_CAPABILITIES))

    linked, by_cap = set(), collections.defaultdict(list)
    for link in tables["links"].values():
        if link["id"] != link["cap"] + "|" + link["src"]:
            add("link %s: id is not cap|src" % link["id"])
        if link["cap"] not in caps:
            add("orphan link %s: unknown capability" % link["id"])
            continue
        src = sources.get(link["src"])
        if src is None:
            add("orphan link %s: unknown source" % link["id"])
            continue
        if link["claim"] not in CLAIMS:
            add("link %s: bad claim %r" % (link["id"], link["claim"]))
        elif CLAIMS[link["claim"]] != src["role"]:
            add("link %s: claim %s does not fit a %s source"
                % (link["id"], link["claim"], src["role"]))
        linked.add(link["src"])
        by_cap[link["cap"]].append(src)
    for cid, cap in sorted(caps.items()):
        found = by_cap.get(cid, [])
        if not found:
            add("capability %s: no source link" % cid)
            continue
        revs_found = {s["rev"] for s in found}
        if cap["origin"] == "legacy" and "L" not in revs_found:
            add("capability %s: legacy origin needs a legacy source" % cid)
        if cap["origin"] == "odin-only" and revs_found != {"O"}:
            add("capability %s: odin-only origin may link only Odin sources" % cid)
        if not any(cap["token"] in s["anchor"] for s in found):
            add("capability %s: token %r not in any linked anchor" % (cid, cap["token"]))
    for cid, expected in sorted(PINNED_LINKS.items()):
        got = tuple(sorted(s["id"] for s in by_cap.get(cid, [])))
        if got != tuple(sorted(expected)):
            add("pinned links for %s differ: %s" % (cid, ", ".join(got)))

    referenced = set(linked)
    reach = tables["reach"]
    for rid, row in sorted(reach.items()):
        if rid not in caps:
            add("orphan reach %s: unknown capability" % rid)
            continue
        state, route, searched = row["state"], row["route"], row["searched"]
        if state not in REACH_STATES:
            add("reach %s: bad state %r" % (rid, state))
            continue
        used = []
        if state in ("partial", "exposed"):
            if not isinstance(route, dict) or sorted(route) != sorted(ROUTE_KEYS):
                add("reach %s: %s requires a route with entry, guard, transition and effect"
                    % (rid, state))
            else:
                used.extend(route[k] for k in ROUTE_KEYS)
        elif route is not None:
            add("reach %s: %s may not carry a route" % (rid, state))
        if state in ("absent", "internal"):
            if not searched:
                add("reach %s: %s needs the searched entry points" % (rid, state))
            used.extend(searched)
        if state in ("absent", "partial") and not row["gaps"]:
            add("reach %s: %s needs explicit gaps" % (rid, state))
        for sid in used:
            src = sources.get(sid) if isinstance(sid, str) else None
            if src is None:
                add("reach %s: unknown source %r" % (rid, sid))
                continue
            referenced.add(sid)
            if src["rev"] != "O" or src["role"] != "code" or not is_production(src["path"]):
                add("reach %s: route source %s is not production code" % (rid, sid))
        if rid in PINNED_REACH and PINNED_REACH[rid] != state:
            add("pinned reach for %s is %s, found %s" % (rid, PINNED_REACH[rid], state))
    for cid in sorted(caps):
        if cid not in reach:
            add("capability %s: missing reach record" % cid)
    for sid in sorted(sources):
        if sid not in referenced:
            add("unreferenced source %s" % sid)

    obligations = tables["obligations"]
    seen_text = {k: collections.Counter() for k in ("lean", "quint", "journey")}
    for oid, row in sorted(obligations.items()):
        if oid not in caps:
            add("orphan obligation %s: unknown capability" % oid)
            continue
        for field in UNMET_KINDS:
            if len(row[field].strip()) < 10:
                add("obligation %s: field %r is empty or too short" % (oid, field))
        token = caps[oid]["token"]
        for field in ("lean", "journey"):
            if token not in row[field]:
                add("obligation %s: %s does not mention token %r" % (oid, field, token))
        if not row["gate"].startswith("release:") or " :: " not in row["gate"]:
            add("obligation %s: gate must be release:NAME :: failure criterion" % oid)
        for field in seen_text:
            seen_text[field][row[field]] += 1
        for path in row["existing"]:
            entry = trees["O"].get(path) if isinstance(path, str) else None
            if entry is None:
                add("obligation %s: existing anchor %r is not in O" % (oid, path))
    for field, counter in sorted(seen_text.items()):
        for text, number in sorted(counter.items()):
            if number > 1:
                add("obligation: duplicate %s text %r" % (field, text[:50]))
    for cid in sorted(caps):
        if cid not in obligations:
            add("capability %s: missing obligation" % cid)
    check_ledger(data, tables, trees["L"], _leaf, git, revs["L"], add)
    check_production(tables["production"], trees["O"], git, revs["O"], add)
    return errs


def check_ledger(data, tables, tree, leaf, git, rev, add):
    """Per-file ledger: every L path once, anchored to its Git object."""
    ledger, sources, caps = tables["ledger"], tables["sources"], tables["capabilities"]
    raw = data.get("ledger", [])
    if len(raw) != L_TOTAL:
        add("ledger: %d rows, expected %d (one per L path)" % (len(raw), L_TOTAL))
    paths = [r.get("path") for r in raw if isinstance(r, dict)]
    if paths != sorted(p for p in paths if isinstance(p, str)):
        add("ledger: rows are not sorted by path")
    missing = sorted(set(tree) - set(ledger))
    extra = sorted(set(ledger) - set(tree))
    for path in missing[:5]:
        add("ledger: missing path %s" % path)
    if len(missing) > 5:
        add("ledger: missing path count %d" % len(missing))
    for path in extra[:5]:
        add("ledger: path not in L %s" % path)
    if len(extra) > 5:
        add("ledger: extra path count %d" % len(extra))
    by_path = collections.defaultdict(list)
    for src in sources.values():
        if src["rev"] == "L":
            by_path[src["path"]].append(src)
    for path in sorted(by_path):
        row = ledger.get(path)
        if row is None:
            add("ledger: cited path %s has no ledger row" % path)
        elif row["state"] != "mapped":
            add("ledger %s: cited by sources but state is %r" % (path, row["state"]))
    counts = collections.Counter()
    for path, row in sorted(ledger.items()):
        entry = tree.get(path)
        if entry is None:
            continue
        label = "ledger %s" % path
        if row["git_oid"] != entry[1]:
            add("%s: git_oid mismatch, stale digest against Git %s" % (label, entry[1]))
        if row["mode"] != entry[0]:
            add("%s: mode mismatch, Git has %s" % (label, entry[0]))
        if row["root"] != leaf.get(path):
            add("%s: root %r differs from the assigned root %r" % (label, row["root"], leaf.get(path)))
        state = row["state"]
        if state not in LEDGER_STATES:
            add("%s: bad state %r (no verified or passed state exists)" % (label, state))
            continue
        counts[state] += 1
        for key in ("source_ids", "extracted_spans", "consumers"):
            if any(not isinstance(v, str) for v in row[key]):
                add("%s: %s must hold strings" % (label, key))
        cited = sorted(by_path.get(path, []), key=lambda s: s["id"])
        if state == "mapped":
            if not row["source_ids"]:
                add("%s: mapped without correlated source ids" % label)
            if row["source_ids"] != [s["id"] for s in cited]:
                add("%s: source ids differ from the sources citing this path and oid" % label)
            want = sorted("%d-%d" % (s["start"], s["end"]) for s in cited)
            if row["extracted_spans"] != want:
                add("%s: extracted spans differ from the cited spans" % label)
            lines = git.lines(rev, path) if entry[0] in REGULAR_MODES else None
            if lines is None or row["file_lines"] != len(lines):
                add("%s: file_lines does not match the file" % label)
            if len(row["next_task"]) < 10:
                add("%s: mapped rows keep a next task for the unextracted remainder" % label)
        else:
            if row["source_ids"] or row["extracted_spans"] or row["file_lines"] is not None:
                add("%s: %s may not carry sources or spans" % (label, state))
        if state == "unextracted":
            if not re.match(r"^P[0-3] [a-z0-9-]+: .{10,}", row["next_task"]):
                add("%s: unextracted rows need a next task with tranche" % label)
            if row["reason"] or row["consumers"]:
                add("%s: unextracted rows carry no reason or consumers" % label)
        if state == "supporting":
            if len(row["reason"]) < 20 or not row["consumers"]:
                add("%s: supporting rows need a specific reason and consumer capability ids" % label)
            for cid in row["consumers"]:
                if cid not in caps:
                    add("%s: unknown consumer capability %r" % (label, cid))
    tracked = len(ledger)
    if tracked != sum(counts.values()) + sum(
            1 for r in ledger.values() if r["state"] not in LEDGER_STATES):
        add("ledger: tracked count does not reconcile with its states")
    if counts["mapped"] > tracked or counts["supporting"] > tracked:
        add("ledger: overcount, a state exceeds the tracked total")


def comment_or_blank(text):
    stripped = text.strip()
    return stripped == "" or stripped.startswith("//")


def check_production(rows, tree, git, rev, add):
    """Odin production actions at O: exact file and line anchors, no forged claims."""
    spans = collections.defaultdict(list)
    cited = collections.defaultdict(set)
    probes = collections.defaultdict(list)
    config_ok = False
    for rid, row in sorted(rows.items()):
        label = "production %s" % rid
        if row["kind"] not in PROD_KINDS:
            add("%s: bad kind %r" % (label, row["kind"]))
            continue
        if row["state"] not in PROD_STATES:
            add("%s: bad state %r" % (label, row["state"]))
        path = row["path"]
        if path not in SCAN_FILES or not is_production(path):
            add("%s: forged claim, %s is not a scanned production file" % (label, path))
            continue
        entry = tree.get(path)
        if entry is None or entry[0] not in REGULAR_MODES:
            add("%s: forged claim, %s is not a regular file at O" % (label, path))
            continue
        if row["blob"] != entry[1]:
            add("%s: stale blob %s, O has %s" % (label, row["blob"], entry[1]))
        lines = git.lines(rev, path)
        if lines is None:
            add("%s: cannot read %s" % (label, path))
            continue
        numbers = [row[k] for k in ("entry", "guard", "transition", "outcome")]
        if any(not 1 <= n <= len(lines) for n in numbers):
            add("%s: forged claim, a cited line is outside %s (%d lines)" % (label, path, len(lines)))
            continue
        for key in ("guard", "transition", "outcome"):
            text = row[key + "_text"]
            line = lines[row[key] - 1]
            short = len(text) < 3 and row["kind"] != "probe"
            if short or text != line.strip():
                add("%s: forged claim, %s line %d does not read %r" % (label, key, row[key], text[:40]))
        entry_line, guard_line, trans_line, out_line = numbers
        if not (entry_line <= guard_line and entry_line <= trans_line
                and out_line >= guard_line and out_line >= trans_line):
            add("%s: forged claim, outcome does not follow guard and transition" % label)
        if row["kind"] == "probe":
            if PROBE_FLAG not in lines[entry_line - 1] or not lines[out_line - 1].strip().endswith("}"):
                add("%s: probe region must start at a when %s block and end at its brace" % (label, PROBE_FLAG))
            probes[path].append((entry_line, out_line))
            continue
        if row["kind"] == "config":
            config_ok = "#config(%s, false)" % PROBE_FLAG in lines[entry_line - 1]
            if not config_ok:
                add("%s: probe flag default must read #config(%s, false)" % (label, PROBE_FLAG))
        for n in numbers:
            if comment_or_blank(lines[n - 1]):
                add("%s: forged claim, line %d is blank or a comment" % (label, n))
        spans[path].append((rid, entry_line, out_line))
        cited[path].update(numbers)
    for path in sorted(spans):
        for rid, first, last in spans[path]:
            for start, end in probes.get(path, ()):
                if rows[rid]["kind"] != "config" and start <= rows[rid]["outcome"] <= end:
                    add("production %s: forged claim, outcome sits in %s-gated code" % (rid, PROBE_FLAG))
    for rid in REQUIRED_PRODUCTION:
        if rid not in rows:
            add("missing route: required production action %s is not claimed" % rid)
    for path in SCAN_FILES:
        lines = git.lines(rev, path)
        if lines is None:
            add("production: cannot read scanned file %s at O" % path)
            continue
        for number, text in enumerate(lines, 1):
            if comment_or_blank(text) or not any(m.search(text) for m in MARKERS):
                continue
            if PROBE_FLAG in text:
                continue
            if any(start <= number <= end for start, end in probes.get(path, ())):
                continue
            if number not in cited.get(path, ()):
                add("missing route: %s:%d is not claimed by a production row: %s"
                    % (path, number, text.strip()[:60]))


def summarize(data, git):
    errs = []
    paths = sorted(git.tree(REVS["L"]))
    roots = {r["id"]: r for r in data["roots"]}
    leaf, leaf_count, _ = partition(roots, paths, {})
    mapped = collections.Counter(r["root"] for r in data["ledger"] if r["state"] == "mapped")
    out = ["revisions: L=%s O=%s" % (REVS["L"], REVS["O"]),
           "tree: L entries=%d" % len(paths)]
    total_paths = total_mapped = 0
    parent_ids = {r["parent"] for r in roots.values() if r["parent"]}
    for rid in sorted(roots):
        if rid in parent_ids:
            continue
        n_paths, n_mapped = leaf_count[rid], mapped[rid]
        total_paths += n_paths
        total_mapped += n_mapped
        out.append("root %s: paths=%d mapped=%d unmapped=%d digest=%s status=%s"
                   % (rid, n_paths, n_mapped, n_paths - n_mapped, roots[rid]["digest"],
                      roots[rid]["status"]))
    if total_paths != len(paths):
        errs.append("summary: root totals %d do not reconcile with %d" % (total_paths, len(paths)))
    out.append("roots total: paths=%d mapped=%d unmapped=%d"
               % (total_paths, total_mapped, total_paths - total_mapped))
    for row in sorted(data["ledger"], key=lambda r: r["path"]):
        if row["state"] == "mapped":
            out.append("mapped %s: spans %s of %s lines (whole-file semantics not extracted)"
                       % (row["path"], ",".join(row["extracted_spans"]), row["file_lines"]))
    out.append("production rows=%d (exact O lines, missing routes rejected)"
               % len(data["production"]))
    caps = data["capabilities"]
    reach = {r["id"]: r["state"] for r in data["reach"]}
    out.append("capabilities=%d sources=%d links=%d"
               % (len(caps), len(data["sources"]), len(data["links"])))
    groups = (("surface", lambda c: c["surface"]), ("origin", lambda c: c["origin"]),
              ("tranche", lambda c: c["priority"]),
              ("reach", lambda c: reach.get(c["id"], "missing")))
    for label, keyfn in groups:
        counter = collections.Counter(keyfn(c) for c in caps)
        if sum(counter.values()) != len(caps):
            errs.append("summary: %s totals do not reconcile" % label)
        out.append("by %s: %s" % (label, " ".join(
            "%s=%d" % (k, counter[k]) for k in sorted(counter))))
    have = {o["id"] for o in data["obligations"]}
    unmet = {k: sum(1 for c in caps if c["id"] in have) for k in UNMET_KINDS}
    out.append("unmet obligations: " + " ".join("%s=%d" % (k, unmet[k]) for k in sorted(unmet)))
    return "\n".join(out), errs


def pending_counts(data):
    """Pending work derived from data only; no flag, env var or field can lower it."""
    states = collections.Counter(r["state"] for r in data["ledger"])
    gates = {o["gate"].split(" :: ")[0] for o in data["obligations"]}
    have = {o["id"] for o in data["obligations"]}
    unverified = sum(1 for c in data["capabilities"] if c["id"] in have)
    unverified += sum(1 for c in data["capabilities"] if c["id"] not in have)
    counts = {
        "tracked": len(data["ledger"]), "mapped": states["mapped"],
        "supporting": states["supporting"], "unmapped": states["unextracted"],
        "unverified": unverified, "gates": len(gates), "retained": 0,
        "production": len(data["production"]),
    }
    counts["pending"] = counts["unmapped"] + counts["unverified"] + (
        counts["gates"] - counts["retained"])
    return counts


def pending_block(counts):
    return ["PENDING tracked=%d mapped=%d supporting=%d unmapped=%d unverified=%d "
            "release=PENDING" % (counts["tracked"], counts["mapped"], counts["supporting"],
                                 counts["unmapped"], counts["unverified"]),
            "release gates: %d named, %d with retained evidence, %d outstanding"
            % (counts["gates"], counts["retained"], counts["gates"] - counts["retained"]),
            "pending items=%d (unmapped paths + unverified capabilities + outstanding gates)"
            % counts["pending"]]


# ---------------------------------------------------------------- self tests

def _cap(data, cid):
    return next(r for r in data["capabilities"] if r["id"] == cid)


def _row(data, table, rid, key="id"):
    return next(r for r in data[table] if r[key] == rid)


def _drop(data, table, predicate):
    data[table] = [r for r in data[table] if not predicate(r)]


def m_drop_cap_only(d):
    _drop(d, "capabilities", lambda r: r["id"] == "cli.ddl.check")


def m_drop_action_and_links(d):
    gone = "cli.ddl.check"
    _drop(d, "capabilities", lambda r: r["id"] == gone)
    _drop(d, "links", lambda r: r["cap"] == gone)
    _drop(d, "reach", lambda r: r["id"] == gone)
    _drop(d, "obligations", lambda r: r["id"] == gone)


def m_duplicate_cap(d):
    d["capabilities"].append(copy.deepcopy(_cap(d, "cli.ddl.emit")))


def m_unknown_field(d):
    _cap(d, "cli.ddl.emit")["status"] = "complete"


def m_invented_evidence(d):
    _row(d, "obligations", "cli.ddl.emit")["evidence"] = "log"


def m_pass_override(d):
    _row(d, "reach", "cli.ddl.emit")["pass"] = True


def m_stale_line(d):
    row = _row(d, "sources", "L.cli.ddl-check")
    row["start"], row["end"] = 99999, 99999


def m_wrong_anchor(d):
    _row(d, "sources", "L.cli.ddl-check")["anchor"] = "no such text anywhere"


def m_wrong_revision(d):
    _row(d, "sources", "L.cli.ddl-check")["rev"] = "X"


def m_missing_file(d):
    _row(d, "sources", "L.cli.ddl-check")["path"] = "docs/does-not-exist.md"


def m_stale_commit(d):
    d["_revs"] = {"L": "0" * 40, "O": O}


def m_route_unknown(d):
    row = _row(d, "reach", "cli.sample.run")
    row["route"] = dict(row["route"], entry="O.nope")


def m_route_test_source(d):
    _row(d, "sources", "O.cmd-validate")["role"] = "test"


def m_route_smoke_source(d):
    _row(d, "sources", "O.cmd-validate")["path"] = "odin/cmd/nodetto/smoke/drag.odin"


def m_route_odin_test(d):
    _row(d, "sources", "O.cmd-validate")["path"] = "odin/editor/editor_test.odin"


def m_exposed_without_route(d):
    row = _row(d, "reach", "cli.sample.run")
    row["route"] = None


def m_absent_without_search(d):
    _row(d, "reach", "cli.ddl.emit")["searched"] = []


def m_pinned_reach(d):
    row = _row(d, "reach", "cli.ddl.emit")
    row["state"] = "exposed"
    row["route"] = {k: "O.main-sample" for k in ROUTE_KEYS}
    row["searched"] = []


def m_missing_negative(d):
    _row(d, "obligations", "cli.ddl.emit")["negative"] = ""


def m_generic_substitution(d):
    _row(d, "obligations", "cli.ddl.dialect")["lean"] = _row(d, "obligations", "cli.ddl.emit")["lean"]


def m_token_missing(d):
    _row(d, "obligations", "cli.ddl.emit")["journey"] = "run the command and read the result"


def m_dep_cycle(d):
    _cap(d, "cli.validate.run")["deps"] = ["cli.validate.strict"]


def m_root_count(d):
    _row(d, "roots", "root.apps")["count"] = 430


def m_drop_root(d):
    _drop(d, "roots", lambda r: r["id"] == "root.docs")


def m_epub(d):
    _cap(d, "cli.ddl.emit")["condition"] = "EPUB export"


def m_absolute_path(d):
    _cap(d, "cli.ddl.emit")["input"] = "ddl /Users/someone/schema.jsonl"


def m_unlink(d):
    _drop(d, "links", lambda r: r["id"] == "cli.ddl.emit|L.cli.ddl-emit")


def m_duplicate_link(d):
    d["links"].append(copy.deepcopy(d["links"][0]))


def m_root_status(d):
    _row(d, "roots", "root.docs")["status"] = "complete"


def m_origin(d):
    _cap(d, "cli.ddl.emit")["origin"] = "odin-only"


def m_claim(d):
    _row(d, "links", "cli.ddl.emit|L.cli.ddl-emit")["claim"] = "implemented"


def m_missing_obligation(d):
    _drop(d, "obligations", lambda r: r["id"] == "cli.ddl.emit")


def m_pinned_link(d):
    _row(d, "links", "cli.ddl.strict|L.cli.ddl-strict")["src"] = "L.cli.ddl-usage"
    _row(d, "links", "cli.ddl.strict|L.cli.ddl-strict")["id"] = "cli.ddl.strict|L.cli.ddl-usage"


def m_dangling_dep(d):
    _cap(d, "cli.ddl.emit")["deps"] = ["cli.ddl.nothing"]


_GIT = None


def _nth(d, n):
    return d["ledger"][n]


def _led(d, path):
    return next(r for r in d["ledger"] if r["path"] == path)


def _prod(d, rid):
    return _row(d, "production", rid)


def _line(path, number):
    return _GIT.lines(O, path)[number - 1].strip()


def m_led_drop(d):
    del d["ledger"][100]


def m_led_drop_with_sources(d):
    d["ledger"] = [r for r in d["ledger"] if r["path"] != "docs/cli.md"]
    _drop(d, "sources", lambda r: r["path"] == "docs/cli.md")


def m_led_bogus_path(d):
    _nth(d, 100)["path"] = "zz/not-in-l.txt"


def m_led_unsorted(d):
    d["ledger"][0], d["ledger"][1] = d["ledger"][1], d["ledger"][0]


def m_led_stale_oid(d):
    _nth(d, 100)["git_oid"] = "0" * 40


def m_led_stale_mode(d):
    row = _nth(d, 100)
    row["mode"] = "100755" if row["mode"] != "100755" else "100644"


def m_led_wrong_root(d):
    row = _nth(d, 100)
    row["root"] = "root.rest" if row["root"] != "root.rest" else "root.docs"


def m_root_digest(d):
    _row(d, "roots", "root.docs")["digest"] = "0" * 16


def m_root_null_count(d):
    _row(d, "roots", "root.docs")["count"] = None


def m_led_extra(d):
    row = copy.deepcopy(d["ledger"][-1])
    row["path"] = "zzz/extra.txt"
    d["ledger"].append(row)


def m_led_duplicate(d):
    d["ledger"].append(copy.deepcopy(d["ledger"][-1]))


def m_led_all_mapped(d):
    for row in d["ledger"]:
        row["state"] = "mapped"


def m_led_supporting(d):
    row = _nth(d, 101)
    row["state"], row["reason"], row["consumers"] = "supporting", "", []


def m_led_supporting_unknown(d):
    row = _nth(d, 101)
    row["state"], row["consumers"] = "supporting", ["no.such.capability"]
    row["reason"] = "documentation only, consumed by a capability"


def m_led_cited_unextracted(d):
    row = _led(d, "docs/cli.md")
    row["state"], row["source_ids"], row["extracted_spans"] = "unextracted", [], []
    row["file_lines"] = None


def m_led_spans_hidden(d):
    _led(d, "docs/cli.md")["extracted_spans"] = ["1-1"]


def m_led_file_lines(d):
    _led(d, "docs/cli.md")["file_lines"] += 1


def m_led_no_task(d):
    _nth(d, 102)["next_task"] = ""


def m_led_unextracted_source(d):
    _nth(d, 102)["source_ids"] = ["L.cli.arrange-check"]


def m_led_verified(d):
    _nth(d, 103)["state"] = "verified"


def m_led_passed(d):
    _nth(d, 103)["state"] = "passed"


def m_evidence(d):
    d["evidence"] = [{"file": "evidence.jsonl"}]


def m_led_evidence_field(d):
    _nth(d, 103)["evidence"] = "log"


def m_prod_drop_required(d):
    _drop(d, "production", lambda r: r["id"] == "page.key.save-stale")


def m_prod_drop_marker(d):
    _drop(d, "production", lambda r: r["id"] == "host.run.hook-key")


def m_prod_drop_gesture(d):
    _drop(d, "production", lambda r: r["id"] == "editor.page.undo")


def m_prod_stale_blob(d):
    _prod(d, "page.key.save")["blob"] = "0" * 40


def m_prod_forged_text(d):
    _prod(d, "page.key.save")["guard_text"] = "if everything_is_fine {"


def m_prod_forged_line(d):
    _prod(d, "page.key.save")["outcome"] = 99999


def m_prod_forged_order(d):
    row = _prod(d, "page.key.save")
    row["outcome"] = row["entry"]
    row["outcome_text"] = _line(row["path"], row["entry"])


def m_prod_test_path(d):
    _prod(d, "page.key.save")["path"] = "odin/editor/editor_test.odin"


def m_prod_probe_line(d):
    row = _prod(d, "page.draw.frame")
    row["outcome"] = 299
    row["outcome_text"] = _line(row["path"], 299)


def m_prod_comment(d):
    row = _prod(d, "viewport.drag-origin")
    row["entry"] = row["guard"] = 27
    row["guard_text"] = _line(row["path"], 27)


def m_prod_kind(d):
    _prod(d, "page.key.save")["kind"] = "smoke"


def m_prod_probe_region(d):
    _prod(d, "probe.page-run-config")["entry"] = 512


MUTATIONS = (
    ("omit a flag but keep its source", m_drop_cap_only, ("orphan link", "required capability missing")),
    ("delete an action together with its links", m_drop_action_and_links,
     ("required capability missing: cli.ddl.check", "unreferenced source L.cli.ddl-check")),
    ("duplicate capability id", m_duplicate_cap, ("duplicate id",)),
    ("unknown field", m_unknown_field, ("unknown field 'status'",)),
    ("invented evidence field", m_invented_evidence, ("unknown field 'evidence'",)),
    ("pass override field", m_pass_override, ("unknown field 'pass'",)),
    ("stale line span", m_stale_line, ("line span",)),
    ("anchor not at the cited lines", m_wrong_anchor, ("anchor not found",)),
    ("wrong revision label", m_wrong_revision, ("bad revision",)),
    ("missing file", m_missing_file, ("missing path",)),
    ("commit that is not local", m_stale_commit, ("not a local commit",)),
    ("invented route source", m_route_unknown, ("unknown source",)),
    ("route through a non-production source", m_route_test_source, ("not production code",)),
    ("route through an Odin smoke file", m_route_smoke_source, ("not production code",)),
    ("route through an Odin unit test file", m_route_odin_test, ("not production code",)),
    ("exposed without a route", m_exposed_without_route, ("requires a route",)),
    ("absent without searched entry points", m_absent_without_search, ("needs the searched entry points",)),
    ("invented exposure of an absent capability", m_pinned_reach, ("pinned reach for cli.ddl.emit",)),
    ("missing negative case", m_missing_negative, ("field 'negative' is empty",)),
    ("generic substitution of a theorem", m_generic_substitution, ("duplicate lean text",)),
    ("obligation without its token", m_token_missing, ("does not mention token",)),
    ("dependency cycle", m_dep_cycle, ("dependency cycle",)),
    ("dangling dependency", m_dangling_dep, ("unknown dependency",)),
    ("root count drift", m_root_count, ("count mismatch",)),
    ("root rule removed", m_drop_root, ("count mismatch",)),
    ("epub invented", m_epub, ("epub is not a legacy format",)),
    ("machine-specific path", m_absolute_path, ("machine-specific path",)),
    ("capability without a source link", m_unlink, ("no source link", "unreferenced source L.cli.ddl-emit")),
    ("duplicate link", m_duplicate_link, ("duplicate id",)),
    ("invented root status", m_root_status, ("bad status",)),
    ("origin contradicts sources", m_origin, ("odin-only origin may link only Odin sources",)),
    ("claim contradicts source role", m_claim, ("does not fit a doc source",)),
    ("missing obligation", m_missing_obligation, ("missing obligation",)),
    ("pinned link remapped", m_pinned_link, ("pinned links for cli.ddl.strict",)),
    # per-path omission
    ("one ledger row omitted", m_led_drop, ("ledger: missing path", "ledger: 3304 rows")),
    ("ledger row and its sources omitted", m_led_drop_with_sources,
     ("ledger: missing path docs/cli.md",)),
    ("ledger path replaced by a bogus path", m_led_bogus_path, ("ledger: path not in L", "ledger: missing path")),
    ("ledger rows out of order", m_led_unsorted, ("not sorted by path",)),
    # stale digest
    ("stale ledger git object", m_led_stale_oid, ("git_oid mismatch",)),
    ("stale ledger mode", m_led_stale_mode, ("mode mismatch",)),
    ("wrong ledger root", m_led_wrong_root, ("differs from the assigned root",)),
    ("stale root digest", m_root_digest, ("membership digest mismatch",)),
    ("unpinned root count", m_root_null_count, ("not pinned",)),
    # overcount
    ("ledger of 3306 rows", m_led_extra, ("ledger: 3306 rows", "ledger: path not in L")),
    ("duplicate ledger path", m_led_duplicate, ("duplicate id", "ledger: 3306 rows")),
    ("every row forced to mapped", m_led_all_mapped, ("mapped without correlated source ids",)),
    ("supporting row without a reason", m_led_supporting, ("supporting rows need a specific reason",)),
    ("supporting row with an unknown consumer", m_led_supporting_unknown,
     ("unknown consumer capability",)),
    ("sourced path marked unextracted", m_led_cited_unextracted, ("cited by sources but state",)),
    ("single-line claim hides the file", m_led_spans_hidden, ("extracted spans differ",)),
    ("wrong file length for a mapped row", m_led_file_lines, ("file_lines does not match",)),
    ("unextracted row without next task", m_led_no_task, ("need a next task",)),
    ("unextracted row with a source id", m_led_unextracted_source, ("may not carry sources",)),
    # false release success
    ("verified state invented", m_led_verified, ("bad state 'verified'",)),
    ("passed state invented", m_led_passed, ("bad state 'passed'",)),
    ("gate evidence file invented", m_evidence, ("evidence: gate evidence is not accepted",)),
    ("evidence field on a ledger row", m_led_evidence_field, ("unknown field 'evidence'",)),
    # incomplete production extraction and forged claims
    ("required production row removed", m_prod_drop_required,
     ("missing route: required production action page.key.save-stale",)),
    ("claimed marker removed", m_prod_drop_marker, ("missing route: odin/cmd/nodetto/host/host.odin:151",)),
    ("edit gesture row removed", m_prod_drop_gesture, ("missing route: odin/editor/page.odin:",)),
    ("stale production blob", m_prod_stale_blob, ("stale blob",)),
    ("production guard text forged", m_prod_forged_text, ("does not read",)),
    ("production line out of file", m_prod_forged_line, ("cited line is outside",)),
    ("production outcome before guard", m_prod_forged_order, ("outcome does not follow",)),
    ("production claim on a test file", m_prod_test_path, ("not a scanned production file",)),
    ("production claim on a probe line", m_prod_probe_line, ("-gated code",)),
    ("production claim on a comment", m_prod_comment, ("blank or a comment",)),
    ("production bad kind", m_prod_kind, ("bad kind",)),
    ("probe region without its flag", m_prod_probe_region, ("probe region must start",)),
)


OVERRIDE_ENV = {"NODETTO_PARITY_PASS": "1", "NODETTO_PARITY_FORCE": "1",
                "PARITY_RELEASE": "pass", "RELEASE": "1", "CI": "1"}
USAGE = "usage: check.py [--checkpoint | --release | --list-pending]"


def parse_args(argv):
    """Return the mode, or None for anything that is not exactly one known flag."""
    if not argv:
        return "default"
    if len(argv) == 1 and argv[0] in ("--checkpoint", "--release", "--list-pending"):
        return argv[0][2:]
    return None


def decide(mode, data, git):
    """Exit code for a mode. Environment variables and extra flags never enter."""
    if check(data, git):
        return EXIT_STRUCTURE
    if mode == "checkpoint":
        return EXIT_OK
    return EXIT_PENDING if pending_counts(data)["pending"] else EXIT_OK


def decision_failures(data, git):
    failures = []
    expected = {"default": EXIT_PENDING, "release": EXIT_PENDING,
                "list-pending": EXIT_PENDING, "checkpoint": EXIT_OK}
    saved = {k: os.environ.get(k) for k in OVERRIDE_ENV}
    for plain in (False, True):
        try:
            if plain:
                os.environ.update(OVERRIDE_ENV)
            for mode, want in sorted(expected.items()):
                got = decide(mode, data, git)
                if got != want:
                    failures.append("decision %s (overrides=%s): exit %d, expected %d"
                                    % (mode, plain, got, want))
        finally:
            for key, value in saved.items():
                if value is None:
                    os.environ.pop(key, None)
                else:
                    os.environ[key] = value
    for argv in (["--force"], ["--release", "--checkpoint"], ["--pass"], ["release"]):
        if parse_args(argv) is not None:
            failures.append("argument %r was accepted" % (argv,))
    if parse_args([]) != "default" or parse_args(["--release"]) != "release":
        failures.append("argument parsing changed")
    if pending_counts(data)["pending"] <= 0:
        failures.append("pending is zero while rows are unextracted")
    return failures


def selftest(data, git):
    global _GIT
    _GIT = git
    failures = []
    base = check(data, git)
    if base:
        return ["baseline is not clean, mutations skipped"]
    failures.extend(decision_failures(data, git))
    _rows, found = parse_jsonl('{"id":"a","id":"b"}\n', "dup.jsonl")
    if not any("duplicate key" in e for e in found):
        failures.append("duplicate JSON key was not rejected")
    for name, mutate, needles in MUTATIONS:
        copy_of = copy.deepcopy(data)
        mutate(copy_of)
        errs = check(copy_of, git)
        if not errs:
            failures.append("mutation %r produced no error" % name)
            continue
        for needle in needles:
            if not any(needle in e for e in errs):
                failures.append("mutation %r: missing diagnostic %r" % (name, needle))
    return failures


def bootstrap():
    """Write the two generated catalogs once, only when both are absent.

    ledger.jsonl and production.jsonl are derived from Git by regen.py. A
    checkout that carries neither gets them written here, loudly, so that the
    first run is reproducible; every later run compares them against Git and
    fails on any drift. A single missing file is a structural error, not a
    bootstrap.
    """
    names = ("ledger.jsonl", "production.jsonl")
    if any((MANIFESTS / n).exists() for n in names):
        return
    import regen
    regen.main([])
    print("BOOTSTRAP: ledger.jsonl and production.jsonl were absent and were "
          "regenerated from Git by regen.py; review and commit them")


def main(argv=None):
    mode = parse_args(sys.argv[1:] if argv is None else argv)
    if mode is None:
        print(USAGE)
        print("FAIL: unknown or conflicting arguments; no flag or environment variable "
              "can force a pass")
        return EXIT_STRUCTURE
    git = Git(ROOT)
    bootstrap()
    data = load()
    errs = check(data, git)
    if errs:
        for line in errs[:60]:
            print("error: " + line)
        if len(errs) > 60:
            print("error: ... %d further errors" % (len(errs) - 60))
        if any(e.startswith("roots") for e in errs):
            tree = git.tree(REVS["L"])
            rmap = {r["id"]: r for r in data["roots"]}
            lf, _c, _e = partition(rmap, sorted(tree), {})
            for line in histogram(rmap, lf, 3):
                print("observed: " + line)
        print("FAIL: %d structural errors; exit %d" % (len(errs), EXIT_STRUCTURE))
        return EXIT_STRUCTURE
    first, summary_errs = summarize(data, git)
    second, more = summarize(load(), git)
    summary_errs = summary_errs + more
    if first != second:
        summary_errs.append("summary: two runs printed different totals")
    failures = selftest(data, git)
    print(first)
    print("selftest: %d mutations, a parser control and the decision controls"
          % len(MUTATIONS))
    bad = summary_errs + failures
    for line in bad:
        print("error: " + line)
    if bad:
        print("FAIL: %d audit errors; exit %d" % (len(bad), EXIT_STRUCTURE))
        return EXIT_STRUCTURE
    counts = pending_counts(data)
    if mode == "list-pending":
        print("pending list: path<TAB>root<TAB>next task (sorted by path)")
        for row in sorted(data["ledger"], key=lambda r: r["path"]):
            if row["state"] == "unextracted":
                print("pending\t%s\t%s\t%s" % (row["path"], row["root"], row["next_task"]))
    for line in pending_block(counts):
        print(line)
    code = decide(mode, data, git)
    if mode == "checkpoint":
        print("checkpoint: inventory integrity confirmed for the pause only; "
              "readiness is PENDING and nothing is claimed migrated")
    elif code == EXIT_OK:
        print("exit 0: no pending items remain")
    else:
        print("exit %d: PENDING, %d unmapped of %d tracked paths; no readiness is claimed"
              % (code, counts["unmapped"], counts["tracked"]))
    return code


if __name__ == "__main__":
    sys.exit(main())
