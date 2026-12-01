# cap-r22-p2-lattice-guards progress

2026-12-01: Implemented shared NaN tolerance validation, visible body validation, nonnegative overlap tolerance, and empty Boolean-step short-circuits. Added constrained-budget pair and census tests for Difference and Intersection, including hitting-base controls. Hidden suffix lookup remains intact. Design Section 33 and plan were checked for alignment; no dependencies.

Source git hash-object before: `abd6bfffa333dd0cd2c36ae75eeffdd1e9679dd6`; after: `60bfda1666dfe0e72e7f77667d24b3e34bd95ce3`. Shared-tree final verification included interference.rs `48767938356582d33092a1ccf07d5faa38eb5fa4`. Per-edit intent and diff recorded under `tmp/cap-r22-s1004/cap-r22-p2-lattice-guards/`.

Verification on moving shared tree, all exits 0:
- `mkdir -p tmp/cap-r22-s1004/cap-r22-p2-lattice-guards && rustfmt --edition 2021 --check crates/capture/src/lattice.rs > tmp/cap-r22-s1004/cap-r22-p2-lattice-guards/fmt.log 2>&1` (format).
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/cap-r22-p2 cargo clippy -p nodetto-capture --lib -- -D warnings > tmp/cap-r22-s1004/cap-r22-p2-lattice-guards/clippy-final.log 2>&1` (lint).
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/cap-r22-p2 cargo test -p nodetto-capture --lib lattice:: > tmp/cap-r22-s1004/cap-r22-p2-lattice-guards/lattice-tests-final.log 2>&1` (10 passed).
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/cap-r22-p2 cargo test -p nodetto-capture --lib phase_allowances_carry_over_between_bodies_and_view_pairs > tmp/cap-r22-s1004/cap-r22-p2-lattice-guards/phase-allowances-final.log 2>&1` (1 passed).
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/cap-r22-p2 cargo test -p nodetto-capture --test census hidden_shared_cut_is_reported_without_interference -- --exact > tmp/cap-r22-s1004/cap-r22-p2-lattice-guards/census-hidden-final.log 2>&1` (1 passed).

A prior phase test failed to compile due to an in-progress sibling change in interference.rs (exit 101, `tmp/cap-r22-s1004/cap-r22-p2-lattice-guards/phase-allowances.log`); the sibling corrected it and the current-source rerun passed. Formal review, stable integrated verification, staging and commit remain downstream.
