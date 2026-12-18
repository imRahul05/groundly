'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  BLOCK,
  BLOCK_HEIGHT,
  FLOWS,
  NODES,
  NODE_ORDER,
  STORE_HEIGHT,
  UNIT,
  VIEW_HEIGHT,
  VIEW_WIDTH,
  allLegsPath,
  boxFaces,
  buildRoute,
  cubeFaces,
  flatTransform,
  floorGridPath,
  gridPoint,
  pointAlong,
  shadowPath,
  type FlowId,
  type NodeId,
  type Route,
} from './data-flow-geometry';
import { useReducedMotion } from './use-reduced-motion';
import s from './landing.module.css';

/** Scene units per second, and pauses in milliseconds. */
const SPEED = 230;
const HOLD_MS = 2100;
const END_HOLD_MS = 2600;

const ICONS: Partial<Record<NodeId, string>> = {
  auth: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4',
  ingest: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h6',
  retrieve: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3',
  answer: 'M12 3l1.8 4.7L18.5 9l-4.7 1.8L12 15.5l-1.8-4.7L5.5 9l4.7-1.3zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z',
};

const FLOW_IDS = Object.keys(FLOWS) as FlowId[];
const GRID_PATH = floorGridPath();
const LEGS_PATH = allLegsPath();
const CUBE = cubeFaces(28, 26);
/** Dots that trail behind the packet while it moves. */
const TRAIL_DOTS = [1, 2, 3, 4, 5];
const STORE_DISKS = [0, 1, 2, 3];
const TAG_GAP = 26;

interface Motion {
  distance: number;
  phase: 'hold' | 'move';
  holdMs: number;
  step: number;
}

const startMotion = (): Motion => ({ distance: 0, phase: 'hold', holdMs: HOLD_MS, step: 0 });

function Box({ cx, cy, z, w, d, h, className }: { cx: number; cy: number; z: number; w: number; d: number; h: number; className?: string }) {
  const faces = boxFaces(cx, cy, z, w, d, h);
  return (
    <g className={className}>
      <path className={s.faceLeft} d={faces.left} />
      <path className={s.faceRight} d={faces.right} />
      <path className={s.faceTop} d={faces.top} />
    </g>
  );
}

function NodeShape({ id, flow }: { id: NodeId; flow: FlowId }) {
  const cx = NODES[id].grid[0] * UNIT;
  const cy = NODES[id].grid[1] * UNIT;
  const [sx, sy] = gridPoint(NODES[id].grid);

  if (id === 'user') {
    return (
      <>
        <ellipse className={s.pad} cx={sx} cy={sy} rx={62} ry={36} />
        <path
          className={s.person}
          d={`M${sx - 24},${sy - 6} Q${sx - 24},${sy - 58} ${sx},${sy - 60} Q${sx + 24},${sy - 58} ${sx + 24},${sy - 6} Z`}
        />
        <circle className={s.person} cx={sx} cy={sy - 80} r={15} />
        <rect className={s.bubble} x={sx + 22} y={sy - 128} width={44} height={30} rx={9} />
        {flow === 'question' ? (
          <text className={s.bubbleMark} x={sx + 44} y={sy - 107}>
            ?
          </text>
        ) : (
          <path
            className={s.bubbleLines}
            d={`M${sx + 34},${sy - 120} h20 M${sx + 34},${sy - 113} h20 M${sx + 34},${sy - 106} h12`}
          />
        )}
      </>
    );
  }

  if (id === 'store') {
    const r = 58;
    const rx = r * 1.2247;
    const ry = r * 0.7071;
    return (
      <>
        <ellipse className={s.shadow} cx={sx + 14} cy={sy + 14} rx={78} ry={44} />
        {STORE_DISKS.map((i) => {
          const top = sy - 14 - i * 26;
          const bottom = top + 22;
          return (
            <g key={i}>
              <path
                className={s.cylinder}
                d={`M${sx - rx},${top} V${bottom} A${rx} ${ry} 0 0 0 ${sx + rx},${bottom} V${top}`}
              />
              <ellipse className={s.cylinderTop} cx={sx} cy={top} rx={rx} ry={ry} />
            </g>
          );
        })}
      </>
    );
  }

  const icon = ICONS[id];
  return (
    <>
      <path className={s.shadow} d={shadowPath(cx, cy, BLOCK, BLOCK)} />
      <Box cx={cx} cy={cy} z={0} w={BLOCK} d={BLOCK} h={BLOCK_HEIGHT} />
      {id === 'entry' &&
        [
          [-30, 30],
          [0, 0],
          [30, -30],
        ].map(([dx, dy]) => (
          <Box key={dx} className={s.mini} cx={cx + dx} cy={cy + dy} z={BLOCK_HEIGHT} w={26} d={26} h={22} />
        ))}
      {icon && (
        <g transform={flatTransform(cx, cy, BLOCK_HEIGHT, 3)}>
          <path className={s.icon} vectorEffect="non-scaling-stroke" d={icon} />
        </g>
      )}
    </>
  );
}

function NodeLabel({ id, active }: { id: NodeId; active: boolean }) {
  const [sx, sy] = gridPoint(NODES[id].grid);
  const top = id === 'user' ? sy + 64 : id === 'store' ? sy - 150 : sy - (BLOCK / 2 + BLOCK_HEIGHT + 30);
  return (
    <g className={active ? `${s.label} ${s.on}` : s.label}>
      <text className={s.labelTitle} x={sx} y={top}>
        {NODES[id].title}
      </text>
      {NODES[id].sub && (
        <text className={s.labelSub} x={sx} y={top + 19}>
          {NODES[id].sub}
        </text>
      )}
    </g>
  );
}

/**
 * Isometric scene of Groundly's layers with a packet that travels from the
 * visitor through each layer, lighting up the one it reaches.
 */
export function DataFlowScene() {
  const reducedMotion = useReducedMotion();
  const [flow, setFlow] = useState<FlowId>('question');
  const [step, setStep] = useState(0);
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(true);
  const route = useMemo(() => buildRoute(flow), [flow]);

  const rootRef = useRef<HTMLDivElement>(null);
  const packetRef = useRef<SVGGElement>(null);
  const trailRef = useRef<SVGPathElement>(null);
  const partsRef = useRef<PacketParts>({ lift: null, shadow: null, dots: null, tag: null, tagBox: null, tagText: null });
  const motionRef = useRef<Motion>(startMotion());

  const steps = FLOWS[flow].steps;
  const current = steps[step];
  const playing = !paused && !reducedMotion && visible;

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    placePacket(route, flow, motionRef.current, packetRef.current, trailRef.current, partsRef.current);
    if (!playing) return;

    let frame = 0;
    let last = 0;
    const tick = (now: number) => {
      const dt = last ? Math.min(64, now - last) : 16;
      last = now;
      const m = motionRef.current;
      const lastStep = route.stepAt.length - 1;
      if (m.phase === 'hold') {
        m.holdMs -= dt;
        if (m.holdMs <= 0) {
          if (m.step >= lastStep) {
            motionRef.current = startMotion();
            setStep(0);
          } else {
            m.phase = 'move';
          }
        }
      } else {
        m.distance += (SPEED * dt) / 1000;
        const target = route.stepAt[m.step + 1];
        if (m.distance >= target) {
          m.distance = target;
          m.step += 1;
          m.phase = 'hold';
          m.holdMs = m.step >= lastStep ? END_HOLD_MS : HOLD_MS;
          setStep(m.step);
        }
      }
      placePacket(route, flow, motionRef.current, packetRef.current, trailRef.current, partsRef.current);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, route, flow]);

  // Re-place the tag when its text changes, so it stays inside the picture.
  useEffect(() => {
    placePacket(route, flow, motionRef.current, packetRef.current, trailRef.current, partsRef.current);
  }, [route, flow, step]);

  function chooseFlow(next: FlowId) {
    motionRef.current = startMotion();
    setFlow(next);
    setStep(0);
  }

  function goToStep(index: number) {
    motionRef.current = { distance: route.stepAt[index], phase: 'hold', holdMs: HOLD_MS * 1.4, step: index };
    setStep(index);
    placePacket(route, flow, motionRef.current, packetRef.current, trailRef.current, partsRef.current);
  }

  const start = route.points[0];
  const color = FLOWS[flow].color;

  return (
    <div ref={rootRef} className={s.scene} style={{ '--flow': color } as CSSProperties}>
      <div className={s.sceneBar}>
        <div className={s.segmented} role="group" aria-label="Which journey to show">
          {FLOW_IDS.map((id) => (
            <button key={id} type="button" aria-pressed={flow === id} onClick={() => chooseFlow(id)}>
              <i style={{ background: FLOWS[id].color }} />
              {FLOWS[id].name}
            </button>
          ))}
        </div>
        {!reducedMotion && (
          <button type="button" className={s.play} aria-pressed={!paused} onClick={() => setPaused((p) => !p)}>
            {paused ? 'Play' : 'Pause'}
          </button>
        )}
      </div>

      <div className={s.stage}>
        <svg
          className={s.sceneSvg}
          viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
          role="img"
          aria-label="3D diagram of Groundly: you, entry points, sign-in and isolation, ingestion, hybrid retrieval, storage and the answer engine, with a cube showing your data moving between them"
        >
          <defs>
            <radialGradient id="groundly-packet-glow">
              <stop offset="0" style={{ stopColor: 'var(--flow)' }} stopOpacity={0.5} />
              <stop offset="1" style={{ stopColor: 'var(--flow)' }} stopOpacity={0} />
            </radialGradient>
          </defs>
          <path className={s.floor} d={GRID_PATH} />
          <path className={s.legs} d={LEGS_PATH} />
          <path className={s.routeBed} d={route.d} />
          <path className={s.route} d={route.d} />
          <path
            ref={trailRef}
            className={s.trail}
            d={route.d}
            style={{ strokeDasharray: `0 ${route.length + 20}` }}
          />
          {NODE_ORDER.map((id) => (
            <g key={id} className={current.node === id ? `${s.node} ${s.on}` : s.node}>
              <g className={s.lift}>
                <NodeShape id={id} flow={flow} />
              </g>
            </g>
          ))}
          <g ref={(el) => { partsRef.current.dots = el; }} className={s.trailDots}>
            {TRAIL_DOTS.map((i) => (
              <circle key={i} r={6 - i} cx={start[0]} cy={start[1]} style={{ opacity: 0.75 - i * 0.12, visibility: 'hidden' }} />
            ))}
          </g>
          <g ref={packetRef} className={s.packet} transform={`translate(${start[0]} ${start[1]})`}>
            <ellipse ref={(el) => { partsRef.current.shadow = el; }} className={s.packetShadow} cx={0} cy={4} rx={22} ry={11} />
            <g ref={(el) => { partsRef.current.lift = el; }}>
              <g className={s.packetBob}>
                <circle cy={-30} r={34} fill="url(#groundly-packet-glow)" />
                <g transform="translate(0 -14)">
                  <path className={s.cubeLeft} d={CUBE.left} />
                  <path className={s.cubeRight} d={CUBE.right} />
                  <path className={s.cubeTop} d={CUBE.top} />
                </g>
              </g>
            </g>
          </g>
          {NODE_ORDER.map((id) => (
            <NodeLabel key={id} id={id} active={current.node === id} />
          ))}
          <g ref={(el) => { partsRef.current.tag = el; }} className={s.tag} transform={`translate(${start[0]} ${start[1]})`}>
            <rect ref={(el) => { partsRef.current.tagBox = el; }} x={TAG_GAP} y={-66} width={tagWidth(current.carry)} height={30} rx={15} />
            <text ref={(el) => { partsRef.current.tagText = el; }} x={TAG_GAP + tagWidth(current.carry) / 2} y={-46}>
              {current.carry}
            </text>
          </g>
        </svg>

        <div className={s.caption}>
          <span>
            Step {step + 1} of {steps.length}
          </span>
          <b>{current.title}</b>
          <p>{current.detail}</p>
        </div>
      </div>

      <ol className={s.stepList}>
        {steps.map((item, index) => (
          <li key={`${flow}-${index}`}>
            <button
              type="button"
              aria-current={index === step ? 'step' : undefined}
              onClick={() => goToStep(index)}
            >
              <span>{index + 1}</span>
              {item.title}
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

interface PacketParts {
  lift: SVGGElement | null;
  shadow: SVGEllipseElement | null;
  dots: SVGGElement | null;
  tag: SVGGElement | null;
  tagBox: SVGRectElement | null;
  tagText: SVGTextElement | null;
}

function tagWidth(text: string) {
  return Math.max(110, text.length * 7.8 + 30);
}

function placePacket(
  route: Route,
  flow: FlowId,
  motion: Motion,
  packet: SVGGElement | null,
  trail: SVGPathElement | null,
  parts: PacketParts
) {
  if (!packet || !trail) return;
  const { distance } = motion;
  const [x, y] = pointAlong(route, distance);
  const steps = FLOWS[flow].steps;
  let nearest = Infinity;
  let nearNode: NodeId = steps[0].node;
  route.stepAt.forEach((at, i) => {
    const [nx, ny] = pointAlong(route, at);
    const d = Math.hypot(nx - x, ny - y);
    if (d < nearest) {
      nearest = d;
      nearNode = steps[i].node;
    }
  });
  // The cube climbs onto a block as it arrives, while its shadow stays on the floor.
  const top = nearNode === 'user' ? 0 : nearNode === 'store' ? STORE_HEIGHT : BLOCK_HEIGHT;
  const lift = top * Math.max(0, Math.min(1, 1 - (nearest - 18) / 52));
  packet.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
  parts.lift?.setAttribute('transform', `translate(0 ${(-lift).toFixed(1)})`);
  if (parts.shadow) parts.shadow.style.opacity = String(top ? 1 - lift / top : 1);
  trail.style.strokeDasharray = `${distance.toFixed(1)} ${(route.length + 20).toFixed(1)}`;

  if (parts.dots) {
    Array.from(parts.dots.children).forEach((dot, i) => {
      const [dx, dy] = pointAlong(route, Math.max(0, distance - (i + 1) * 16));
      dot.setAttribute('cx', dx.toFixed(1));
      dot.setAttribute('cy', dy.toFixed(1));
      (dot as SVGElement).style.visibility = motion.phase === 'move' ? 'visible' : 'hidden';
    });
  }

  if (parts.tag && parts.tagBox && parts.tagText) {
    const width = tagWidth(parts.tagText.textContent ?? '');
    // Flip the tag to the left of the cube near the right edge of the picture.
    const x0 = x + TAG_GAP + width > VIEW_WIDTH - 8 ? -TAG_GAP - width : TAG_GAP;
    parts.tag.setAttribute('transform', `translate(${x.toFixed(1)} ${(y - lift).toFixed(1)})`);
    parts.tagBox.setAttribute('x', x0.toFixed(1));
    parts.tagBox.setAttribute('width', width.toFixed(1));
    parts.tagText.setAttribute('x', (x0 + width / 2).toFixed(1));
  }
}
