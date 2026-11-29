---
name: nodetto-bpmn-workflows
description: Author, lint, import, and export BPMN 2.0 process diagrams (pools, lanes, tasks, events, gateways, flows).
license: MIT
---

# Nodetto BPMN 2.0 Workflows

Use this workflow when creating or validating BPMN process diagrams.

## Steps
1. Create a page with `"kind": "bpmn"`.
2. Add pools/lanes (`bpmn.pool`, `bpmn.lane`), flow nodes (`bpmn.start-event`, `bpmn.task`, `bpmn.user-task`, `bpmn.service-task`, `bpmn.exclusive-gateway`, `bpmn.parallel-gateway`, `bpmn.end-event`), and connect them with `bpmn.sequence-flow` or `bpmn.message-flow`.
3. Validate BPMN rules (start/end connectivity, gateway branching, cross-pool message flows) with `nodetto_lint`.
4. Import or export standard BPMN 2.0 XML:
   - Import: `nodetto_import` with `args: ["process.bpmn", "--output", "process.jsonl"]`
   - Export: `nodetto_export` with `args: ["process.jsonl", "--format", "bpmn", "--output", "process.bpmn"]`.
