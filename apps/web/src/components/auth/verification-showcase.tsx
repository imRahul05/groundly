'use client';

import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  FileText,
  GitBranch,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';

interface PreviewRow {
  col1: string;
  col2: string;
  col3: string;
  isHighlighted?: boolean;
}

interface PreviewScenario {
  id: string;
  label: string;
  filename: string;
  version: string;
  page: string;
  section: string;
  query: string;
  answer: string;
  citationTag: string;
  confidence: string;
  rows: readonly PreviewRow[];
}

const SCENARIOS: readonly PreviewScenario[] = [
  {
    id: 'sla',
    label: 'Table RAG',
    filename: 'Enterprise_MSA_v2.pdf',
    version: 'v2 active',
    page: 'p. 14',
    section: '§ 6.2 Service Credits',
    query: 'What service credit applies if uptime drops to 99.4%?',
    answer:
      'Monthly uptime between 99.0% and 99.9% entitles the customer to a 10% service credit, capped at 30% per billing cycle.',
    citationTag: '[1] Enterprise_MSA_v2 · p.14',
    confidence: 'Verified · 99.2% match',
    rows: [
      { col1: '≥ 99.95%', col2: '0%', col3: 'Standard' },
      {
        col1: '99.0% – 99.9%',
        col2: '10% credit',
        col3: '30% cap',
        isHighlighted: true,
      },
      { col1: '< 99.0%', col2: '25% credit', col3: '30% cap' },
    ],
  },
  {
    id: 'versioning',
    label: 'Atomic v2',
    filename: 'Security_Policy_v2.pdf',
    version: 'v2 active',
    page: 'p. 7',
    section: '§ 3.1 Retention Window',
    query: 'How long are deleted workspace embeddings retained?',
    answer:
      'Under v2, hard-deleted documents purge vectors, chunks, and object storage blobs immediately with zero soft-delete retention.',
    citationTag: '[1] Security_Policy_v2 · p.7',
    confidence: 'v1 superseded · RLS locked',
    rows: [
      { col1: 'Chunks & Vectors', col2: '0 days', col3: 'Hard delete', isHighlighted: true },
      { col1: 'Raw Storage Blob', col2: '0 days', col3: 'S3 purged' },
      { col1: 'Prior Version v1', col2: 'Inactive', col3: 'Never cited' },
    ],
  },
  {
    id: 'abstention',
    label: 'Abstention',
    filename: 'Q4_Audit_Pack.pdf',
    version: 'v1 active',
    page: '0 matches',
    section: 'Grounding Gate',
    query: 'What is the projected 2028 Series C valuation?',
    answer:
      'Abstained — none of your active documents contain a 2028 valuation forecast. 0 generation tokens spent.',
    citationTag: 'Abstention Gate · 0 tokens',
    confidence: 'Protected against hallucination',
    rows: [
      { col1: 'pgvector cosine', col2: '0.21', col3: 'Below 0.45' },
      { col1: 'Lexical RRF', col2: '0 hits', col3: 'No match' },
      { col1: 'Gate Decision', col2: 'Abstain', col3: 'Safe reply', isHighlighted: true },
    ],
  },
] as const;

export function VerificationShowcase() {
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % SCENARIOS.length);
    }, 5200);
    return () => window.clearInterval(timer);
  }, []);

  const scenario = SCENARIOS[activeIndex] ?? SCENARIOS[0]!;

  return (
    <div className="relative mx-auto w-full max-w-[460px] space-y-3">
      {/* Mode Switcher Pills */}
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-0.5 rounded-full border border-white/10 bg-white/[0.04] p-1">
          {SCENARIOS.map((item, idx) => {
            const isActive = idx === activeIndex;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveIndex(idx)}
                className={`whitespace-nowrap rounded-full px-2 py-1 text-[10px] tracking-tight transition-colors sm:px-2.5 ${
                  isActive
                    ? 'bg-white text-zinc-950 font-semibold'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[10px] text-emerald-400">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
          </span>
          <span className="hidden sm:inline">LIVE TRACE</span>
          <span className="sm:hidden">LIVE</span>
        </span>
      </div>

      {/* Document Extraction Card with Subtle Scan Sweep */}
      <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/90 p-4 shadow-2xl backdrop-blur-md">
        <div
          aria-hidden="true"
          className="animate-verilens-scan pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-transparent via-emerald-400/10 to-transparent"
        />

        <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.06]">
              <FileText className="h-3.5 w-3.5 text-zinc-200" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-zinc-100">
                {scenario.filename}
              </p>
              <p className="truncate text-[10px] text-zinc-400">
                {scenario.section} · {scenario.page}
              </p>
            </div>
          </div>

          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-300">
            <GitBranch className="h-2.5 w-2.5" />
            {scenario.version}
          </span>
        </div>

        {/* Structured Table Excerpt */}
        <div key={scenario.id} className="animate-verilens-fade mt-3 space-y-1.5">
          {scenario.rows.map((row) => (
            <div
              key={row.col1}
              className={`grid grid-cols-3 items-center gap-2 rounded-lg px-2.5 py-2 text-[11px] transition-colors ${
                row.isHighlighted
                  ? 'border border-emerald-400/35 bg-emerald-400/10 text-zinc-100'
                  : 'border border-white/[0.05] bg-white/[0.02] text-zinc-400'
              }`}
            >
              <span className="truncate font-medium">{row.col1}</span>
              <span className="truncate text-center">{row.col2}</span>
              <span className="truncate text-right text-[10px] opacity-85">
                {row.col3}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Grounded Answer Card */}
      <div
        key={`${scenario.id}-answer`}
        className="animate-verilens-fade rounded-2xl border border-white/10 bg-zinc-900/75 p-4 backdrop-blur-md space-y-3"
      >
        <div className="flex items-start gap-2 text-[11px] text-zinc-400">
          <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-300" />
          <p className="leading-relaxed text-zinc-200">{scenario.query}</p>
        </div>

        <p className="border-l-2 border-emerald-400/60 pl-3 text-[11px] leading-relaxed text-zinc-300">
          {scenario.answer}
        </p>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.05] px-2 py-0.5 text-[10px] text-zinc-200">
            {scenario.citationTag}
          </span>
          <span className="inline-flex items-center gap-1 text-[10px] text-emerald-400">
            {scenario.id === 'abstention' ? (
              <ShieldCheck className="h-3 w-3" />
            ) : (
              <CheckCircle2 className="h-3 w-3" />
            )}
            {scenario.confidence}
          </span>
        </div>
      </div>
    </div>
  );
}
