/**
 * Geometry for the landing page's 3D data-flow scene: where each layer of
 * Groundly sits on an isometric floor, the routes between them, and the two
 * journeys (a question and an upload) that a packet travels along.
 */

export type NodeId =
  | 'user'
  | 'entry'
  | 'auth'
  | 'ingest'
  | 'retrieve'
  | 'store'
  | 'answer';

export type FlowId = 'question' | 'upload';

export interface SceneNode {
  /** Position on the floor grid. */
  grid: readonly [number, number];
  title: string;
  sub: string;
}

export interface FlowStep {
  node: NodeId;
  title: string;
  detail: string;
  /** What the data looks like as it leaves this step, shown on a tag beside it. */
  carry: string;
}

export interface Flow {
  name: string;
  /** A CSS colour, usually a custom property from the landing styles. */
  color: string;
  steps: readonly FlowStep[];
}

export type Point = readonly [number, number];

const COS = 0.866;
const SIN = 0.5;
/** Floor grid spacing, block size and block height, in scene units. */
export const UNIT = 190;
export const BLOCK = 124;
export const BLOCK_HEIGHT = 58;
/** Height of the top of the storage stack, where the packet lands. */
export const STORE_HEIGHT = 96;
const ORIGIN_X = 300;
const ORIGIN_Y = 62;
export const VIEW_WIDTH = 930;
export const VIEW_HEIGHT = 620;

export const NODES: Record<NodeId, SceneNode> = {
  user: { grid: [0, 1], title: 'You', sub: '' },
  entry: { grid: [1, 1], title: 'Entry points', sub: 'Web app · /v1 API · MCP' },
  auth: { grid: [2, 1], title: 'Sign-in & isolation', sub: 'Neon Auth or gly_ key · RLS' },
  ingest: { grid: [3, 0], title: 'Ingestion', sub: 'LlamaParse v2 · table-aware chunks' },
  retrieve: { grid: [3, 2], title: 'Hybrid retrieval', sub: 'pgvector + keywords · RRF' },
  store: { grid: [4, 1], title: 'Storage', sub: 'Postgres + private object storage' },
  answer: { grid: [2, 3], title: 'Answer engine', sub: 'LangGraph · cited and checked' },
};

/** Floor routes between nodes, as grid waypoints from centre to centre. */
const LEGS: Record<string, readonly Point[]> = {
  'user>entry': [[0, 1], [1, 1]],
  'entry>auth': [[1, 1], [2, 1]],
  'auth>ingest': [[2, 1], [2, 0], [3, 0]],
  'ingest>store': [[3, 0], [3, 1], [4, 1]],
  'auth>retrieve': [[2, 1], [2, 2], [3, 2]],
  'retrieve>store': [[3, 2], [3, 1], [4, 1]],
  'store>retrieve': [[4, 1], [3, 1], [3, 2]],
  'retrieve>answer': [[3, 2], [2, 2], [2, 3]],
  'answer>user': [[2, 3], [2, 2], [1, 2], [1, 1], [0, 1]],
};

export const FLOWS: Record<FlowId, Flow> = {
  question: {
    name: 'Ask a question',
    color: 'var(--accent)',
    steps: [
      { node: 'user', title: 'You ask a question', detail: 'From the web app, the /v1 API, or an assistant such as Claude connected over MCP.', carry: 'your question' },
      { node: 'entry', title: 'It comes in at one door', detail: 'All three entry points run the same answer engine, so you get the same citations and checks everywhere.', carry: 'question + who you are' },
      { node: 'auth', title: 'Access is checked', detail: 'A Google sign-in token or a gly_ access key is verified, then Postgres row-level security fences every query to your workspace.', carry: 'tenant: you · RLS on' },
      { node: 'retrieve', title: 'Two searches run together', detail: 'Meaning (pgvector HNSW) and exact words (tsvector) are searched side by side and merged with Reciprocal Rank Fusion.', carry: 'best passages, ranked' },
      { node: 'store', title: 'Only live versions are read', detail: 'Passages come only from the active version of each document you are allowed to see.', carry: 'live version only' },
      { node: 'retrieve', title: 'Weak evidence stops here', detail: 'If the best evidence is below the floor, Groundly says it is not in your documents and calls no model at all.', carry: 'evidence is strong enough' },
      { node: 'answer', title: 'The answer is written and checked', detail: 'LangGraph plans and fills gaps, your chosen model writes, then citations, claims and numbers are checked.', carry: 'draft with [1] [2]' },
      { node: 'user', title: 'It comes back with sources', detail: 'Streamed to you with [N] citations that open the exact page, version and passage.', carry: 'verified, cited answer' },
    ],
  },
  upload: {
    name: 'Upload a document',
    color: 'var(--upload)',
    steps: [
      { node: 'user', title: 'You drop a file', detail: 'PDF, Word, CSV, Markdown or text, up to 20 MB.', carry: 'Lease_v2.pdf' },
      { node: 'entry', title: 'It goes in through the web app', detail: 'Big files go straight to private object storage on a short-lived signed link.', carry: 'file on a signed link' },
      { node: 'auth', title: 'It is checked and fenced', detail: 'Your sign-in is verified, the file type is checked by its bytes, and every write runs inside your own security scope.', carry: 'tenant: you · type ok' },
      { node: 'ingest', title: 'It is parsed and indexed', detail: 'LlamaParse v2 reads it, or the built-in parsers do. Tables stay whole, and chunks get 1536-dimension embeddings.', carry: 'chunks + vectors' },
      { node: 'store', title: 'The new version goes live', detail: 'The new version is written next to the old one, then one transaction makes it active. Nothing answers from half a file.', carry: 'v2 active' },
    ],
  },
};

/** Scene coordinates (x, y on the floor, z up) to screen coordinates. */
export function project(x: number, y: number, z: number): Point {
  return [ORIGIN_X + (x - y) * COS, ORIGIN_Y + (x + y) * SIN - z];
}

export function gridPoint(grid: Point): Point {
  return project(grid[0] * UNIT, grid[1] * UNIT, 0);
}

const round = (n: number) => Math.round(n * 10) / 10;

export function pathThrough(points: readonly Point[]): string {
  return 'M' + points.map((p) => `${round(p[0])},${round(p[1])}`).join(' L');
}

export function closedPath(points: readonly Point[]): string {
  return pathThrough(points) + ' Z';
}

export interface BoxFaces {
  top: string;
  left: string;
  right: string;
}

/** The three visible faces of a box centred on (cx, cy) on the floor. */
export function boxFaces(cx: number, cy: number, z0: number, w: number, d: number, h: number): BoxFaces {
  const x0 = cx - w / 2;
  const y0 = cy - d / 2;
  const z1 = z0 + h;
  return {
    top: closedPath([project(x0, y0, z1), project(x0 + w, y0, z1), project(x0 + w, y0 + d, z1), project(x0, y0 + d, z1)]),
    left: closedPath([project(x0, y0 + d, z1), project(x0 + w, y0 + d, z1), project(x0 + w, y0 + d, z0), project(x0, y0 + d, z0)]),
    right: closedPath([project(x0 + w, y0, z1), project(x0 + w, y0 + d, z1), project(x0 + w, y0 + d, z0), project(x0 + w, y0, z0)]),
  };
}

/** A soft floor shadow, offset down and to the right of a block's footprint. */
export function shadowPath(cx: number, cy: number, w: number, d: number): string {
  const x0 = cx - w / 2 + 16;
  const y0 = cy - d / 2 + 16;
  return closedPath([project(x0, y0, 0), project(x0 + w, y0, 0), project(x0 + w, y0 + d, 0), project(x0, y0 + d, 0)]);
}

/** The faces of a small cube standing on the screen origin, for the moving packet. */
export function cubeFaces(w: number, h: number): BoxFaces {
  const q = (x: number, y: number, z: number): Point => [(x - y) * COS, (x + y) * SIN - z];
  const a = -w / 2;
  const b = w / 2;
  return {
    top: closedPath([q(a, a, h), q(b, a, h), q(b, b, h), q(a, b, h)]),
    left: closedPath([q(a, b, h), q(b, b, h), q(b, b, 0), q(a, b, 0)]),
    right: closedPath([q(b, a, h), q(b, b, h), q(b, b, 0), q(b, a, 0)]),
  };
}

/** SVG transform that lays a 24-unit icon flat on the face at height z. */
export function flatTransform(cx: number, cy: number, z: number, scale: number): string {
  const [ex, ey] = project(cx, cy, z);
  return `matrix(${COS} ${SIN} ${-COS} ${SIN} ${round(ex)} ${round(ey)}) scale(${scale}) translate(-12 -12)`;
}

/** Every leg once, for the faint network drawn under the active route. */
export function allLegsPath(): string {
  return Object.values(LEGS)
    .map((leg) => pathThrough(leg.map(gridPoint)))
    .join(' ');
}

export function floorGridPath(): string {
  const parts: string[] = [];
  for (let i = -1; i <= 5; i += 1) {
    parts.push(pathThrough([project(i * UNIT - UNIT / 2, -UNIT, 0), project(i * UNIT - UNIT / 2, 3.5 * UNIT, 0)]));
  }
  for (let j = -1; j <= 4; j += 1) {
    parts.push(pathThrough([project(-UNIT, j * UNIT - UNIT / 2, 0), project(4.5 * UNIT, j * UNIT - UNIT / 2, 0)]));
  }
  return parts.join(' ');
}

export interface Route {
  points: readonly Point[];
  /** Distance along the route at which each step's node is reached. */
  stepAt: readonly number[];
  length: number;
  d: string;
}

export function buildRoute(flow: FlowId): Route {
  const steps = FLOWS[flow].steps;
  const points: Point[] = [gridPoint(NODES[steps[0].node].grid)];
  const stepAt = [0];
  let length = 0;
  for (let i = 1; i < steps.length; i += 1) {
    const leg = LEGS[`${steps[i - 1].node}>${steps[i].node}`];
    if (!leg) {
      throw new Error(`No route from ${steps[i - 1].node} to ${steps[i].node}`);
    }
    for (const grid of leg.slice(1)) {
      const next = gridPoint(grid);
      const prev = points[points.length - 1];
      length += Math.hypot(next[0] - prev[0], next[1] - prev[1]);
      points.push(next);
    }
    stepAt.push(length);
  }
  return { points, stepAt, length, d: pathThrough(points) };
}

export function pointAlong(route: Route, distance: number): Point {
  let travelled = 0;
  for (let i = 1; i < route.points.length; i += 1) {
    const a = route.points[i - 1];
    const b = route.points[i];
    const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (travelled + seg >= distance) {
      const t = seg ? (distance - travelled) / seg : 0;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    travelled += seg;
  }
  return route.points[route.points.length - 1];
}

/** Nodes in painting order, back to front. */
export const NODE_ORDER = (Object.keys(NODES) as NodeId[]).sort(
  (a, b) => NODES[a].grid[0] + NODES[a].grid[1] - (NODES[b].grid[0] + NODES[b].grid[1])
);
