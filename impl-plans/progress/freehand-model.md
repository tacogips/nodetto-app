# freehand-model progress

Implemented the Section 6.10 executable model, deterministic vector generator, umbrella import, and executable registration. Dependent plans and formal reviews remain pending.

Pre-edit hashes: new Model.lean, Vectors.lean, Freehand.lean, and this progress file were absent; lakefile.toml `e915fd1bb67bdab769f1552b133942da2b903da9`. The active plan pre-edit hash and final hashes are recorded in the plan-local evidence directory.

Focused gates passed: build, vector generation, JSON/count check, and forbidden-token scan. Logs are under `tmp/fv-freehand-s990/freehand-model/`. Counts: pageModeOf 84, pageAccepts 72, strokePointRuns 31, joinRuns 28, phasePreservedDashOffset 48, decideSketchErase 35, decideFreehandErase 96; total 394.

Hashes (Git blob):
- `formal/Nodetto/Freehand/Model.lean`: absent → `555a21ccb5dba925c978ea9cbe5e9954d757be5e`.
- `formal/Nodetto/Freehand/Vectors.lean`: absent → `3fd89ed785d16ae76588860d7c94329b3e99d678` (prior revision `5ae624341c0254dfe31a9db96603580491f391cc`).
- `formal/Nodetto/Freehand.lean`: absent → `ae842501a118e5b9faf4abcbf033ce93bed4d795`.
- `formal/lakefile.toml`: `e915fd1bb67bdab769f1552b133942da2b903da9` → `0b001515af32b4394176dbc080b8bcbf9abb173f`.
- `impl-plans/active/freehand-model.md`: `600148fbbaf1f5ca431fe207f555cd1183b613b6` → `72a39338548c655f458335194c9e490f4923d32c` (see final-hashes.log for authoritative hash).
- `impl-plans/progress/freehand-model.md`: absent → hash in `final-hashes.log`.

Verification exit statuses: `lake build Nodetto.Freehand vectors-freehand` 0 (`build.log`); `lake exe vectors-freehand` 0 (`vectors-preview.json`, stderr `vectors-stderr.log`); JSON count check 0 (`counts.log`); forbidden-token scan 0 (`token-scan.log`).

## FH-MODEL-TI-001 revision

Added leading, interior, and trailing consecutive-break vectors while retaining all previous cases. Current gates: mkdir, build, generation, count check, coverage check, token scan, byte comparison, and boundary/realizability assertions all exited 0. Logs: `ti-001-mkdir.log`, `build.log`, `vectors-preview.json`, `vectors-stderr.log`, `counts.log`, `coverage.log`, `token-scan.log`, `ti-001-identity.log`, and `ti-001-assertions.log` under the plan evidence directory. Coverage: 31 stroke cases, including 3 consecutive-break cases. The prior progress blob was `3ad054df0c1cf98e7d6e3cac49dd5df914b3d09e`; its final blob is in `final-hashes.log`. Independent review remains pending.
