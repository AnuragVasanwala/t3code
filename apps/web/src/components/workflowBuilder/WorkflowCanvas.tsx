import { useGT } from "gt-react";
import { MaximizeIcon, MinusIcon, PlusIcon } from "lucide-react";
import {
  useImperativeHandle,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
} from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { NodeTypeIcon } from "./builderNodeVisuals";
import {
  canConnect,
  GRID,
  hasPortRows,
  inputPortPosition,
  newId,
  NODE_HEADER,
  NODE_SUMMARY,
  NODE_WIDTH,
  nodeHeight,
  outputPortPosition,
  outputPorts,
  PORT_ROW,
  type BuilderGraph,
  type BuilderNode,
} from "./workflowGraph";

export interface CanvasHandle {
  /** Where a new box goes: the middle of what is on screen. */
  readonly center: () => { readonly x: number; readonly y: number };
  /** Pans just enough to show a box that is off screen. */
  readonly reveal: (node: {
    readonly x: number;
    readonly y: number;
    readonly height: number;
  }) => void;
}

export type CanvasSelection =
  | { readonly kind: "node"; readonly id: string }
  | { readonly kind: "edge"; readonly id: string }
  | null;

interface Viewport {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

type Drag =
  | {
      readonly kind: "pan";
      readonly startX: number;
      readonly startY: number;
      readonly from: Viewport;
    }
  | {
      readonly kind: "node";
      readonly id: string;
      readonly offsetX: number;
      readonly offsetY: number;
      moved: boolean;
    }
  | { readonly kind: "connect"; readonly from: string; readonly port: string };

const MIN_ZOOM = 0.3;
const MAX_ZOOM = 1.8;
const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
const snap = (value: number) => Math.round(value / GRID) * GRID;

function edgePath(from: { x: number; y: number }, to: { x: number; y: number }) {
  const bend = Math.max(48, Math.abs(to.x - from.x) / 2);
  return `M ${from.x} ${from.y} C ${from.x + bend} ${from.y}, ${to.x - bend} ${to.y}, ${to.x} ${to.y}`;
}

/** A view that shows every node, fitted into a `width` by `height` area. */
function fitViewport(graph: BuilderGraph, width: number, height: number): Viewport {
  if (graph.nodes.length === 0 || width === 0 || height === 0) return { x: 40, y: 40, zoom: 1 };
  const left = Math.min(...graph.nodes.map((node) => node.x));
  const top = Math.min(...graph.nodes.map((node) => node.y));
  const right = Math.max(...graph.nodes.map((node) => node.x + NODE_WIDTH));
  const bottom = Math.max(...graph.nodes.map((node) => node.y + nodeHeight(node)));
  const margin = 56;
  const zoom = clampZoom(
    Math.min(1, (width - margin * 2) / (right - left), (height - margin * 2) / (bottom - top)),
  );
  return {
    zoom,
    x: (width - (right - left) * zoom) / 2 - left * zoom,
    y: (height - (bottom - top) * zoom) / 2 - top * zoom,
  };
}

/** Below this, the text in a box is too small to read. */
const READABLE_ZOOM = 0.8;

/**
 * The view a workflow opens in: all of it when that keeps the boxes readable, otherwise its start
 * at a readable size, with the rest a scroll away. Fit to screen still shows everything.
 */
function openingViewport(graph: BuilderGraph, width: number, height: number): Viewport {
  const fitted = fitViewport(graph, width, height);
  if (fitted.zoom >= READABLE_ZOOM || graph.nodes.length === 0) return fitted;
  const left = Math.min(...graph.nodes.map((node) => node.x));
  const top = Math.min(...graph.nodes.map((node) => node.y));
  const bottom = Math.max(...graph.nodes.map((node) => node.y + nodeHeight(node)));
  const margin = 32;
  const tall = (bottom - top) * READABLE_ZOOM;
  return {
    zoom: READABLE_ZOOM,
    x: margin - left * READABLE_ZOOM,
    y: Math.max(margin, (height - tall) / 2) - top * READABLE_ZOOM,
  };
}

/**
 * The workflow as boxes and wires. Drag the background to pan, a box's header to move it, and from
 * a box's right-hand dot to another box to connect them. Scroll pans; pinch or Ctrl-scroll zooms.
 */
export function WorkflowCanvas(props: {
  readonly graph: BuilderGraph;
  readonly selection: CanvasSelection;
  readonly problemNodeIds: ReadonlySet<string>;
  readonly onChange: (graph: BuilderGraph) => void;
  readonly onSelect: (selection: CanvasSelection) => void;
  readonly onDelete: () => void;
  readonly renderSummary: (node: BuilderNode) => ReactNode;
  readonly renderBadge: (node: BuilderNode) => ReactNode;
  readonly portLabel: (node: BuilderNode, port: string, label: string | null) => string;
  readonly handleRef: Ref<CanvasHandle>;
}) {
  const gt = useGT();
  const container = useRef<HTMLDivElement | null>(null);
  const drag = useRef<Drag | null>(null);
  const [viewport, setViewport] = useState<Viewport | null>(null);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const [connecting, setConnecting] = useState<{ from: string; port: string } | null>(null);
  const { graph } = props;

  const view = viewport ?? { x: 40, y: 40, zoom: 1 };
  const toGraph = (clientX: number, clientY: number) => {
    const rect = container.current?.getBoundingClientRect();
    return {
      x: (clientX - (rect?.left ?? 0) - view.x) / view.zoom,
      y: (clientY - (rect?.top ?? 0) - view.y) / view.zoom,
    };
  };

  const attach = (element: HTMLDivElement | null) => {
    container.current = element;
    if (element === null) return;
    if (viewport === null) {
      setViewport(openingViewport(graph, element.clientWidth, element.clientHeight));
    }
    // A passive listener cannot stop the page from zooming on pinch, so this one is added by hand.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      setViewport((current) => {
        const at = current ?? { x: 40, y: 40, zoom: 1 };
        if (!event.ctrlKey && !event.metaKey) {
          return { ...at, x: at.x - event.deltaX, y: at.y - event.deltaY };
        }
        const zoom = clampZoom(at.zoom * Math.exp(-event.deltaY * 0.01));
        const px = event.clientX - rect.left;
        const py = event.clientY - rect.top;
        return {
          zoom,
          x: px - ((px - at.x) * zoom) / at.zoom,
          y: py - ((py - at.y) * zoom) / at.zoom,
        };
      });
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  };

  useImperativeHandle(props.handleRef, () => ({
    center: () => {
      const rect = container.current?.getBoundingClientRect();
      if (rect === undefined) return { x: 400, y: 160 };
      return toGraph(rect.left + rect.width / 2 - NODE_WIDTH / 2, rect.top + rect.height / 3);
    },
    reveal: (node) => {
      const element = container.current;
      if (element === null) return;
      setViewport((current) => {
        const shown = current ?? view;
        const margin = 32;
        const left = node.x * shown.zoom + shown.x;
        const top = node.y * shown.zoom + shown.y;
        const right = left + NODE_WIDTH * shown.zoom;
        const bottom = top + node.height * shown.zoom;
        const dx =
          right > element.clientWidth - margin
            ? element.clientWidth - margin - right
            : left < margin
              ? margin - left
              : 0;
        const dy =
          bottom > element.clientHeight - margin
            ? element.clientHeight - margin - bottom
            : top < margin
              ? margin - top
              : 0;
        return dx === 0 && dy === 0 ? current : { ...shown, x: shown.x + dx, y: shown.y + dy };
      });
    },
  }));

  const zoomBy = (factor: number) => {
    const element = container.current;
    if (element === null) return;
    const px = element.clientWidth / 2;
    const py = element.clientHeight / 2;
    setViewport((current) => {
      const at = current ?? view;
      const zoom = clampZoom(at.zoom * factor);
      return {
        zoom,
        x: px - ((px - at.x) * zoom) / at.zoom,
        y: py - ((py - at.y) * zoom) / at.zoom,
      };
    });
  };

  const fit = () => {
    const element = container.current;
    if (element !== null) {
      setViewport(fitViewport(graph, element.clientWidth, element.clientHeight));
    }
  };

  const capture = (event: ReactPointerEvent) => {
    container.current?.setPointerCapture(event.pointerId);
  };

  const startPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.target !== event.currentTarget) return;
    capture(event);
    drag.current = { kind: "pan", startX: event.clientX, startY: event.clientY, from: view };
    props.onSelect(null);
  };

  const startNodeDrag = (event: ReactPointerEvent, node: BuilderNode) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    capture(event);
    const at = toGraph(event.clientX, event.clientY);
    drag.current = {
      kind: "node",
      id: node.id,
      offsetX: at.x - node.x,
      offsetY: at.y - node.y,
      moved: false,
    };
    props.onSelect({ kind: "node", id: node.id });
  };

  const startConnect = (event: ReactPointerEvent, node: BuilderNode, port: string) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    capture(event);
    drag.current = { kind: "connect", from: node.id, port };
    setConnecting({ from: node.id, port });
    setPointer(toGraph(event.clientX, event.clientY));
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (current === null) return;
    if (current.kind === "pan") {
      setViewport({
        ...current.from,
        x: current.from.x + event.clientX - current.startX,
        y: current.from.y + event.clientY - current.startY,
      });
    } else if (current.kind === "node") {
      const at = toGraph(event.clientX, event.clientY);
      const x = snap(at.x - current.offsetX);
      const y = snap(at.y - current.offsetY);
      const node = graph.nodes.find((candidate) => candidate.id === current.id);
      if (node === undefined || (node.x === x && node.y === y)) return;
      current.moved = true;
      props.onChange({
        ...graph,
        nodes: graph.nodes.map((candidate) =>
          candidate.id === current.id ? { ...candidate, x, y } : candidate,
        ),
      });
    } else {
      setPointer(toGraph(event.clientX, event.clientY));
    }
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    drag.current = null;
    if (current?.kind === "connect") {
      setConnecting(null);
      setPointer(null);
      const hit = document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>("[data-builder-node]");
      const to = hit?.dataset.builderNode;
      if (to !== undefined && canConnect(graph, current.from, current.port, to)) {
        props.onChange({
          ...graph,
          edges: [
            ...graph.edges,
            { id: newId("edge"), from: current.from, port: current.port, to },
          ],
        });
      }
    }
  };

  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const draftFrom = connecting === null ? undefined : byId.get(connecting.from);

  return (
    <div
      ref={attach}
      role="application"
      aria-label={gt`Workflow canvas`}
      tabIndex={0}
      className="relative min-h-0 min-w-0 flex-1 touch-none overflow-hidden bg-muted/30 outline-none select-none"
      style={{
        backgroundImage: "radial-gradient(var(--border) 1px, transparent 1px)",
        backgroundSize: `${20 * view.zoom}px ${20 * view.zoom}px`,
        backgroundPosition: `${view.x}px ${view.y}px`,
      }}
      onPointerDown={startPan}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        drag.current = null;
        setConnecting(null);
      }}
      onKeyDown={(event) => {
        if (
          (event.key === "Delete" || event.key === "Backspace") &&
          props.selection !== null &&
          !(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)
        ) {
          event.preventDefault();
          props.onDelete();
        }
      }}
    >
      <div
        className="pointer-events-none absolute top-0 left-0"
        style={{
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
          transformOrigin: "0 0",
        }}
      >
        <svg
          className="pointer-events-none absolute top-0 left-0 overflow-visible"
          width={1}
          height={1}
        >
          {graph.edges.map((edge) => {
            const from = byId.get(edge.from);
            const to = byId.get(edge.to);
            if (from === undefined || to === undefined) return null;
            const selected = props.selection?.kind === "edge" && props.selection.id === edge.id;
            const path = edgePath(outputPortPosition(from, edge.port), inputPortPosition(to));
            const end = inputPortPosition(to);
            return (
              <g
                key={edge.id}
                className={cn(
                  selected
                    ? "text-primary"
                    : edge.port === "no"
                      ? "text-destructive-foreground/70"
                      : edge.port === "yes"
                        ? "text-success/80"
                        : "text-muted-foreground/70",
                )}
              >
                <path
                  d={path}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={14}
                  className="pointer-events-auto cursor-pointer"
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    props.onSelect({ kind: "edge", id: edge.id });
                    container.current?.focus();
                  }}
                />
                <path
                  d={path}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={selected ? 2.5 : 1.75}
                />
                <circle cx={end.x} cy={end.y} r={3.5} fill="currentColor" />
              </g>
            );
          })}
          {draftFrom !== undefined && connecting !== null && pointer !== null ? (
            <path
              d={edgePath(outputPortPosition(draftFrom, connecting.port), pointer)}
              fill="none"
              stroke="currentColor"
              strokeDasharray="6 4"
              strokeWidth={1.75}
              className="text-primary"
            />
          ) : null}
        </svg>
        {graph.nodes.map((node) => (
          <CanvasNode
            key={node.id}
            node={node}
            selected={props.selection?.kind === "node" && props.selection.id === node.id}
            problem={props.problemNodeIds.has(node.id)}
            target={
              connecting !== null && canConnect(graph, connecting.from, connecting.port, node.id)
            }
            summary={props.renderSummary(node)}
            badge={props.renderBadge(node)}
            portLabel={(port, label) => props.portLabel(node, port, label)}
            onHeaderPointerDown={(event) => startNodeDrag(event, node)}
            onPortPointerDown={(event, port) => startConnect(event, node, port)}
            onSelect={() => props.onSelect({ kind: "node", id: node.id })}
          />
        ))}
      </div>
      <div className="absolute bottom-3 left-3 flex items-center gap-1 rounded-lg border bg-background/95 p-1 shadow-xs">
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Zoom out`}
          onClick={() => zoomBy(0.8)}
        >
          <MinusIcon />
        </Button>
        <span className="w-10 text-center text-xs tabular-nums text-muted-foreground">
          {Math.round(view.zoom * 100)}%
        </span>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Zoom in`}
          onClick={() => zoomBy(1.25)}
        >
          <PlusIcon />
        </Button>
        <Button size="icon-xs" variant="ghost" aria-label={gt`Fit to screen`} onClick={fit}>
          <MaximizeIcon />
        </Button>
      </div>
    </div>
  );
}

function CanvasNode(props: {
  readonly node: BuilderNode;
  readonly selected: boolean;
  readonly problem: boolean;
  readonly target: boolean;
  readonly summary: ReactNode;
  readonly badge: ReactNode;
  readonly portLabel: (port: string, label: string | null) => string;
  readonly onHeaderPointerDown: (event: ReactPointerEvent) => void;
  readonly onPortPointerDown: (event: ReactPointerEvent, port: string) => void;
  readonly onSelect: () => void;
}) {
  const { node } = props;
  const ports = outputPorts(node);
  const rows = hasPortRows(node);
  return (
    <div
      data-builder-node={node.id}
      className={cn(
        "pointer-events-auto absolute rounded-xl border bg-card text-card-foreground shadow-sm",
        props.selected && "ring-2 ring-primary",
        props.problem && !props.selected && "border-destructive/70",
        props.target && "ring-2 ring-primary/50",
      )}
      style={{ left: node.x, top: node.y, width: NODE_WIDTH }}
      onPointerDown={(event) => {
        event.stopPropagation();
        props.onSelect();
      }}
    >
      <div
        className="flex cursor-grab items-center gap-2 border-b px-3 active:cursor-grabbing"
        style={{ height: NODE_HEADER }}
        onPointerDown={props.onHeaderPointerDown}
      >
        <NodeTypeIcon node={node} />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{node.label}</span>
        {props.badge}
      </div>
      <div
        className="overflow-hidden px-3 py-1.5 text-xs leading-snug text-muted-foreground"
        style={{ height: NODE_SUMMARY }}
      >
        {props.summary}
      </div>
      {rows ? (
        <div className="border-t py-1.25">
          {ports.map((port) => (
            <div
              key={port.id}
              className="flex items-center justify-end pe-4 text-xs text-foreground/80"
              style={{ height: PORT_ROW }}
            >
              <span className="truncate">{props.portLabel(port.id, port.label)}</span>
            </div>
          ))}
        </div>
      ) : null}
      {node.type === "trigger" ? null : (
        <span
          aria-hidden
          className="absolute -start-1.5 size-3 rounded-full border-2 border-muted-foreground/60 bg-background"
          style={{ top: NODE_HEADER / 2 - 6 }}
        />
      )}
      {ports.map((port) => {
        const position = outputPortPosition(node, port.id);
        return (
          <span
            key={port.id}
            role="button"
            tabIndex={-1}
            aria-label={props.portLabel(port.id, port.label)}
            className="absolute -end-1.5 size-3 cursor-crosshair rounded-full border-2 border-primary bg-background before:absolute before:-inset-2 before:rounded-full hover:scale-125 hover:bg-primary"
            style={{ top: position.y - node.y - 6 }}
            onPointerDown={(event) => props.onPortPointerDown(event, port.id)}
          />
        );
      })}
    </div>
  );
}
