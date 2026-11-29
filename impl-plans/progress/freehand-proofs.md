# freehand-proofs progress

Status: incomplete. The accepted model and vector-audit dependencies were present. Section 6.10 and the committed plan agree on scope. No counterexample was identified by read-only inspection.

- `formal/Nodetto/Freehand/Model.lean`: pre-read blob `555a21ccb5dba925c978ea9cbe5e9954d757be5e`; unchanged.
- `formal/Nodetto/Freehand.lean`: pre-read blob `ae842501a118e5b9faf4abcbf033ce93bed4d795`; unchanged, still imports only Model.
- `formal/Nodetto/Freehand/Theorems.lean`: new draft blob `ef20b1b30d7fa3b8863ccc1f525a1f89e73f21dd`; contains 15 page and eraser declarations, but does not compile. Run and dash declarations are not yet written.
- `impl-plans/active/freehand-proofs.md`: pre-edit blob `d935a547a87afd37bd75977b475b27061166700d`; status updated to incomplete.

Verification:
- `cd formal && mise exec -- lake build Nodetto.Freehand.Theorems`: exit 1, `tmp/fv-freehand-s990/freehand-proofs/build-attempt-1.log`; unresolved goals include derived Boolean equality simplification and string prefix reduction.
- `cd formal && mise exec -- lake build Nodetto.Freehand`: exit 0, `tmp/fv-freehand-s990/freehand-proofs/build.log`; this builds the model only and does not establish proof completion.
- The assigned 24-name theorem audit: exit 1, `tmp/fv-freehand-s990/freehand-proofs/audit-theorems.log`; all names unavailable from the root because the draft is not imported, and the draft itself fails compilation.

Resume by completing and compiling all 24 proofs, importing the theorem module, then rerunning both assigned verification gates. Formal review and downstream plans remain separate.

## Continuation outcome

Implementation complete on the moving shared tree; formal review and serial integration are pending. All 24 exact Section 6.10 declarations are proved and imported. The run proofs use fold invariants; dash proofs use a bridge to integer Euclidean remainder. No design counterexample was identified.

- `formal/Nodetto/Freehand/Theorems.lean`: prior draft `ef20b1b30d7fa3b8863ccc1f525a1f89e73f21dd`; final `9a0e7aa3b557e013575e5fe73803d729b44216de`.
- `formal/Nodetto/Freehand.lean`: prior `ae842501a118e5b9faf4abcbf033ce93bed4d795`; final `93b55c91e571ea114032059efaeee998465d5c3a`.
- `impl-plans/active/freehand-proofs.md`: prior `d935a547a87afd37bd75977b475b27061166700d`; final `3482456e1c5c728850d083f19015ab6c79cc21fe`.
- `impl-plans/progress/freehand-proofs.md`: absent before implementation; previous continuation blob `db98c33250d87661cafe45546d43de2bb465e377`.
- `cd formal && mise exec -- lake build Nodetto.Freehand > ../tmp/fv-freehand-s990/freehand-proofs/build-final.log 2>&1`: exit 0.
- The exact 24-name audit command in the active plan, with output redirected to `tmp/fv-freehand-s990/freehand-proofs/audit-final.log`: exit 0; token scan, build, statements, and audit all report ok.
- Superseded compilation attempts remain in `tmp/fv-freehand-s990/freehand-proofs/build-attempt-*.log`; the final theorem module compiled in `build-attempt-12.log` with exit 0.
