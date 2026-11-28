import {
  availableMermaidKinds,
  exportMermaid,
  exportD2,
  exportDrawio,
  type MermaidDiagramKind,
} from "@nodetto/io";
import { encodeRasterDataUrl, isRasterAttachmentPath } from "@nodetto/ir";
// `nodetto-cli export`: page artwork, semantic diagrams and developer handoff.
//
// SVG is the core serializer's page export, byte for byte what the app's page
// export produces. PNG rasterizes that SVG with resvg instead of a browser
// canvas, and PDF embeds the PNG with the app's page layout rules.

import {
  Editor,
  documentPdfPlan,
  exportMarkdownDocument,
  collectTextRuns,
  pdfLayout,
  type PdfPageSpec,
  orderedTopLevelFrames,
  frameFileStem,
  lintTextLayoutPage,
  TEXT_LAYOUT_LINT_PAGE_KINDS,
  exportHandoff,
  HANDOFF_FORMATS,
  type HandoffFormat,
  exportHtmlBundle,
  exportPrototypeHtml,
  encodeHtmlBundleZip,
  PDF_PAGE_SIZES,
  type PdfOptions,
  type PdfOrientation,
  type PdfPageSize,
  RASTER_SCALES,
  rasterDimensions,
  snapSvgFrameToPixels,
  svgRasterDimensions,
} from "@nodetto/core";
import {
  type CommandIo,
  type CommandResult,
  fail,
  loadDocument,
  ok,
  parseArgs,
  selectPage,
  writeOutput,
} from "./commands.ts";
import { helpFor } from "./help.ts";
import { collapseWarnings } from "./warnings.ts";
import { resolveId } from "./ids.ts";
import {
  attributeTargetGlyphs,
  glyphMissingMessage,
} from "./glyph-coverage.ts";

const EXPORT_OPTIONS = new Set([
  "--format",
  "--theme",
  "--page",
  "--output",
  "--output-dir",
  "--padding",
  "--background",
  "--scale",
  "--pdf-page",
  "--orientation",
  "--margin",
  "--element",
  "--font-dir",
  "--mermaid-kind",
  "--code-format",
  "--flow",
  "--device",
]);

const EXPORT_FORMATS = [
  "markdown",
  "svg",
  "png",
  "pdf",
  "html",
  "prototype",
  "mermaid",
  "d2",
  "drawio",
  "code",
] as const;
type ExportFormat = (typeof EXPORT_FORMATS)[number];
function isExportFormat(value: string | undefined): value is ExportFormat {
  return EXPORT_FORMATS.some((format) => format === value);
}

function isPdfPageSize(value: string): value is PdfPageSize {
  return Object.hasOwn(PDF_PAGE_SIZES, value);
}

function isOrientation(value: string): value is PdfOrientation {
  return value === "portrait" || value === "landscape";
}

function parseNumber(value: string | undefined, fallback: number): number {
  return value === undefined ? fallback : Number(value);
}

export interface RasterBackend {
  rasterize(
    svg: string,
    scale: number,
    fontDir: string | undefined,
    fallback?: boolean,
  ): Promise<Uint8Array>;
  pagesToPdf?(
    pages: readonly { png: Uint8Array; spec: PdfPageSpec }[],
  ): Promise<Uint8Array>;
  pngToPdf(
    png: Uint8Array,
    width: number,
    height: number,
    options: PdfOptions,
  ): Promise<Uint8Array>;
}

function describe(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export async function exportCommand(
  io: CommandIo,
  args: readonly string[],
  backend?: RasterBackend,
): Promise<CommandResult> {
  const parsed = parseArgs(
    args,
    EXPORT_OPTIONS,
    new Set(["--prototype", "--frames", "--document"]),
  );
  if (typeof parsed === "string")
    return fail(`${parsed}\n\n${helpFor("export")}`);
  if (parsed.positional.length !== 1)
    return fail(
      `export expects exactly one document path.\n\n${helpFor("export")}`,
    );
  const path = parsed.positional[0] as string;
  const format = parsed.options.get("--format");
  if (!isExportFormat(format))
    return fail(
      format === undefined
        ? `export requires --format ${EXPORT_FORMATS.join(", ")}.\n\n${helpFor("export")}`
        : `Unsupported format "${format}". Choose ${EXPORT_FORMATS.join(", ")}.`,
    );
  const exportFormat: ExportFormat = format;
  const theme = parsed.options.get("--theme") ?? "light";
  if (theme !== "light" && theme !== "dark")
    return fail("--theme must be light or dark.");
  if (
    parsed.options.has("--theme") &&
    !["svg", "png", "pdf"].includes(exportFormat)
  )
    return fail("--theme requires svg, png or pdf format.");
  const prototypeView = parsed.flags.has("--prototype");
  if (
    prototypeView &&
    (parsed.options.has("--element") ||
      !["svg", "png", "pdf"].includes(exportFormat))
  )
    return fail("--prototype draws a whole page; remove --element", 1);
  const outputPath = parsed.options.get("--output");
  const frames = parsed.flags.has("--frames");
  const outputDir = parsed.options.get("--output-dir");
  const device = parsed.options.get("--device") ?? "frame";
  const documentExport =
    parsed.flags.has("--document") || exportFormat === "markdown";
  if (
    parsed.flags.has("--document") &&
    exportFormat !== "pdf" &&
    exportFormat !== "markdown"
  )
    return fail("--document is valid only with --format pdf or markdown.");
  if (documentExport) {
    for (const flag of [
      "--page",
      "--element",
      "--frames",
      "--pdf-page",
      "--orientation",
      "--margin",
    ])
      if (parsed.options.has(flag) || parsed.flags.has(flag))
        return fail(`--document conflicts with ${flag}.`);
    if (!outputPath) return fail("Document export requires --output.");
    if (exportFormat === "markdown" && !outputPath.endsWith(".md"))
      return fail("Markdown export requires --output ending in .md.");
  }

  if (exportFormat === "prototype") {
    if (prototypeView || frames || parsed.options.has("--element"))
      return fail(
        "Prototype export conflicts with --prototype, --frames and --element.",
        1,
      );
    if (!outputPath?.endsWith(".html"))
      return fail("Prototype export requires --output ending in .html.", 1);
    if (device !== "none" && device !== "frame")
      return fail("--device must be none or frame.", 1);
  } else if (parsed.options.has("--flow") || parsed.options.has("--device")) {
    return fail("--flow and --device require --format prototype.", 1);
  }
  if (frames) {
    if (!outputDir) return fail("--frames requires --output-dir.", 1);
    if (exportFormat !== "png" && exportFormat !== "svg")
      return fail("--frames requires --format png or svg.", 1);
    if (parsed.options.has("--element") || outputPath !== undefined)
      return fail("--frames conflicts with --element and --output.", 1);
    if (!io.exists?.(outputDir))
      return fail(
        `output directory ${outputDir} does not exist; create it first`,
        1,
      );
  }
  if (
    ["png", "pdf", "html"].includes(exportFormat) &&
    outputPath === undefined &&
    !frames
  )
    return fail(`${exportFormat.toUpperCase()} export requires --output.`);

  const mermaidKind = parsed.options.get("--mermaid-kind");
  if (mermaidKind !== undefined && exportFormat !== "mermaid")
    return fail("--mermaid-kind requires --format mermaid.");
  const codeFormat = parsed.options.get("--code-format") ?? "css";
  if (!HANDOFF_FORMATS.includes(codeFormat as HandoffFormat))
    return fail(`--code-format must be one of ${HANDOFF_FORMATS.join(", ")}.`);
  if (parsed.options.has("--code-format") && exportFormat !== "code")
    return fail("--code-format requires --format code.");
  const padding = parseNumber(parsed.options.get("--padding"), 16);
  if (!Number.isFinite(padding) || padding < 0 || padding > 256)
    return fail("--padding must be a number between 0 and 256.");
  const backgroundOption = parsed.options.get("--background");
  const background =
    backgroundOption === "transparent"
      ? null
      : (backgroundOption ?? (exportFormat === "svg" ? null : "#ffffff"));
  if (background !== null && !/^#[0-9a-f]{6}$/i.test(background))
    return fail(
      "--background must be a six-digit hex color (#rrggbb) or transparent.",
    );
  const scaleOption = parsed.options.get("--scale");
  const requestedScale = parseNumber(
    scaleOption,
    exportFormat === "pdf" ? 2 : 1,
  );
  if (!RASTER_SCALES.some((value) => value === requestedScale))
    return fail(`--scale must be one of ${RASTER_SCALES.join(", ")}.`);
  const pageSize = parsed.options.get("--pdf-page") ?? "artwork";
  if (!isPdfPageSize(pageSize))
    return fail("--pdf-page must be artwork, a4 or letter.");
  const orientation = parsed.options.get("--orientation") ?? "portrait";
  if (!isOrientation(orientation))
    return fail("--orientation must be portrait or landscape.");
  const marginMm = parseNumber(parsed.options.get("--margin"), 10);

  const loaded = loadDocument(io, path);
  if (typeof loaded === "string") return fail(loaded);
  const elementQuery = parsed.options.get("--element");
  let pageQuery = parsed.options.get("--page");
  let elementId: string | undefined;
  if (elementQuery !== undefined) {
    const resolved = resolveId(
      elementQuery,
      loaded.document.elements.map((element) => element.id),
    );
    if (!resolved.ok) return fail(resolved.message);
    elementId = resolved.id;
    const owner = loaded.document.elements.find(
      (element) => element.id === resolved.id,
    );
    if (pageQuery === undefined) pageQuery = owner?.page;
  }
  if (exportFormat === "drawio") {
    // A draw.io file holds every page unless one is asked for.
    if (elementId) return fail("drawio exports whole pages; omit --element.");
    let pageIds: readonly string[] | undefined;
    if (pageQuery !== undefined) {
      const only = selectPage(
        loaded.document,
        pageQuery,
        loaded.document.pages,
        "The document has no pages.",
        "pages",
      );
      if (typeof only === "string") return fail(only);
      pageIds = [only.id];
    }
    try {
      const report = exportDrawio(loaded.document, pageIds ? { pageIds } : {});
      const warnings =
        loaded.warnings +
        report.warnings
          .map((warning) => `warning: ${warning.message}\n`)
          .join("");
      if (outputPath === undefined) return ok(report.xml, warnings);
      const failure = writeOutput(io, outputPath, report.xml);
      return failure
        ? fail(`${warnings}${failure}`)
        : ok("", `${warnings}Wrote ${outputPath}.\n`);
    } catch (error) {
      return fail(`Cannot export drawio: ${describe(error)}`);
    }
  }
  if (documentExport) {
    try {
      const editor = new Editor({ document: loaded.document });
      const resolveAsset = (source: string): string => {
        const cached = editor.assets.resolve(source);
        if (cached) return cached;
        if (!isRasterAttachmentPath(source) || !io.readAttachment)
          throw new Error(`Missing attachment: ${source}`);
        const data = encodeRasterDataUrl(io.readAttachment(path, source));
        editor.assets.set(source, data);
        return data;
      };
      const target = outputPath as string;
      if (exportFormat === "markdown") {
        const slash = Math.max(
          target.lastIndexOf("/"),
          target.lastIndexOf("\\"),
        );
        const directory = slash < 0 ? "." : target.slice(0, slash) || "/";
        const stem = target.slice(slash + 1, -3);
        const assetDir = `${stem}.assets`;
        const result = exportMarkdownDocument(editor, {
          assetDir,
          resolveAsset,
        });
        if (result.assets.length) {
          if (!io.ensureDir)
            return fail("This host cannot create directories.", 1);
          await io.ensureDir(`${directory}/${assetDir}`);
          for (const asset of result.assets) {
            const failure = writeOutput(
              io,
              `${directory}/${assetDir}/${asset.name}`,
              asset.svg,
            );
            if (failure) return fail(failure, 1);
          }
        }
        const failure = writeOutput(io, target, result.markdown);
        return failure
          ? fail(failure, 1)
          : ok("", `${loaded.warnings}Wrote ${target}.\n`);
      }
      const plans = documentPdfPlan(editor, { background, resolveAsset }).map(
        (plan) => ({
          ...plan,
          svg:
            editor.exportPageSvgOf(plan.ref.pageId, {
              viewport: plan.ref.rect,
              background,
              resolveAsset,
              canvasMode: theme,
            }) ?? plan.svg,
        }),
      );
      const renderer = backend ?? (await import("./raster-backend.ts"));
      if (!renderer.pagesToPdf)
        return fail("This host cannot export multi-page PDF.", 1);
      const pages = [];
      for (const plan of plans) {
        rasterDimensions(plan.spec.width, plan.spec.height, requestedScale);
        pages.push({
          png: await renderer.rasterize(
            plan.svg,
            requestedScale,
            parsed.options.get("--font-dir"),
          ),
          spec: plan.spec,
        });
      }
      if (!io.writeBytes)
        return fail("This environment cannot write binary files.", 1);
      io.writeBytes(target, await renderer.pagesToPdf(pages));
      return ok(
        "",
        `${loaded.warnings}Wrote ${target} (${pages.length} pages).\n`,
      );
    } catch (cause) {
      return fail(`Cannot export: ${describe(cause)}`, 1);
    }
  }
  const page = selectPage(
    loaded.document,
    pageQuery,
    loaded.document.pages,
    "The document has no pages.",
    "pages",
  );
  if (typeof page === "string") return fail(page);
  if (
    elementId &&
    loaded.document.elements.find((element) => element.id === elementId)
      ?.page !== page.id
  )
    return fail("--element does not belong to the selected --page.");
  if (elementId && (exportFormat === "mermaid" || exportFormat === "d2"))
    return fail(`${exportFormat} exports a whole page; omit --element.`);
  if (exportFormat === "code" && !elementId)
    return fail(
      "Code export requires --element (select an artboard for generated code).",
    );
  const editor = new Editor({ document: loaded.document });
  editor.setCurrentPage(page.id);
  if (frames) {
    const frameIds = orderedTopLevelFrames(
      editor.store,
      page.id,
      editor.createShapeContext(),
    );
    const lines: string[] = [];
    let warnings = "";
    for (const [index, id] of frameIds.entries()) {
      const frame = editor.store.get(id);
      const name =
        (frame?.semantic as { name?: string } | undefined)?.name ?? "Frame";
      const filename = `${frameFileStem(index, name)}.${exportFormat}`;
      const forwarded: string[] = [];
      for (let i = 0; i < args.length; i += 1) {
        if (args[i] === "--frames" || args[i] === "--prototype") continue;
        if (args[i] === "--output-dir") {
          i += 1;
          continue;
        }
        forwarded.push(args[i] as string);
      }
      forwarded.push("--element", id, "--output", `${outputDir}/${filename}`);
      const result = await exportCommand(io, forwarded, backend);
      if (result.exitCode !== 0) return result;
      warnings += result.stderr;
      lines.push(`${filename}\t${name}`);
    }
    return ok(lines.length ? `${lines.join("\n")}\n` : "", warnings);
  }
  if (
    exportFormat === "mermaid" ||
    exportFormat === "d2" ||
    exportFormat === "code"
  ) {
    try {
      let text: string;
      let warnings = loaded.warnings;
      if (exportFormat === "code") {
        text = exportHandoff(
          editor,
          elementId as string,
          codeFormat as HandoffFormat,
        );
      } else {
        const kinds = availableMermaidKinds(loaded.document, page.id);
        if (
          exportFormat === "mermaid" &&
          mermaidKind !== undefined &&
          !kinds.includes(mermaidKind as MermaidDiagramKind)
        )
          return fail(
            `--mermaid-kind is not available on this page. Choose ${kinds.join(", ") || "a page containing ERD, UML or sequence elements"}.`,
          );
        if (exportFormat === "mermaid" && kinds.length === 0)
          return fail(`Page "${page.name}" has no Mermaid-compatible content.`);
        const report =
          exportFormat === "d2"
            ? exportD2(loaded.document, page.id)
            : exportMermaid(
                loaded.document,
                page.id,
                (mermaidKind ?? kinds[0]) as MermaidDiagramKind,
              );
        text = report.code;
        warnings += report.warnings
          .map((warning) => `warning: ${warning.message}\n`)
          .join("");
      }
      if (outputPath === undefined) return ok(text, warnings);
      const failure = writeOutput(io, outputPath, text);
      return failure
        ? fail(`${warnings}${failure}`)
        : ok("", `${warnings}Wrote ${outputPath}.\n`);
    } catch (error) {
      return fail(`Cannot export ${exportFormat}: ${describe(error)}`);
    }
  }
  const resolveAsset = (source: string): string => {
    const cached = editor.assets.resolve(source);
    if (cached) return cached;
    if (!isRasterAttachmentPath(source) || !io.readAttachment)
      throw new Error(`Missing attachment: ${source}`);
    const data = encodeRasterDataUrl(io.readAttachment(path, source));
    editor.assets.set(source, data);
    return data;
  };
  if (exportFormat === "prototype") {
    try {
      const html = exportPrototypeHtml(editor, {
        pageId: page.id,
        flow: parsed.options.get("--flow"),
        device: device as "none" | "frame",
        resolveAsset,
      });
      const failure = writeOutput(io, outputPath as string, html);
      return failure
        ? fail(failure)
        : ok("", `${loaded.warnings}Wrote ${outputPath}.\n`);
    } catch (error) {
      return fail(`Cannot export prototype: ${describe(error)}`);
    }
  }
  if (exportFormat === "html") {
    try {
      const bundle = exportHtmlBundle(
        editor,
        elementId ? [elementId] : undefined,
        resolveAsset,
      );
      if (!io.writeBytes)
        return fail("This environment cannot write binary files.");
      io.writeBytes(outputPath as string, encodeHtmlBundleZip(bundle));
      return ok(
        "",
        `Wrote ${outputPath} (${bundle.files.length} HTML/CSS and asset files).\n`,
      );
    } catch (error) {
      return fail(`Cannot export HTML: ${describe(error)}`);
    }
  }
  let svg: string | null;
  try {
    if (elementId !== undefined) {
      // A frame exports as its artboard; anything else as a one-element
      // selection. (A page export clipped to a viewport can make resvg panic.)
      const target = editor.store.get(elementId);
      if (target?.type === "frame")
        svg = editor.exportArtboardSvg(elementId, {
          background,
          resolveAsset,
          canvasMode: theme,
        });
      else {
        editor.selection.set([elementId]);
        svg = editor.exportSelectionSvg({
          padding,
          background,
          resolveAsset,
          canvasMode: theme,
        });
      }
      if (svg === null)
        return fail(`Element ${elementId} has nothing visible to export.`);
    } else
      svg = editor.exportPageSvg({
        padding,
        background,
        resolveAsset,
        prototypeView,
        canvasMode: theme,
        meshBounds: io.meshBounds?.bind(io),
      });
  } catch (error) {
    return fail(
      `Could not resolve export attachments: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (svg === null)
    return fail(`Page "${page.name}" has no visible content to export.`);

  let warnings =
    loaded.warnings +
    (elementId === undefined && TEXT_LAYOUT_LINT_PAGE_KINDS.includes(page.kind)
      ? (() => {
          const findings = lintTextLayoutPage(loaded.document, page.id);
          const lines = findings.map(
            (finding) =>
              `warning: ${finding.ruleId} ${finding.elementId}: ${finding.message}`,
          );
          const keys = findings.map(
            (finding) =>
              `${finding.ruleId}|${loaded.document.elements.find((element) => element.id === finding.elementId)?.type ?? ""}`,
          );
          const collapsed = collapseWarnings(lines, keys);
          return collapsed.length ? `${collapsed.join("\n")}\n` : "";
        })()
      : "");

  if (exportFormat === "svg") {
    if (outputPath === undefined) return ok(svg, warnings);
    const failure = writeOutput(io, outputPath, svg);
    if (failure) return fail(`${warnings}${failure}`);
    return ok("", `${warnings}Wrote ${outputPath}.\n`);
  }

  let bytes: Uint8Array;
  let pixels: { readonly width: number; readonly height: number };
  let scale = requestedScale;
  let note = "";
  try {
    const viewport = svgRasterDimensions(svg);
    if (scaleOption === undefined) {
      // Without an explicit --scale, step down until the image fits the limits.
      const fitting = [...RASTER_SCALES]
        .filter((value) => value <= requestedScale)
        .reverse()
        .find((value) => {
          try {
            rasterDimensions(viewport.width, viewport.height, value);
            return true;
          } catch {
            return false;
          }
        });
      if (fitting === undefined)
        throw new Error(
          "The drawing is too large to rasterize at the minimum scale of 0.1 (8192 pixels per side, 32 megapixels). Export one frame with --element, or use SVG.",
        );
      if (fitting !== requestedScale) {
        scale = fitting;
        note = `, scaled to ${fitting} to fit the pixel limit`;
      }
    }
    svg = snapSvgFrameToPixels(svg, scale);
    const coverage = io.fontCoverage?.(svg, parsed.options.get("--font-dir"));
    if (coverage?.missing.length) {
      const target =
        elementId === undefined ? undefined : editor.store.get(elementId);
      const { rows, unattributed } = attributeTargetGlyphs({
        document: loaded.document,
        page,
        target,
        editor,
        missing: new Set(coverage.missing),
      });
      for (const row of rows)
        warnings += `warning: glyph-missing ${row.elementId}: ${glyphMissingMessage(row.codePoints)}\n`;
      if (unattributed.length)
        warnings += `warning: glyph-missing page ${page.id}: ${glyphMissingMessage(unattributed)}\n`;
    }
    const snapped = svgRasterDimensions(svg);
    pixels = rasterDimensions(snapped.width, snapped.height, scale);
    const renderer = backend ?? (await import("./raster-backend.ts"));
    const png = await renderer.rasterize(
      svg,
      scale,
      parsed.options.get("--font-dir"),
      coverage?.needsFallback === true,
    );
    bytes =
      exportFormat === "png"
        ? png
        : renderer.pagesToPdf
          ? await renderer.pagesToPdf([
              {
                png,
                spec: {
                  width: snapped.width,
                  height: snapped.height,
                  layout: pdfLayout(snapped.width, snapped.height, {
                    pageSize,
                    orientation,
                    marginMm,
                  }),
                  textRuns: collectTextRuns(
                    editor.store,
                    editor.registry,
                    page.id,
                    (() => {
                      const values =
                        /^<svg\s[^>]*\bviewBox="([^"]+)"/
                          .exec(svg)?.[1]
                          ?.trim()
                          .split(/\s+/)
                          .map(Number) ?? [];
                      return {
                        x: values[0] ?? 0,
                        y: values[1] ?? 0,
                        width: snapped.width,
                        height: snapped.height,
                      };
                    })(),
                  ),
                },
              },
            ])
          : await renderer.pngToPdf(png, snapped.width, snapped.height, {
              pageSize,
              orientation,
              marginMm,
            });
  } catch (cause) {
    return fail(`${warnings}Cannot export: ${describe(cause)}`);
  }
  const target = outputPath as string;
  if (!io.writeBytes)
    return fail("This environment cannot write binary files.");
  try {
    io.writeBytes(target, bytes);
  } catch (cause) {
    return fail(`${warnings}Cannot write ${target}: ${describe(cause)}`);
  }
  const detail =
    exportFormat === "png"
      ? `${pixels.width}x${pixels.height} px${note}`
      : `${PDF_PAGE_SIZES[pageSize]} page${note}`;
  return ok(
    "",
    `${warnings}Wrote ${target} (page "${page.name}", ${detail}).\n`,
  );
}
