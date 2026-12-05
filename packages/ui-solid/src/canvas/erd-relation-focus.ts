import { endpointReaderFor } from "@nodetto/core";
import {
  getElementTypeDefinition,
  type Element,
  type ElementId,
  type PageKind,
} from "@nodetto/ir";

export interface ErdRelationFocus {
  readonly anchorId: ElementId;
  readonly emphasizedIds: ReadonlySet<ElementId>;
}

function isEdgeElement(element: Element): boolean {
  return getElementTypeDefinition(element.type)?.category === "edge";
}

function readEdgeEndpoints(
  element: Element,
): { readonly from: ElementId; readonly to: ElementId } | null {
  if (!isEdgeElement(element)) return null;
  const endpoints = endpointReaderFor(element.type)(element.semantic);
  if (!endpoints) return null;
  return {
    from: endpoints.from as ElementId,
    to: endpoints.to as ElementId,
  };
}

/** True when the current page is an ERD page or contains ERD elements. */
export function isErdFocusPage(
  pageKind: PageKind | undefined,
  elements: readonly Element[],
): boolean {
  if (pageKind === "erd") return true;
  return elements.some(
    (element) =>
      element.type === "erd.table" || element.type === "erd.relation",
  );
}

/**
 * Compute which elements stay emphasized when hovering `hoveredId` in ERD
 * relation-focus mode. Returns `null` when nothing should be dimmed.
 */
export function computeErdRelationFocus(
  elements: readonly Element[],
  hoveredId: ElementId | null,
): ErdRelationFocus | null {
  if (!hoveredId) return null;
  const byId = new Map<ElementId, Element>();
  for (const element of elements) byId.set(element.id, element);
  const anchor = byId.get(hoveredId);
  if (!anchor) return null;

  const emphasized = new Set<ElementId>([anchor.id]);

  if (isEdgeElement(anchor)) {
    const endpoints = readEdgeEndpoints(anchor);
    if (endpoints) {
      if (endpoints.from && byId.has(endpoints.from))
        emphasized.add(endpoints.from);
      if (endpoints.to && byId.has(endpoints.to)) emphasized.add(endpoints.to);
    }
    return { anchorId: anchor.id, emphasizedIds: emphasized };
  }

  let incidentCount = 0;
  for (const element of elements) {
    const endpoints = readEdgeEndpoints(element);
    if (!endpoints) continue;
    if (endpoints.from === anchor.id || endpoints.to === anchor.id) {
      incidentCount += 1;
      emphasized.add(element.id);
      if (endpoints.from && byId.has(endpoints.from))
        emphasized.add(endpoints.from);
      if (endpoints.to && byId.has(endpoints.to)) emphasized.add(endpoints.to);
    }
  }

  // Passing the pointer over an unconnected background frame or group should
  // not dim the tables sitting inside it.
  if (
    incidentCount === 0 &&
    (anchor.type === "frame" || anchor.type === "group")
  ) {
    return null;
  }

  return { anchorId: anchor.id, emphasizedIds: emphasized };
}
