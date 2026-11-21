// `nodetto-cli lint`: notation, text layout, diagram, app design, glyph and
// keyboard findings per page, as text or JSON.

import {
  BpmnLintConfigError,
  Editor,
  keyboardFindings,
  lintBpmnPage,
  lintBreadboardPage,
  lintTextLayoutPage,
  lintAppDesignPage,
  isAppLintPage,
  TEXT_LAYOUT_LINT_PAGE_KINDS,
  parseLintConfig,
  recommendedLintConfig,
} from "@nodetto/core";
import { importBpmnXml } from "@nodetto/io";
import type { Document, Page } from "@nodetto/ir";
import {
  EXIT_DRIFT,
  EXIT_OK,
  type CommandIo,
  type CommandResult,
  fail,
  loadDocument,
  ok,
  parseArgs,
  selectPage,
  warningLines,
} from "./commands.ts";
import { helpFor } from "./help.ts";
import {
  diagramLintApplies,
  formatFixLines,
  lintDiagramPages,
  LINT_NO_PAGES_MESSAGE,
} from "./lint-diagram.ts";
import { lintMetrics, formatMetricsLines } from "./lint-metrics.ts";
import { glyphMissingMessage, glyphRowsByPage } from "./glyph-coverage.ts";

const LINT_OPTIONS = new Set(["--page", "--config", "--format", "--font-dir"]);

interface LintFindingRow {
  readonly elementId: string;
  readonly severity: "error" | "warning";
  readonly message: string;
  readonly ruleId: string;
  readonly pin?: number;
  readonly context?: {
    readonly screenId?: string;
    readonly instanceId?: string;
  };
}

export function lintCommand(
  io: CommandIo,
  args: readonly string[],
): CommandResult {
  const parsed = parseArgs(args, LINT_OPTIONS, new Set(["--fix", "--metrics"]));
  if (typeof parsed === "string")
    return fail(`${parsed}\n\n${helpFor("lint")}`);
  if (parsed.positional.length !== 1)
    return fail(`lint expects exactly one input path.\n\n${helpFor("lint")}`);
  const path = parsed.positional[0] as string;
  const format = parsed.options.get("--format") ?? "text";
  if (format !== "text" && format !== "json")
    return fail(`Unsupported format "${format}". Choose text or json.`);

  let document: Document;
  let context: { readonly missingDi?: readonly string[] } = {};
  let stderr = "";
  if (path.toLowerCase().endsWith(".bpmn")) {
    let source: string;
    try {
      source = io.readText(path);
    } catch (cause) {
      return fail(
        `Cannot read ${path}: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
    try {
      const imported = importBpmnXml(source, {
        title: path
          .split(/[\\/]/)
          .at(-1)
          ?.replace(/\.bpmn$/i, ""),
      });
      document = imported.document;
      context = { missingDi: imported.missingDi };
      stderr = warningLines(imported.warnings);
    } catch (cause) {
      return fail(
        `Cannot parse BPMN ${path}: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
  } else {
    const loaded = loadDocument(io, path);
    if (typeof loaded === "string") return fail(loaded);
    document = loaded.document;
    stderr = loaded.warnings;
  }

  let appEditor = new Editor({ document });
  const pages = document.pages.filter(
    (page) =>
      page.kind === "bpmn" ||
      page.kind === "breadboard" ||
      page.kind === "keyboard" ||
      TEXT_LAYOUT_LINT_PAGE_KINDS.includes(page.kind) ||
      diagramLintApplies(document, page) ||
      isAppLintPage(appEditor.store, page),
  );
  const notationIds = new Set(
    pages
      .filter(
        (page) =>
          page.kind === "bpmn" ||
          page.kind === "breadboard" ||
          page.kind === "keyboard" ||
          TEXT_LAYOUT_LINT_PAGE_KINDS.includes(page.kind) ||
          diagramLintApplies(document, page),
      )
      .map((page) => page.id),
  );
  const lintableIds = new Set(pages.map((page) => page.id));
  const glyphRows = glyphRowsByPage(document, (text) =>
    io.fontCoverage?.(text, parsed.options.get("--font-dir")),
  );
  const query = parsed.options.get("--page");
  let selectedPages: readonly Page[];
  if (query !== undefined) {
    let selected = pages.length
      ? selectPage(document, query, pages, LINT_NO_PAGES_MESSAGE)
      : LINT_NO_PAGES_MESSAGE;
    if (typeof selected === "string") {
      const firstError = selected;
      const fallback = selectPage(
        document,
        query,
        document.pages,
        LINT_NO_PAGES_MESSAGE,
      );
      if (typeof fallback === "string" || !glyphRows.get(fallback.id)?.length)
        return fail(firstError);
      selected = fallback;
    }
    selectedPages = [selected];
  } else {
    selectedPages = document.pages.filter(
      (page) => lintableIds.has(page.id) || glyphRows.get(page.id)?.length,
    );
  }
  if (!selectedPages.length) return fail(LINT_NO_PAGES_MESSAGE);

  let config = recommendedLintConfig();
  const hasBpmn = selectedPages.some((page) => page.kind === "bpmn");
  const configPath = parsed.options.get("--config");
  const discoveredPath = hasBpmn
    ? (configPath ?? (io.exists?.(".bpmnlintrc") ? ".bpmnlintrc" : undefined))
    : undefined;
  if (discoveredPath !== undefined) {
    let source: string;
    try {
      source = io.readText(discoveredPath);
    } catch (cause) {
      return fail(
        `Cannot read ${discoveredPath}: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
    try {
      config = parseLintConfig(source);
    } catch (cause) {
      if (cause instanceof BpmnLintConfigError) return fail(cause.message);
      return fail(
        `Cannot parse ${discoveredPath}: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
  }

  const diagram = lintDiagramPages(io, path, document, {
    fix: parsed.flags.has("--fix"),
    ...(query === undefined ? {} : { pageId: selectedPages[0]?.id }),
    textLayoutPageIds: selectedPages
      .filter((page) => TEXT_LAYOUT_LINT_PAGE_KINDS.includes(page.kind))
      .map((page) => page.id),
    format,
  });
  if (diagram.error) return fail(diagram.error);
  if (diagram.written) {
    const reloaded = loadDocument(io, path);
    if (typeof reloaded === "string") return fail(reloaded);
    document = reloaded.document;
    appEditor = new Editor({ document });
  }
  const metrics = parsed.flags.has("--metrics")
    ? lintMetrics(
        document,
        selectedPages.map((page) => page.id),
      )
    : new Map();
  const reports: {
    readonly page: Page;
    readonly findings: readonly LintFindingRow[];
  }[] = selectedPages.map((page) => ({
    page,
    findings: [
      ...(notationIds.has(page.id)
        ? page.kind === "bpmn"
          ? lintBpmnPage(document, page.id, config, context).map(
              ({ elementId, severity, message, ruleId }) => ({
                elementId,
                severity,
                message,
                ruleId,
              }),
            )
          : page.kind === "keyboard"
            ? keyboardFindings(document, page.id).map(
                ({ elementId, severity, message, ruleId }) => ({
                  elementId,
                  severity,
                  message,
                  ruleId,
                }),
              )
            : page.kind === "breadboard"
              ? lintBreadboardPage(document, page.id).map(
                  ({ elementId, severity, message, ruleId, pin }) => ({
                    elementId,
                    severity,
                    message,
                    ruleId,
                    ...(pin === undefined ? {} : { pin }),
                  }),
                )
              : lintTextLayoutPage(document, page.id).map(
                  ({ elementId, severity, message, ruleId }) => ({
                    elementId,
                    severity,
                    message,
                    ruleId,
                  }),
                )
        : []),
      ...(glyphRows.get(page.id) ?? []).map((row) => ({
        elementId: row.elementId,
        severity: "warning" as const,
        ruleId: "glyph-missing",
        message: glyphMissingMessage(row.codePoints),
      })),
    ],
  }));
  const combinedReports: { page: Page; findings: readonly LintFindingRow[] }[] =
    reports.map((report) => ({
      ...report,
      findings: [
        ...report.findings,
        ...diagram.rows.filter((row) => row.pageId === report.page.id),
        ...(isAppLintPage(appEditor.store, report.page)
          ? lintAppDesignPage(
              appEditor.store,
              report.page,
              appEditor.createShapeContext(),
            )
          : []),
      ],
    }));
  const allFindings = combinedReports.flatMap((report) => report.findings);
  const errors = allFindings.filter(
    (finding) => finding.severity === "error",
  ).length;
  const warnings = allFindings.length - errors;
  if (format === "json") {
    const report = {
      input: path,
      pages: combinedReports.map(({ page, findings }) => ({
        pageId: page.id,
        pageName: page.name,
        ...(parsed.flags.has("--metrics")
          ? { metrics: metrics.get(page.id) ?? null }
          : {}),
        findings: findings.map((finding) => ({
          elementId: finding.elementId,
          severity: finding.severity,
          message: finding.message,
          ruleId: finding.ruleId,
          ...(finding.context === undefined
            ? {}
            : { context: finding.context }),
          ...(page.kind === "breadboard" && finding.pin !== undefined
            ? { pin: finding.pin }
            : {}),
        })),
      })),
      ...(parsed.flags.has("--fix") ? { fixes: diagram.fixes } : {}),
      summary: {
        problems: allFindings.length,
        errors,
        warnings,
        ...(parsed.flags.has("--metrics")
          ? {
              metrics: [...metrics.values()].reduce(
                (sum, value) => ({
                  edgeCrossings: sum.edgeCrossings + value.edgeCrossings,
                  labelOverlaps: sum.labelOverlaps + value.labelOverlaps,
                  segmentOverlaps: sum.segmentOverlaps + value.segmentOverlaps,
                }),
                { edgeCrossings: 0, labelOverlaps: 0, segmentOverlaps: 0 },
              ),
            }
          : {}),
      },
    };
    return {
      exitCode: errors ? EXIT_DRIFT : EXIT_OK,
      stdout: `${JSON.stringify(report, null, 2)}\n`,
      stderr,
    };
  }
  const fixLines = formatFixLines(diagram.fixes);
  const metricLines = formatMetricsLines(document, metrics);
  if (!allFindings.length)
    return ok(
      [fixLines, metricLines].filter(Boolean).join("\n") +
        (fixLines || metricLines ? "\n" : ""),
      stderr,
    );
  const output = [...(fixLines ? [fixLines] : []), path];
  for (const { page, findings } of combinedReports) {
    if (!findings.length) continue;
    if (reports.length > 1) output.push(`page ${page.name} (${page.id})`);
    const columns = findings.map((finding) => [
      finding.elementId,
      finding.severity,
      finding.message,
      finding.ruleId,
    ]);
    const widths = [0, 1, 2, 3].map((column) =>
      Math.max(...columns.map((row) => (row[column] as string).length)),
    );
    for (const row of columns)
      output.push(
        `  ${row
          .map((value, index) =>
            (value as string).padEnd(widths[index] as number),
          )
          .join("  ")
          .trimEnd()}`,
      );
  }
  output.push(
    "",
    `${allFindings.length} ${allFindings.length === 1 ? "problem" : "problems"} (${errors} errors, ${warnings} warnings)`,
  );
  if (metricLines) output.push(metricLines);
  return {
    exitCode: errors ? EXIT_DRIFT : EXIT_OK,
    stdout: `${output.join("\n")}\n`,
    stderr,
  };
}
