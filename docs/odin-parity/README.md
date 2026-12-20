# Nodetto parity audit manifests

STATUS: PAUSED at a checkpoint. Release readiness is PENDING. No capability is
verified, no release gate is retained, and no legacy compatibility is claimed.

These tables track the migration of the frozen legacy product (revision L,
`29f34c14c196cafe52ee4da996920f050924f308`, 3,305 paths) to the Odin production
tree (revision O, `5e700e0d489271a830a3f495cd88d82a8f5a7c02`). They hold
references and one-line claims only, never source bodies. Everything is anchored
in local git; nothing is fetched and no legacy source is renamed.

## Current state

| Measure | Value |
| --- | --- |
| Tracked L paths (ledger rows) | 3,305 |
| Mapped paths (a few cited lines each, not whole files) | 2 |
| Supporting paths | 0 |
| Unmapped (unextracted) paths | 3,303 |
| Capabilities, all unverified | 72 |
| Production actions at O with exact lines | see `production.jsonl` row count in the checkpoint output |
| Release gates with retained evidence | 0 |

Run the checkpoint for the live numbers; this table may lag it.

## Commands

```text
python3 -B tests/odin/parity/check.py --checkpoint     # exit 0, prints PENDING and counts
python3 -B tests/odin/parity/check.py                  # exit 3, PENDING (fail closed)
python3 -B tests/odin/parity/check.py --release        # exit 3, PENDING (fail closed)
python3 -B tests/odin/parity/check.py --list-pending   # every unextracted path, exit 3
python3 -B tests/odin/parity/regen.py                  # rewrite ledger and production from Git
```

Exit codes: 0 only for `--checkpoint` (inventory integrity, never readiness) or
when nothing is pending; 1 for a structural error, failed selftest or unknown
argument; 3 when work is pending. Every mode first validates all manifests
against Git and runs the full in-memory selftests. No flag or environment
variable can force 0, and a gate evidence file is rejected outright. Keep the
full log under `.raven`.

## Tables (sorted UTF-8 JSON Lines, unknown fields rejected)

| File | Content |
| --- | --- |
| roots.jsonl | Path rules that partition all 3,305 L entries, with pinned counts and a membership digest (first 16 hex of SHA-256 over sorted `path blob-id` lines) per leaf root. Status is `pending-extraction`. |
| ledger.jsonl | One row per L path: Git object id, mode, leaf root, state (`unextracted`, `mapped`, `supporting`), correlated source ids, extracted spans, file length and the next task. No broad exclusions, no verified state. |
| production.jsonl | Reachable Odin production actions at O (CLI actions and options, open and edit gestures, error branches) with blob id and exact entry, guard, transition and outcome lines plus their text. |
| sources.jsonl | Revision, path, line span and a literal anchor that must occur inside the span. Role is doc, code, test or formal. |
| capabilities.jsonl | One independently exercisable action, flag, key, guard or error path each. |
| links.jsonl | Unique capability to source pairs with a claim (documented, implemented, tested) that must match the source role. |
| reach.jsonl | Odin reachability per capability: absent, internal, partial or exposed, with routes into production code only. |
| obligations.jsonl | Per-id Lean proposition, Quint scenario, negative transition, replay observable, user journey and named release gate. |

Ledger rules. `mapped` means only the listed spans were extracted; the row keeps
`file_lines` and a next task so a one-line claim on a large file stays visible.
A mapped row must list every source that cites its path, and the checker
rejects a sourced path that is not mapped. `supporting` needs a specific reason
and consumer capability ids. Regenerate the file with `regen.py`, never by hand;
if both catalogs are absent the first check run writes them and prints
`BOOTSTRAP`, which must be reviewed and committed.

Production rules. A marker scan of main, commands, host, page, editor page,
history limit and viewport sources at O requires every dispatch `case`, error or
result print, environment read, hook assignment and procedure line to be an exact
cited line of some row; otherwise the checker reports `missing route`. Rows citing
tests, probes, comments, other blobs or lines whose text differs are rejected as
forged claims. Code behind `NODETTO_PAGE_PROBE` (default off) is listed as three
explicit probe rows and is not product behaviour. Rows marked `internal` are
reachable only through an environment variable or an embedding caller.

## Journeys due and not yet mapped

The production table lists what Odin can do at O; it is not a parity claim. Not
yet mapped to capabilities, tests, Lean or Quint: the CLI actions `inspect` and
`validate` beyond a fixed summary, `move` destination handling, the open flow
with `--page`, page save outcomes (saved, unchanged, stale, post-commit failure,
failed), undo and redo, drag preview and release, connector selection, pan and
zoom, focus and blur, history limit rejection, and every legacy command that
Odin does not have (format, lint, arrange, ddl, bpmn, table and others in
`reach.jsonl` as absent). Control-Z is not handled by the page window.

## Evidence required per obligation (unchanged)

Each capability and production action needs, before any pass is recorded:
user-action test; mapping to its legacy source; backlog entry; Lean proposition;
Quint scenario with a positive, a negative and a replay run; UI evidence from
the real window; and a retained gate log with revisions and final exit. The
existing Odin gates `verify:diagram`, `verify:history`, `verify:document`,
`verify:page`, `Bridge.lean` and `scripts/check_shared_geometry.py` cover only
their stated domains and are listed per obligation under `existing`. There is no
status, evidence or pass field anywhere.

## Priority order and resume

1. P0: IR identity, validation, JSONL, canonical format, save conflicts,
   recovery, open, inspect, move and the CLI round trips (`packages/ir`,
   `packages/io`, `apps/cli`, `crates/native`, fixtures).
2. P1: editor gestures, history, selection, text, clipboard and menus
   (`apps/desktop`, `packages/core`, `packages/ui-solid`, `docs`).
3. P2: each diagram family and every import and export direction, formal models,
   design documents, cad-kernel, nmesh, examples.
4. P3: serve, MCP, merge driver, collab, presence, capture, packaging, plan
   history triage.

Resume steps:

1. Run `--checkpoint`; confirm the counts and PENDING.
2. Run `--list-pending` and take the P0 roots first.
3. Extract occurrences, add sources, capabilities, links, reach and obligations,
   then run `regen.py` so the ledger flips the path to `mapped` with its source
   ids. Review the diff.
4. Never edit digests by hand; they come from Git. Default mode stays at exit 3
   until nothing is pending and an evidence design is reviewed.

## Known limits

- Extraction is partial; capabilities cover 72 documented actions only.
- No EPUB format exists in L, so none is tracked; the checker rejects any EPUB
  capability.
- Human review of the initial extraction and of this checkpoint is required.
- The authoring worker could not execute Python or git ls-tree; results are
  pending the independent verifier.
