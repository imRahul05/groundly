import type { CSSProperties } from 'react';
import s from './landing.module.css';

const ink = s.ink;
const inkPaper = `${s.ink} ${s.paper}`;
const inkThin = `${s.ink} ${s.thin}`;
const inkPaperThin = `${s.ink} ${s.paper} ${s.thin}`;
const mono = (weight: number, size: number): CSSProperties => ({ font: `${weight} ${size}px var(--mono)` });

/** Hero landscape: stacks of documents, a magnifier and a citation balloon. */
export function HeroDrawing() {
  return (
    <svg
      className={s.drawing}
      viewBox="0 0 1440 470"
      role="img"
      aria-label="Ink drawing of a landscape made of stacked documents, with a green citation balloon marked [1] floating above a winding path"
    >
      <defs>
        <linearGradient id="groundly-hero-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--paper)' }} />
          <stop offset="1" style={{ stopColor: 'var(--mint)' }} />
        </linearGradient>
      </defs>
      <rect x="0" y="230" width="1440" height="110" fill="url(#groundly-hero-sky)" />
      <path className={inkPaper} d="M250 170c-6-30 30-48 52-30 10-30 58-32 72 0 26-12 50 8 44 30z" />
      <path className={inkPaper} d="M980 120c-4-24 24-40 44-26 12-30 64-30 76 2 30-10 52 10 46 30z" />
      <path className={inkPaperThin} d="M1180 220c-2-16 16-26 30-18 8-18 40-18 48 2 18-6 32 6 28 20z" />
      <path
        className={inkThin}
        opacity={0.55}
        d="M0 300c120-26 220-40 330-22s180 22 290 4 230-30 360-10 260 26 460 4"
      />
      <path
        className={inkPaper}
        d="M0 340c140-30 260-36 400-16s220 30 330 18 200-28 330-22 220 24 380 6v164H0z"
      />
      <path
        d="M720 470c-40-40 90-62 40-96s-120-32-60-58 80-20 40-36"
        fill="none"
        stroke="var(--accent-fill)"
        strokeWidth={3}
        strokeDasharray="2 10"
        strokeLinecap="round"
      />
      <g>
        <path className={inkPaper} d="M70 470l40-150 210 30-28 120z" />
        <path className={inkPaper} d="M92 440l46-150 206 34-36 116z" />
        <path className={inkPaper} d="M120 405l52-150 200 40-44 110z" />
        <path className={inkThin} d="M170 285l150 30M164 305l120 24M158 325l140 28M150 345l100 20M144 365l136 27" />
        <rect
          x="196"
          y="318"
          width="70"
          height="12"
          transform="rotate(11 196 318)"
          fill="var(--accent-fill)"
          opacity={0.35}
        />
      </g>
      <g>
        <path className={inkPaper} d="M1080 470l30-130 230 -20 40 150z" />
        <path className={inkPaper} d="M1100 430l26-128 222-26 34 140z" />
        <path className={inkThin} d="M1140 322l180-20M1144 342l150-17M1148 362l170-19M1152 382l120-13" />
        <circle className={inkPaper} cx="1300" cy="300" r="46" />
        <circle className={inkThin} cx="1300" cy="300" r="36" />
        <path className={ink} d="M1334 334l46 46" strokeWidth={7} />
        <path className={inkThin} d="M1282 292h36M1280 306h28" />
      </g>
      <path className={inkPaperThin} d="M440 395l20-60 120 10-14 58z" />
      <path className={inkThin} d="M470 352l80 7M466 366l70 6M462 380l80 7" />
      <path className={inkPaperThin} d="M880 400l14-56 110-4 6 58z" />
      <path className={inkThin} d="M904 360l78-3M902 374l64-2M900 388l80-3" />
      <g>
        <path
          className={s.fillAccent}
          stroke="var(--ink)"
          strokeWidth={2}
          d="M720 60c-62 0-96 46-96 96 0 50 50 92 80 118h32c30-26 80-68 80-118 0-50-34-96-96-96z"
        />
        <path
          d="M720 60c-26 20-34 60-28 104s14 80 12 110M720 60c26 20 34 60 28 104s-14 80-12 110"
          fill="none"
          stroke="var(--ink)"
          strokeWidth={1.4}
          opacity={0.55}
        />
        <text x="720" y="160" textAnchor="middle" fill="#fff" style={mono(800, 40)}>
          [1]
        </text>
        <path className={inkThin} d="M706 274l-6 34M736 274l6 34" />
        <path className={inkPaper} d="M694 306h54l-6 32h-42z" />
        <text x="721" y="327" textAnchor="middle" fill="var(--ink)" style={mono(600, 12)}>
          p.14
        </text>
      </g>
      <path className={inkThin} d="M520 140q8-8 16 0q8-8 16 0M560 118q6-6 12 0q6-6 12 0M880 220q6-6 12 0q6-6 12 0" />
    </svg>
  );
}

/** Small closing landscape under the last call to action. */
export function EndDrawing() {
  return (
    <svg className={s.drawing} viewBox="0 0 1440 160" aria-hidden="true">
      <path
        className={inkPaper}
        d="M0 120c140-30 260-36 400-16s220 30 330 18 200-28 330-22 220 24 380 6v54H0z"
      />
      <path className={inkPaperThin} d="M160 150l20-70 140 16-16 54z" />
      <path className={inkPaperThin} d="M1140 150l14-62 140-6 10 68z" />
      <path
        className={s.fillAccent}
        stroke="var(--ink)"
        strokeWidth={2}
        d="M720 40c-22 0-34 16-34 34s18 32 28 40h12c10-8 28-22 28-40s-12-34-34-34z"
      />
    </svg>
  );
}

function Ground({ ry = 16, cy = 228 }: { ry?: number; cy?: number }) {
  return <ellipse className={s.fillMint} cx="200" cy={cy} rx="150" ry={ry} />;
}

/** One drawing for each stop on the path from file to answer. */
export const PATH_ART = {
  upload: (
    <svg viewBox="0 0 400 260" aria-hidden="true">
      <Ground cy={225} ry={18} />
      <path className={inkPaper} d="M130 220V60h100l40 40v120z" />
      <path className={ink} d="M230 60v40h40" />
      <path className={ink} d="M160 130h80M160 150h80M160 170h50" />
      <rect className={s.fillMint} x="158" y="186" width="84" height="22" rx="3" stroke="var(--ink)" strokeWidth={1.5} />
      <path className={ink} d="M300 170V90M280 110l20-20 20 20" stroke="var(--accent-fill)" strokeWidth={3} />
    </svg>
  ),
  versions: (
    <svg viewBox="0 0 400 260" aria-hidden="true">
      <Ground />
      <rect className={inkPaper} x="90" y="70" width="110" height="140" rx="6" />
      <rect className={inkPaper} x="200" y="50" width="110" height="160" rx="6" />
      <path className={ink} d="M110 100h70M110 120h60M220 80h70M220 100h60M220 120h70" />
      <text x="145" y="190" textAnchor="middle" fill="var(--muted)" style={mono(700, 22)}>
        v1
      </text>
      <text x="255" y="190" textAnchor="middle" fill="var(--accent)" style={mono(700, 22)}>
        v2
      </text>
      <path className={ink} d="M190 30q20-16 40 0" stroke="var(--accent-fill)" />
      <path className={ink} d="M226 22l6 8-10 2" stroke="var(--accent-fill)" />
    </svg>
  ),
  ask: (
    <svg viewBox="0 0 400 260" aria-hidden="true">
      <Ground />
      <path
        className={inkPaper}
        d="M80 60h240a16 16 0 0 1 16 16v80a16 16 0 0 1-16 16H170l-40 34v-34H80a16 16 0 0 1-16-16V76a16 16 0 0 1 16-16z"
      />
      <path className={ink} d="M96 96h200M96 120h150M96 144h170" />
      <circle className={s.fillAccent} cx="312" cy="196" r="20" stroke="var(--ink)" strokeWidth={2} />
      <path d="M304 196l6 6 10-12" fill="none" stroke="#fff" strokeWidth={2.5} strokeLinecap="round" />
    </svg>
  ),
  cite: (
    <svg viewBox="0 0 400 260" aria-hidden="true">
      <Ground />
      <path className={inkPaper} d="M120 210V40h160v170z" />
      <path className={ink} d="M140 70h120M140 90h100M140 150h110M140 170h90" />
      <rect x="134" y="106" width="132" height="30" fill="var(--accent-fill)" opacity={0.28} />
      <path className={ink} d="M140 122h120" />
      <path className={ink} d="M300 120l-30 0" stroke="var(--accent-fill)" strokeWidth={2.5} />
      <rect className={s.fillAccent} x="300" y="106" width="52" height="30" rx="8" stroke="var(--ink)" strokeWidth={2} />
      <text x="326" y="127" textAnchor="middle" fill="#fff" style={mono(700, 15)}>
        [1]
      </text>
    </svg>
  ),
  check: (
    <svg viewBox="0 0 400 260" aria-hidden="true">
      <Ground />
      <circle className={inkPaper} cx="200" cy="125" r="80" />
      <circle className={ink} cx="200" cy="125" r="64" strokeDasharray="4 6" />
      <path
        d="M168 126l22 22 44-48"
        fill="none"
        stroke="var(--accent-fill)"
        strokeWidth={8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <text x="200" y="232" textAnchor="middle" fill="var(--ink)" style={mono(600, 14)}>
        verified · partial · ungrounded
      </text>
    </svg>
  ),
} as const;
