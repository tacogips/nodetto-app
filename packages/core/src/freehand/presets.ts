import type { BlendMode, FreehandBrush } from "@nodetto/ir";
import type { PressureRange } from "../pressure-stroke.ts";

export interface FreehandBrushPreset {
  readonly brush: FreehandBrush;
  readonly width: number;
  readonly opacity: number;
  readonly blendMode?: BlendMode;
  readonly smoothing: number;
  readonly streamline: number;
  readonly defaultColor?: string;
}
export interface FreehandCanvasTheme {
  readonly ink: string;
  readonly surface: string;
  readonly line: string;
  readonly muted: string;
}
export const FREEHAND_CANVAS_THEMES: Record<
  "light" | "dark",
  FreehandCanvasTheme
> = {
  light: {
    ink: "#1d2a2e",
    surface: "#fffdf8",
    line: "#d8d2c3",
    muted: "#596366",
  },
  dark: {
    ink: "#f8fafc",
    surface: "#1f2427",
    line: "#3a4245",
    muted: "#a3adb1",
  },
};
export const FREEHAND_BRUSH_PRESETS: Record<
  FreehandBrush,
  FreehandBrushPreset
> = {
  pen: { brush: "pen", width: 2, opacity: 1, smoothing: 0.4, streamline: 0.35 },
  marker: {
    brush: "marker",
    width: 6,
    opacity: 1,
    smoothing: 0.45,
    streamline: 0.4,
  },
  highlighter: {
    brush: "highlighter",
    width: 18,
    opacity: 0.38,
    smoothing: 0.5,
    streamline: 0.45,
    defaultColor: "#fde047",
  },
};
export const FREEHAND_SWATCHES: readonly {
  readonly label: string;
  readonly value: string | undefined;
}[] = [
  { label: "Theme ink", value: undefined },
  { label: "Slate", value: "#1d2a2e" },
  { label: "Red", value: "#dc2626" },
  { label: "Orange", value: "#ea580c" },
  { label: "Amber", value: "#fde047" },
  { label: "Green", value: "#16a34a" },
  { label: "Blue", value: "#2563eb" },
  { label: "Purple", value: "#9333ea" },
];
export function defaultOpacityOf(brush: FreehandBrush | undefined): number {
  return brush === "highlighter" ? 0.38 : 1;
}
export function pressureRangeForBrush(
  brush: FreehandBrush | undefined,
): PressureRange {
  return brush === "marker"
    ? { minFactor: 0.82, maxFactor: 1.18 }
    : { minFactor: 0.2, maxFactor: 1.8 };
}
export function effectiveInkRadius(
  brush: FreehandBrush | undefined,
  strokeWidth: number,
  pressure: number | undefined,
  hasPressure: boolean,
  dashed: boolean,
): number {
  if (brush === "highlighter" || !hasPressure || dashed) return strokeWidth / 2;
  const range = pressureRangeForBrush(brush);
  return (
    (strokeWidth *
      (range.minFactor +
        (range.maxFactor - range.minFactor) *
          Math.max(0, Math.min(1, pressure ?? 0.5)))) /
    2
  );
}
