import type {
  BlendMode,
  Element,
  ElementId,
  FreehandBrush,
  FreehandPoint,
} from "@nodetto/ir";
import type { Command } from "./commands.ts";
import { Editor } from "./editor.ts";
import { appendSketchStroke } from "./freehand/actions.ts";
import { type EraserMode, planEraseSegment } from "./freehand/eraser.ts";
import { defaultOpacityOf } from "./freehand/presets.ts";
import { processFreehandInput } from "./freehand/smooth.ts";
import type { Vec } from "./geometry.ts";
import { newElementId } from "./ids.ts";
import { freehandGeometry } from "./shapes/freehand.ts";
import { sketchPageToLocal, sketchShapeUtil } from "./shapes/sketch.ts";

export interface FreehandGestureOptions {
  readonly brush: FreehandBrush;
  readonly color?: string;
  readonly width: number;
  readonly opacity: number;
  readonly blendMode?: BlendMode;
  readonly smoothing: number;
  readonly streamline: number;
  readonly targetSketchId?: ElementId;
}

/** An unfinished stroke never survives a document or camera change. */
export class FreehandGesture {
  private pointer: number | null = null;
  private points: FreehandPoint[] = [];
  private readonly unsubscribe: (() => void)[];

  constructor(
    private readonly editor: Editor,
    private readonly changed: (points: readonly FreehandPoint[]) => void,
    private readonly options?: () => FreehandGestureOptions,
  ) {
    this.unsubscribe = [
      editor.subscribe(() => this.cancel()),
      editor.camera.subscribe(() => this.cancel()),
    ];
  }

  get active(): boolean {
    return this.pointer !== null;
  }
  start(pointer: number, point: FreehandPoint): boolean {
    if (
      this.pointer !== null ||
      !this.editor.canCreateOn(this.editor.currentPageId, "draw.freehand")
    )
      return false;
    this.pointer = pointer;
    this.points = [point];
    this.changed(this.points.slice());
    return true;
  }
  move(pointer: number, point: FreehandPoint): void {
    if (pointer !== this.pointer || this.points.length >= 20000) return;
    this.points.push(point);
    this.changed(this.points.slice());
  }
  finish(pointer: number, point: FreehandPoint): void {
    if (pointer !== this.pointer) return;
    this.move(pointer, point);
    const options = this.options?.();
    const points = options
      ? processFreehandInput(this.points, {
          smoothing: options.smoothing,
          streamline: options.streamline,
          minDistance: 0,
        })
      : this.points;
    this.cancel();
    if (points.length < 2) return;
    if (options?.targetSketchId) {
      const target = this.editor.store.get(options.targetSketchId);
      const context = this.editor.createShapeContext();
      if (
        target &&
        target.type === "draw.sketch" &&
        target.page === this.editor.currentPageId &&
        !context.isLocked?.(target.id) &&
        !context.isHidden?.(target.id)
      ) {
        const box = sketchShapeUtil.getBounds(target, context);
        if (box) {
          const map = (p: Vec) => sketchPageToLocal(target, box, p);
          const result = appendSketchStroke(this.editor, target.id, {
            id: newElementId(),
            points: points.map((p) => ({
              ...p,
              ...map(p),
              ...(p.controlIn ? { controlIn: map(p.controlIn) } : {}),
              ...(p.controlOut ? { controlOut: map(p.controlOut) } : {}),
            })),
            brush: options.brush,
            width: options.width,
            smoothing: options.smoothing,
            streamline: options.streamline,
            ...(options.color === undefined ? {} : { color: options.color }),
            ...(options.opacity === defaultOpacityOf(options.brush)
              ? {}
              : { opacity: options.opacity }),
            ...(options.blendMode && options.blendMode !== "normal"
              ? { blendMode: options.blendMode }
              : {}),
          });
          if (result.ok) this.editor.selection.set([target.id]);
          return;
        }
      }
    }
    const draft = this.editor.buildElement("draw.freehand", {
      semantic: options
        ? {
            points,
            brush: options.brush,
            smoothing: options.smoothing,
            streamline: options.streamline,
          }
        : { points },
      ...(options
        ? {
            visual: {
              style: {
                ...(options.color === undefined
                  ? {}
                  : { stroke: options.color }),
                strokeWidth: options.width,
                ...(options.opacity === defaultOpacityOf(options.brush)
                  ? {}
                  : { opacity: options.opacity }),
                ...(options.blendMode && options.blendMode !== "normal"
                  ? { blendMode: options.blendMode }
                  : {}),
              },
            },
          }
        : {}),
    });
    const geometry = freehandGeometry(draft);
    if (!geometry) return;
    const element = { ...draft, visual: { ...draft.visual, ...geometry.box } };
    this.editor.apply([{ type: "createElement", element }]);
    this.editor.selection.set([element.id]);
  }
  cancel(pointer?: number): boolean {
    if (
      this.pointer === null ||
      (pointer !== undefined && pointer !== this.pointer)
    )
      return false;
    this.pointer = null;
    this.points = [];
    this.changed([]);
    return true;
  }
  dispose(): void {
    this.cancel();
    for (const unsubscribe of this.unsubscribe) unsubscribe();
  }
}

export interface FreehandEraserRejection {
  readonly reason: "capacity" | "has-references";
  readonly message?: string;
}
export interface FreehandEraserPreview {
  readonly cursor: Vec;
  readonly trail: readonly Vec[];
  readonly radius: number;
  readonly erasedCount: number;
  readonly stagedElements: ReadonlyMap<ElementId, Element | null>;
}
export interface FreehandEraserGestureOptions {
  readonly mode?: EraserMode;
  readonly radius?: number;
  readonly targetSketchId?: ElementId;
  readonly onRejection?: (rejection: FreehandEraserRejection) => void;
}
export class FreehandEraserGesture {
  private pointer: number | null = null;
  private stage: Editor | null = null;
  private commands: Command[] = [];
  private stagedElements = new Map<ElementId, Element | null>();
  private trail: Vec[] = [];
  private erasedCount = 0;
  private settings: FreehandEraserGestureOptions = {};
  private readonly unsubscribe: (() => void)[];
  constructor(
    private readonly editor: Editor,
    private readonly changed: (preview: FreehandEraserPreview | null) => void,
    private readonly options?: () => FreehandEraserGestureOptions,
  ) {
    this.unsubscribe = [
      editor.subscribe(() => this.cancel()),
      editor.camera.subscribe(() => this.cancel()),
    ];
  }
  get active(): boolean {
    return this.pointer !== null;
  }
  start(pointer: number, point: Vec): boolean {
    if (
      this.active ||
      this.editor.readOnly ||
      this.editor.store.getPage(this.editor.currentPageId)?.kind === "cad3d"
    )
      return false;
    const settings = this.options?.() ?? {};
    if (settings.targetSketchId) {
      const target = this.editor.store.get(settings.targetSketchId);
      const context = this.editor.createShapeContext();
      if (
        !target ||
        target.type !== "draw.sketch" ||
        target.page !== this.editor.currentPageId ||
        context.isLocked?.(target.id) ||
        context.isHidden?.(target.id)
      )
        return false;
    }
    this.settings = settings;
    this.stage = new Editor({
      document: this.editor.getSnapshot(),
      registry: this.editor.registry,
    });
    this.stage.setCurrentPage(this.editor.currentPageId);
    this.pointer = pointer;
    this.trail = [point];
    this.emit(point);
    return true;
  }
  private emit(point: Vec): void {
    this.changed({
      cursor: point,
      trail: this.trail.slice(),
      radius: this.settings.radius ?? 10,
      erasedCount: this.erasedCount,
      stagedElements: new Map(this.stagedElements),
    });
  }
  private segment(point: Vec): void {
    const stage = this.stage;
    const from = this.trail.at(-1);
    if (!stage || !from) return;
    const plan = planEraseSegment(
      stage,
      { from, to: point, radius: this.settings.radius ?? 10 },
      {
        mode: this.settings.mode,
        targetSketchId: this.settings.targetSketchId,
      },
    );
    if (plan.rejected)
      this.settings.onRejection?.({
        reason: plan.rejected,
        message: plan.message,
      });
    if (plan.commands.length) {
      stage.apply(plan.commands);
      this.commands.push(...plan.commands);
      for (const command of plan.commands) {
        const ids =
          command.type === "createElement"
            ? [command.element.id]
            : command.type === "deleteElements"
              ? command.ids
              : "id" in command
                ? [command.id]
                : [];
        for (const id of ids)
          this.stagedElements.set(id, stage.store.get(id) ?? null);
      }
      this.erasedCount += plan.erasedCount;
    }
    this.trail.push(point);
    this.emit(point);
  }
  move(pointer: number, point: Vec): void {
    if (pointer === this.pointer) this.segment(point);
  }
  finish(pointer: number, point: Vec): void {
    if (pointer !== this.pointer || !this.active) return;
    this.segment(point);
    const commands = this.commands;
    this.cancel();
    if (commands.length) this.editor.apply(commands);
  }
  cancel(pointer?: number): boolean {
    if (!this.active || (pointer !== undefined && pointer !== this.pointer))
      return false;
    this.pointer = null;
    this.stage = null;
    this.commands = [];
    this.stagedElements = new Map();
    this.trail = [];
    this.erasedCount = 0;
    this.changed(null);
    return true;
  }
  dispose(): void {
    this.cancel();
    for (const unsubscribe of this.unsubscribe) unsubscribe();
  }
}
