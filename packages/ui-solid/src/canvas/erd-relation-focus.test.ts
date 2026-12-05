import { describe, expect, test } from "bun:test";
import { Editor } from "@nodetto/core";
import {
  computeErdRelationFocus,
  isErdFocusPage,
} from "./erd-relation-focus.ts";

describe("erd-relation-focus", () => {
  test("emphasizes hovered table, incident relations, and 1-hop neighbors only", () => {
    const editor = new Editor();
    const pageId = editor.createPage({ name: "Schema", kind: "erd" });
    editor.setCurrentPage(pageId);
    const users = editor.createElement("erd.table", {
      semantic: { tableName: "users", columns: [] },
    });
    const orders = editor.createElement("erd.table", {
      semantic: { tableName: "orders", columns: [] },
    });
    const items = editor.createElement("erd.table", {
      semantic: { tableName: "order_items", columns: [] },
    });
    const logs = editor.createElement("erd.table", {
      semantic: { tableName: "audit_logs", columns: [] },
    });
    const relUsersOrders = editor.createElement("erd.relation", {
      semantic: {
        from: { table: users },
        to: { table: orders },
        cardinality: "1:*",
      },
    });
    const relOrdersItems = editor.createElement("erd.relation", {
      semantic: {
        from: { table: orders },
        to: { table: items },
        cardinality: "1:*",
      },
    });

    const elements = editor.store.getPageElements(pageId);
    const focus = computeErdRelationFocus(elements, users);
    expect(focus).not.toBeNull();
    expect(focus?.anchorId).toBe(users);
    expect(focus?.emphasizedIds).toEqual(
      new Set([users, orders, relUsersOrders]),
    );
    expect(focus?.emphasizedIds.has(items)).toBe(false);
    expect(focus?.emphasizedIds.has(relOrdersItems)).toBe(false);
    expect(focus?.emphasizedIds.has(logs)).toBe(false);
  });

  test("emphasizes hovered relation edge and both endpoint tables", () => {
    const editor = new Editor();
    const pageId = editor.createPage({ name: "Schema", kind: "erd" });
    editor.setCurrentPage(pageId);
    const users = editor.createElement("erd.table", {
      semantic: { tableName: "users", columns: [] },
    });
    const orders = editor.createElement("erd.table", {
      semantic: { tableName: "orders", columns: [] },
    });
    const logs = editor.createElement("erd.table", {
      semantic: { tableName: "audit_logs", columns: [] },
    });
    const rel = editor.createElement("erd.relation", {
      semantic: {
        from: { table: users },
        to: { table: orders },
        cardinality: "1:*",
      },
    });

    const focus = computeErdRelationFocus(
      editor.store.getPageElements(pageId),
      rel,
    );
    expect(focus?.anchorId).toBe(rel);
    expect(focus?.emphasizedIds).toEqual(new Set([rel, users, orders]));
    expect(focus?.emphasizedIds.has(logs)).toBe(false);
  });

  test("handles isolated tables, self-relations, and ignores unconnected frames", () => {
    const editor = new Editor();
    const pageId = editor.createPage({ name: "Schema", kind: "erd" });
    editor.setCurrentPage(pageId);
    const frame = editor.createElement("frame", {
      semantic: { name: "Billing" },
    });
    const isolated = editor.createElement("erd.table", {
      semantic: { tableName: "settings", columns: [] },
    });
    const categories = editor.createElement("erd.table", {
      semantic: { tableName: "categories", columns: [] },
    });
    const selfRel = editor.createElement("erd.relation", {
      semantic: {
        from: { table: categories },
        to: { table: categories },
        cardinality: "1:*",
      },
    });

    const elements = editor.store.getPageElements(pageId);
    expect(computeErdRelationFocus(elements, null)).toBeNull();
    expect(computeErdRelationFocus(elements, frame)).toBeNull();

    const isolatedFocus = computeErdRelationFocus(elements, isolated);
    expect(isolatedFocus?.emphasizedIds).toEqual(new Set([isolated]));

    const selfFocus = computeErdRelationFocus(elements, categories);
    expect(selfFocus?.emphasizedIds).toEqual(new Set([categories, selfRel]));
  });

  test("detects ERD focus availability by page kind or ERD elements", () => {
    const editor = new Editor();
    const freeformId = editor.currentPageId;
    expect(
      isErdFocusPage("freeform", editor.store.getPageElements(freeformId)),
    ).toBe(false);
    expect(isErdFocusPage("erd", [])).toBe(true);

    editor.createElement("erd.table", {
      semantic: { tableName: "users", columns: [] },
    });
    expect(
      isErdFocusPage("freeform", editor.store.getPageElements(freeformId)),
    ).toBe(true);
  });
});
