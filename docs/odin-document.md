# Native document verification

Run `mise run --jobs 1 verify:document`. The gate builds Raven, audits the Lean
commit model, checks the Quint model, builds checked and optimized native
binaries, exercises CLI moves and injected publication and race controls, and
replays fixed-seed and directed traces against pristine and mutated transitions.
The command prints the exact `.raven/document-gate-*/verification.log` path and
records every stage and its exit status there. Trace, mutation, and build logs
are retained in the Raven run directory identified in that log.

The model proves properties of the abstract commit transition; native tests cover
parsing and filesystem behavior. Cooperative locking cannot prevent races with
uncooperative writers. Crash recovery and cross-folder asset resolution are not
guaranteed.

Run `mise run --jobs 1 verify:page` for the native page gate. Its retained
verification log and final exit status are reported under `.raven/page-gate-*`.
The gate requires the page journey driver as well as model, replay, and native
checks; a missing stage is a failure.
