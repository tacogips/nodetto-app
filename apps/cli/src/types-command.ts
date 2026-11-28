// `nodetto-cli types`: the element types an agent can add, and for one type
// its semantic fields, the editor's defaults and a ready-to-edit example.

import { Editor } from "@nodetto/core";
import {
  CAD_ELEMENT_TYPES,
  getElementTypeDefinition,
  isKnownElementType,
  type KeyOrder,
  listElementTypeDefinitions,
  PAGE_KINDS,
  type PageKind,
} from "@nodetto/ir";
import {
  type CommandIo,
  type CommandResult,
  fail,
  ok,
  parseArgs,
} from "./commands.ts";
import { helpFor } from "./help.ts";

const PARTICIPANT_RENDERING =
  "kind actor draws a stick figure with the name below; db draws a cylinder; service draws a rounded box. All keep a lifeline.";

const TYPES_OPTIONS = new Set(["--kind", "--format"]);

const GENERAL = [
  "table.sheet",
  "ui.control",
  "node.generic",
  "edge.generic",
  "shape.geo",
  "text.note",
  "text.code",
  "text.markdown",
  "frame",
  "group",
  "draw.freehand",
  "draw.sketch",
  "draw.path",
  "image.raster",
];

/** Types typically drawn on each page kind. */
const TYPICAL: Readonly<Record<PageKind, readonly string[]>> = {
  freehand: [
    "draw.freehand",
    "draw.sketch",
    "draw.path",
    "shape.geo",
    "text.note",
    "edge.generic",
    "frame",
    "group",
    "image.raster",
  ],
  freeform: GENERAL,
  architecture: [...GENERAL, "usecase.node", "usecase.relationship"],
  erd: [
    "draw.sketch",
    "erd.table",
    "erd.view",
    "erd.materialized-view",
    "erd.function",
    "erd.procedure",
    "erd.relation",
    "text.note",
    "frame",
  ],
  uml: [
    "draw.sketch",
    "uml.class",
    "uml.association",
    "uml.component",
    "uml.interface",
    "uml.port",
    "uml.component-relationship",
    "usecase.node",
    "usecase.relationship",
    "text.note",
    "frame",
  ],
  flowchart: [
    "draw.sketch",
    "shape.geo",
    "node.generic",
    "edge.generic",
    "text.note",
  ],
  state: ["draw.sketch", "state.node", "state.transition", "text.note"],
  sequence: [
    "draw.sketch",
    "sequence.participant",
    "sequence.message",
    "sequence.activation",
    "text.note",
  ],
  bpmn: [
    "draw.sketch",
    "bpmn.participant",
    "bpmn.lane",
    "bpmn.task",
    "bpmn.subProcess",
    "bpmn.callActivity",
    "bpmn.event",
    "bpmn.boundaryEvent",
    "bpmn.gateway",
    "bpmn.dataObject",
    "bpmn.dataStore",
    "bpmn.textAnnotation",
    "bpmn.group",
    "bpmn.sequenceFlow",
    "bpmn.messageFlow",
    "bpmn.association",
    "bpmn.dataAssociation",
  ],
  breadboard: [
    "draw.sketch",
    "breadboard.board",
    "breadboard.wire",
    "breadboard.resistor",
    "breadboard.led",
    "breadboard.capacitor",
    "breadboard.diode",
    "breadboard.transistor",
    "breadboard.button",
    "breadboard.potentiometer",
    "breadboard.ic",
    "breadboard.header",
    "breadboard.battery",
    "breadboard.netlist",
    "text.note",
  ],
  pcb: [
    "draw.sketch",
    "pcb.board",
    "pcb.footprint",
    "pcb.track",
    "pcb.via",
    "pcb.zone",
    "pcb.graphic",
  ],
  cad3d: CAD_ELEMENT_TYPES,
};

function isPageKind(value: string): value is PageKind {
  return (PAGE_KINDS as readonly string[]).includes(value);
}

function fieldTree(order: KeyOrder, indent: string): string[] {
  const lines: string[] = [];
  for (const key of order.keys) {
    lines.push(`${indent}${key}`);
    const child = order.children?.[key];
    if (child) lines.push(...fieldTree(child, `${indent}  `));
  }
  return lines;
}

export function typesCommand(
  _io: CommandIo,
  args: readonly string[],
): CommandResult {
  const parsed = parseArgs(args, TYPES_OPTIONS, new Set());
  if (typeof parsed === "string")
    return fail(`${parsed}\n\n${helpFor("types")}`);
  if (parsed.positional.length > 1)
    return fail(`types takes at most one type.\n\n${helpFor("types")}`);
  const format = parsed.options.get("--format") ?? "text";
  if (format !== "text" && format !== "json")
    return fail(`Unsupported format "${format}". Choose text or json.`);
  const kind = parsed.options.get("--kind");
  if (kind !== undefined && !isPageKind(kind))
    return fail(
      `Unknown page kind "${kind}". Choose ${PAGE_KINDS.join(", ")}.`,
    );

  const type = parsed.positional[0];
  if (type === undefined) {
    const definitions = listElementTypeDefinitions().filter(
      (definition) =>
        kind === undefined || TYPICAL[kind].includes(definition.type),
    );
    if (format === "json")
      return ok(
        `${JSON.stringify(
          definitions.map((definition) => ({
            type: definition.type,
            category: definition.category,
            pageKinds: PAGE_KINDS.filter((pageKind) =>
              TYPICAL[pageKind].includes(definition.type),
            ),
          })),
          null,
          2,
        )}\n`,
      );
    const lines = PAGE_KINDS.filter(
      (pageKind) => kind === undefined || pageKind === kind,
    ).map(
      (pageKind) =>
        `${pageKind}: ${TYPICAL[pageKind].filter((name) => definitions.some((definition) => definition.type === name)).join(", ")}`,
    );
    return ok(
      `Element types typically used per page kind:\n${lines.map((line) => `  ${line}`).join("\n")}\n\nRun "nodetto-cli shapes <words>" for drawable shapes by shape ID, e.g. geo:actor (stick figure).\nRun "nodetto-cli types <type>" for its fields and an example.\n`,
    );
  }

  if (!isKnownElementType(type))
    return fail(
      `Unknown element type "${type}". Run "nodetto-cli types" for the list.`,
    );
  const definition = getElementTypeDefinition(type);
  if (!definition) return fail(`Unknown element type "${type}".`);
  const util = new Editor().registry.getOrFallback(type);
  const semantic = util.defaultSemantic();
  const visual = util.defaultVisual();
  const pageKinds = PAGE_KINDS.filter((pageKind) =>
    TYPICAL[pageKind].includes(type),
  );
  const example = {
    op: "add",
    page: "<page id>",
    type,
    semantic,
    visual: { ...visual, x: 0, y: 0 },
  };
  const notes =
    type === "sequence.message"
      ? [
          "Equal from and to draw a self-call loop; connect from a participant to itself creates one on the next row.",
        ]
      : type === "draw.sketch"
        ? [
            "Valid on all non-cad3d page kinds; omitted viewBox uses immutable 320x220 defaults.",
          ]
        : undefined;
  if (format === "json")
    return ok(
      `${JSON.stringify(
        {
          type,
          category: definition.category,
          pageKinds,
          fields: definition.keyOrder,
          defaultSemantic: semantic,
          defaultVisual: visual,
          example,
          ...(notes ? { notes } : {}),
          ...(type === "sequence.participant"
            ? { rendering: PARTICIPANT_RENDERING }
            : {}),
        },
        null,
        2,
      )}\n`,
    );
  const lines = [
    `${type} (${definition.category}${pageKinds.length ? `; used on ${pageKinds.join(", ")} pages` : ""})`,
    "",
    "Semantic fields (nested fields indented):",
    ...fieldTree(definition.keyOrder, "  "),
    "",
    `Default semantic: ${JSON.stringify(semantic)}`,
    `Default visual: ${JSON.stringify(visual)}`,
    `References: deleting a referenced element ${definition.onReferenceDeleted === "cascade" ? "deletes this element too" : "clears the reference"}.`,
    ...(notes ?? []),
    ...(type === "sequence.participant"
      ? [`Rendering: ${PARTICIPANT_RENDERING}`]
      : []),
    "",
    "Example operation for nodetto-cli edit:",
    `  ${JSON.stringify(example)}`,
  ];
  return ok(`${lines.join("\n")}\n`);
}
