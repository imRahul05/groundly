import { describe, expect, it } from 'vitest';
import { CHUNK_TYPES, CONFIDENCE_LEVELS, LLM_PROVIDERS } from '@groundly/shared';
import {
  addReservedPassages,
  evaluateAbstention,
  evaluateMultiSearchGate,
  extendLimitsForExtraSearches,
  findMainVersionIds,
  capMainSelection,
  chooseSectionGroups,
  chooseTableGroups,
  findProtectedChunkIds,
  mergeCandidates,
  sectionParentPath,
  selectReservedPassages,
  type HybridCandidate,
  type SectionGroup,
  type TableGroup,
} from '../services/rag.js';

const provider = LLM_PROVIDERS.GOOGLE;

function make(id: string, overrides: Partial<HybridCandidate> = {}): HybridCandidate {
  return {
    chunkId: id,
    documentId: 'doc-1',
    documentTitle: 'Policy',
    versionNumber: 1,
    pageNumber: 1,
    sectionPath: 'Terms',
    chunkType: CHUNK_TYPES.TEXT,
    content: `Unique passage text for ${id}.`,
    tokenCount: 100,
    semanticScore: 0.7,
    lexicalScore: 0,
    rrfScore: 0.03,
    ...overrides,
  };
}

const weak = (id: string) =>
  make(id, { semanticScore: 0.3, lexicalScore: 0.01, rrfScore: 0.01 });

describe('mergeCandidates', () => {
  it('lists a passage once and keeps the best score of each kind', () => {
    const merged = mergeCandidates([
      [make('a', { semanticScore: 0.6, lexicalScore: 0.2 })],
      [make('a', { semanticScore: 0.8, lexicalScore: 0.1 }), make('b')],
    ]);
    expect(merged.map((c) => c.chunkId)).toEqual(['a', 'b']);
    expect(merged[0]?.semanticScore).toBe(0.8);
    expect(merged[0]?.lexicalScore).toBe(0.2);
  });
});

describe('selectReservedPassages', () => {
  it('reserves nothing without extra searches', () => {
    expect(selectReservedPassages([], [make('a')], provider)).toEqual([]);
  });

  it('reserves the best two passages of each extra search', () => {
    const strong = [1, 2, 3].map((n) => make(`s${n}`, { rrfScore: 0.05 - n / 1000 }));
    const other = [make('w1', { rrfScore: 0.02 }), make('w2', { rrfScore: 0.01 })];
    const reserved = selectReservedPassages([strong, other], [], provider);
    expect(reserved.map((c) => c.chunkId)).toEqual(['s1', 'w1', 's2', 'w2']);
  });

  it('skips passages already selected, taking the next best within the top 5', () => {
    const result = [1, 2, 3, 4, 5, 6].map((n) =>
      make(`r${n}`, { rrfScore: 0.06 - n / 1000 })
    );
    const reserved = selectReservedPassages([result], result.slice(0, 3), provider);
    expect(reserved.map((c) => c.chunkId)).toEqual(['r4', 'r5']);
    expect(
      selectReservedPassages([result], result.slice(0, 5), provider)
    ).toEqual([]);
  });

  it('does not reserve the same passage or text for two searches', () => {
    const a = [make('x'), make('y', { rrfScore: 0.02 })];
    const b = [make('x'), make('y', { rrfScore: 0.02 }), make('z', { rrfScore: 0.01 })];
    const reserved = selectReservedPassages([a, b], [], provider);
    expect(reserved.map((c) => c.chunkId)).toEqual(['x', 'z', 'y']);
  });

  it('reserves nothing from a search below both floors', () => {
    expect(selectReservedPassages([[weak('a'), weak('b')]], [], provider)).toEqual([]);
  });

  it('accepts a lexical-only hit', () => {
    const hit = make('lex', { semanticScore: 0.2, lexicalScore: 0.05 });
    expect(selectReservedPassages([[hit]], [], provider)).toEqual([hit]);
  });
});

describe('extendLimitsForExtraSearches', () => {
  it('is unchanged without extra searches', () => {
    expect(extendLimitsForExtraSearches(8, 6000, 0)).toEqual({
      maxChunks: 8,
      maxTokens: 6000,
    });
  });

  it('grows by 2 passages and 600 tokens per search, within the caps', () => {
    expect(extendLimitsForExtraSearches(8, 6000, 2)).toEqual({
      maxChunks: 12,
      maxTokens: 7200,
    });
    expect(extendLimitsForExtraSearches(12, 7500, 4)).toEqual({
      maxChunks: 16,
      maxTokens: 8000,
    });
  });
});

describe('addReservedPassages', () => {
  const limits = { maxChunks: 16, maxTokens: 8000 };

  it('returns the selection untouched when nothing is reserved', () => {
    const selected = [make('a'), make('b')];
    expect(addReservedPassages(selected, [], limits)).toEqual({
      selected,
      totalTokens: 200,
    });
  });

  it('appends reserved passages and keeps the whole normal selection', () => {
    const selected = [make('a'), make('b')];
    const out = addReservedPassages(selected, [make('r1')], limits);
    expect(out.selected.map((c) => c.chunkId)).toEqual(['a', 'b', 'r1']);
    expect(out.totalTokens).toBe(300);
  });

  it('drops unreserved passages from the tail first when the limit is hit', () => {
    const selected = ['a', 'b', 'c', 'd'].map((id) => make(id));
    const out = addReservedPassages(selected, [make('r1'), make('r2')], {
      maxChunks: 4,
      maxTokens: 8000,
    });
    expect(out.selected.map((c) => c.chunkId)).toEqual(['a', 'b', 'r1', 'r2']);
  });

  it('applies the same rule to the token limit', () => {
    const selected = ['a', 'b', 'c'].map((id) => make(id, { tokenCount: 500 }));
    const out = addReservedPassages(selected, [make('r1', { tokenCount: 500 })], {
      maxChunks: 16,
      maxTokens: 1000,
    });
    expect(out.selected.map((c) => c.chunkId)).toEqual(['a', 'r1']);
    expect(out.totalTokens).toBe(1000);
  });

  it('never drops the top hit for unreserved room, only reserved ones last', () => {
    const out = addReservedPassages([make('a')], [make('r1'), make('r2')], {
      maxChunks: 2,
      maxTokens: 8000,
    });
    expect(out.selected.map((c) => c.chunkId)).toEqual(['a', 'r1']);
  });
});

describe('evaluateMultiSearchGate', () => {
  const passing = [make('m', { semanticScore: 0.7 })];
  const failing = [weak('m')];

  it('matches today when the question passes', () => {
    const extra = [[weak('e')]];
    expect(evaluateMultiSearchGate(passing, extra, provider)).toEqual(
      evaluateAbstention(passing, provider)
    );
    expect(evaluateMultiSearchGate(passing, [], provider).confidence).toBe(
      CONFIDENCE_LEVELS.HIGH
    );
  });

  it('does not let a strong extra search raise confidence of a passing question', () => {
    const medium = [make('m', { semanticScore: 0.56 })];
    const extra = [[make('e', { semanticScore: 0.9 })]];
    expect(evaluateMultiSearchGate(medium, extra, provider).confidence).toBe(
      CONFIDENCE_LEVELS.MEDIUM
    );
  });

  it('answers with medium confidence when only an extra search has evidence', () => {
    const extra = [[weak('e1')], [make('e2', { semanticScore: 0.9 })]];
    expect(evaluateMultiSearchGate(failing, extra, provider)).toEqual({
      shouldAbstain: false,
      confidence: CONFIDENCE_LEVELS.MEDIUM,
    });
  });

  it('abstains when nothing has evidence', () => {
    expect(evaluateMultiSearchGate(failing, [[weak('e')]], provider)).toEqual({
      shouldAbstain: true,
      confidence: CONFIDENCE_LEVELS.ABSTAINED,
    });
    expect(evaluateMultiSearchGate(failing, [], provider).shouldAbstain).toBe(true);
  });
});

describe('findMainVersionIds', () => {
  it('picks the two versions with the most selected passages', () => {
    const selected = ['noise', 'v1', 'v2', 'v1', 'v2', 'v1'].map((versionId, i) =>
      make(`c${i}`, { versionId })
    );
    expect(findMainVersionIds(selected)).toEqual(['v1', 'v2']);
    expect(findMainVersionIds([make('a')])).toEqual([]);
  });
});

describe('selectReservedPassages order and best semantic match', () => {
  it('tries the best semantic passage before the fused order', () => {
    const common = [1, 2].map((n) =>
      make(`c${n}`, { semanticScore: 0.6, rrfScore: 0.05 - n / 1000 })
    );
    const rare = make('rare', { semanticScore: 0.8, rrfScore: 0.001 });
    const reserved = selectReservedPassages([[...common, rare]], [], provider);
    expect(reserved.map((c) => c.chunkId)).toEqual(['rare', 'c1']);
  });

  it('returns first picks of every search before second picks', () => {
    const a = [make('a1', { rrfScore: 0.05 }), make('a2', { rrfScore: 0.04, semanticScore: 0.6 })];
    const b = [make('b1', { rrfScore: 0.05 }), make('b2', { rrfScore: 0.04, semanticScore: 0.6 })];
    const reserved = selectReservedPassages([a, b], [], provider);
    expect(reserved.map((c) => c.chunkId)).toEqual(['a1', 'b1', 'a2', 'b2']);
  });
});

describe('sectionParentPath', () => {
  it('cuts the last part, and keeps a path without separator', () => {
    expect(sectionParentPath('X. Reductions > X.1')).toBe('X. Reductions');
    expect(sectionParentPath('A > B > C')).toBe('A > B');
    expect(sectionParentPath('Intro')).toBe('Intro');
  });
});

describe('chooseSectionGroups', () => {
  const group = (key: string, o: Partial<SectionGroup> = {}): SectionGroup => ({
    key,
    selectedCount: 2,
    bestRank: 0,
    totalTokens: 500,
    missingTokens: 100,
    ...o,
  });
  const opts = { broad: false, currentTokens: 5000 };

  it('needs two selected passages', () => {
    expect(chooseSectionGroups([group('a', { selectedCount: 1 })], opts)).toEqual([]);
    expect(chooseSectionGroups([group('a')], opts)).toEqual(['a']);
  });

  it('skips groups that are complete or too large', () => {
    expect(chooseSectionGroups([group('a', { missingTokens: 0 })], opts)).toEqual([]);
    expect(chooseSectionGroups([group('a', { totalTokens: 701 })], opts)).toEqual([]);
    expect(chooseSectionGroups([group('a', { totalTokens: 700 })], opts)).toEqual(['a']);
  });

  it('allows larger groups for broad questions', () => {
    const big = group('a', { totalTokens: 2000, selectedCount: 4 });
    expect(chooseSectionGroups([big], opts)).toEqual([]);
    expect(chooseSectionGroups([big], { ...opts, broad: true })).toEqual(['a']);
    expect(
      chooseSectionGroups([group('a', { totalTokens: 2001, selectedCount: 4 })], { ...opts, broad: true })
    ).toEqual([]);
  });

  it('completes a small clause from a single passage, best ranked first, within its own cap', () => {
    const clause = (key: string, o: Partial<SectionGroup> = {}) =>
      group(key, { kind: 'clause', selectedCount: 1, totalTokens: 200, ...o });
    expect(chooseSectionGroups([clause('a')], opts)).toEqual(['a']);
    expect(chooseSectionGroups([clause('a', { totalTokens: 401 })], opts)).toEqual([]);
    expect(chooseSectionGroups([clause('a')], { ...opts, currentTokens: 8_950 })).toEqual([]);
    const many = [3, 1, 2].map((rank) => clause(`c${rank}`, { bestRank: rank, missingTokens: 350 }));
    expect(chooseSectionGroups(many, opts)).toEqual(['c1', 'c2']);
  });

  it('orders by selected count, then best rank', () => {
    const out = chooseSectionGroups(
      [
        group('late', { bestRank: 5 }),
        group('many', { selectedCount: 3, bestRank: 9 }),
        group('early', { bestRank: 1 }),
      ],
      opts
    );
    expect(out).toEqual(['many', 'early', 'late']);
  });

  it('adds a group whole or not at all, within the added cap', () => {
    const groups = [
      group('a', { missingTokens: 600, totalTokens: 700 }),
      group('b', { missingTokens: 700, totalTokens: 700 }),
      group('c', { missingTokens: 300, totalTokens: 700, bestRank: 3 }),
    ];
    expect(chooseSectionGroups(groups, opts)).toEqual(['a', 'c']);
    expect(chooseSectionGroups(groups, { ...opts, broad: true })).toEqual(['a', 'b', 'c']);
  });

  it('never lets the total pass 9,000 tokens', () => {
    const g = [group('a', { missingTokens: 300 })];
    expect(chooseSectionGroups(g, { broad: false, currentTokens: 8800 })).toEqual([]);
    expect(chooseSectionGroups(g, { broad: false, currentTokens: 8700 })).toEqual(['a']);
  });
});

describe('chooseTableGroups', () => {
  const table = (key: string, o: Partial<TableGroup> = {}): TableGroup => ({
    key,
    bestRank: 0,
    totalTokens: 3000,
    missingTokens: 2000,
    ...o,
  });
  const opts = { currentTokens: 5000 };

  it('adds a table whole, only up to 4,000 tokens in total', () => {
    expect(chooseTableGroups([table('a', { totalTokens: 4000 })], opts)).toEqual(['a']);
    expect(chooseTableGroups([table('a', { totalTokens: 4001 })], opts)).toEqual([]);
    expect(chooseTableGroups([table('a', { missingTokens: 0 })], opts)).toEqual([]);
  });

  it('takes at most 2 tables, best ranked first', () => {
    const out = chooseTableGroups(
      [
        table('c', { bestRank: 3, missingTokens: 100 }),
        table('a', { bestRank: 1, missingTokens: 100 }),
        table('b', { bestRank: 2, missingTokens: 100 }),
      ],
      opts
    );
    expect(out).toEqual(['a', 'b']);
  });

  it('keeps the added tokens within 4,500', () => {
    const out = chooseTableGroups(
      [
        table('a', { missingTokens: 3000 }),
        table('b', { bestRank: 1, missingTokens: 1501 }),
        table('c', { bestRank: 2, missingTokens: 1500 }),
      ],
      opts
    );
    expect(out).toEqual(['a', 'c']);
  });

  it('never lets the total pass 11,000 tokens', () => {
    const t = [table('a', { missingTokens: 1000 })];
    expect(chooseTableGroups(t, { currentTokens: 10_001 })).toEqual([]);
    expect(chooseTableGroups(t, { currentTokens: 10_000 })).toEqual(['a']);
  });
});

describe('chooseSectionGroups: raised total cap', () => {
  it('uses the given cap instead of 9,000', () => {
    const g: SectionGroup[] = [
      { key: 'a', selectedCount: 2, bestRank: 0, totalTokens: 500, missingTokens: 300 },
    ];
    const base = { broad: false, currentTokens: 9000 };
    expect(chooseSectionGroups(g, base)).toEqual([]);
    expect(chooseSectionGroups(g, { ...base, maxTokens: 11_000 })).toEqual(['a']);
  });
});

describe('protected extra-search hits', () => {
  it('protects the first evidence passage of each search, selected or not', () => {
    const search = [
      weak('w'),
      make('best', { semanticScore: 0.9 }),
      make('next', { semanticScore: 0.7 }),
    ];
    expect(findProtectedChunkIds([search], provider)).toEqual(new Set(['best']));
    expect(findProtectedChunkIds([[weak('w')]], provider).size).toBe(0);
  });

  it('keeps the best hit of an extra search that the question also found', () => {
    const main = ['a', 'b', 'c', 'd'].map((id) => make(id));
    const search = [make('d', { semanticScore: 0.95 }), make('r1'), make('r2')];
    const reserved = selectReservedPassages([search], main, provider);
    expect(reserved.map((c) => c.chunkId)).toEqual(['r1', 'r2']);
    const limits = { maxChunks: 4, maxTokens: 8000 };

    // Without protection the tail is dropped, and 'd' with it.
    expect(
      addReservedPassages(main, reserved, limits).selected.map((c) => c.chunkId)
    ).not.toContain('d');

    const protectedIds = findProtectedChunkIds([search], provider);
    const out = addReservedPassages(main, reserved, limits, protectedIds);
    expect(out.selected.map((c) => c.chunkId)).toEqual(['a', 'd', 'r1', 'r2']);
  });

  it('drops second picks before protected passages, and never the top hit', () => {
    const out = addReservedPassages(
      [make('a'), make('p')],
      [make('r1'), make('r2')],
      { maxChunks: 2, maxTokens: 8000 },
      new Set(['p', 'r1'])
    );
    expect(out.selected.map((c) => c.chunkId)).toEqual(['a', 'p']);
  });
});

describe('capMainSelection', () => {
  const list = [0.09, 0.08, 0.07, 0.06, 0.05, 0.04, 0.03].map((rrf, i) =>
    make(`m${i}`, { rrfScore: rrf })
  );

  it('keeps at most 5, best rrf first, in the current order', () => {
    expect(capMainSelection(list, new Set()).map((c) => c.chunkId)).toEqual([
      'm0', 'm1', 'm2', 'm3', 'm4',
    ]);
  });

  it('counts pinned hits within the 5, ahead of better ranked unpinned ones', () => {
    const out = capMainSelection(list, new Set(['m6', 'm5']));
    expect(out.map((c) => c.chunkId)).toEqual(['m0', 'm1', 'm2', 'm5', 'm6']);
  });

  it('leaves short selections alone', () => {
    const short = list.slice(0, 4);
    expect(capMainSelection(short, new Set())).toBe(short);
  });
});

describe('chooseSectionGroups: short documents and large sections', () => {
  const base = { selectedCount: 1, bestRank: 0, totalTokens: 337, missingTokens: 200 };
  const doc = (v: string, o: Partial<SectionGroup> = {}): SectionGroup => ({
    ...base,
    key: `doc-${v}`,
    kind: 'document',
    versionId: v,
    ...o,
  });
  const section = (key: string, o: Partial<SectionGroup> = {}): SectionGroup => ({
    ...base,
    key,
    versionId: 'v1',
    selectedCount: 2,
    totalTokens: 500,
    ...o,
  });
  const opts = { broad: false, currentTokens: 3000 };

  it('one selected passage completes a short document but not a section', () => {
    expect(chooseSectionGroups([doc('v1')], opts)).toEqual(['doc-v1']);
    expect(chooseSectionGroups([section('s', { selectedCount: 1 })], opts)).toEqual([]);
  });

  it('never cuts a document above 600 tokens', () => {
    expect(chooseSectionGroups([doc('v1', { totalTokens: 601 })], opts)).toEqual([]);
    expect(chooseSectionGroups([doc('v1', { totalTokens: 600 })], opts)).toEqual(['doc-v1']);
  });

  it('takes at most 2 documents, before sections', () => {
    const out = chooseSectionGroups(
      [section('s', { versionId: 'v9' }), doc('v1'), doc('v2', { bestRank: 1 }), doc('v3', { bestRank: 2 })],
      opts
    );
    expect(out).toEqual(['doc-v1', 'doc-v2', 's']);
  });

  it('skips sections of a version already added whole', () => {
    const out = chooseSectionGroups([doc('v1'), section('s'), section('t', { versionId: 'v2' })], opts);
    expect(out).toEqual(['doc-v1', 't']);
  });

  it('keeps documents within the added and overall caps', () => {
    expect(
      chooseSectionGroups([doc('v1', { missingTokens: 1001 })], opts)
    ).toEqual([]);
    expect(
      chooseSectionGroups([doc('v1')], { broad: false, currentTokens: 8900 })
    ).toEqual([]);
  });

  it('refuses a 1,900-token section with 3 selected and accepts it with 4', () => {
    const big = (n: number) =>
      section('big', { totalTokens: 1900, selectedCount: n, missingTokens: 900 });
    const broad = { broad: true, currentTokens: 3000 };
    expect(chooseSectionGroups([big(3)], broad)).toEqual([]);
    expect(chooseSectionGroups([big(4)], broad)).toEqual(['big']);
    expect(chooseSectionGroups([section('ok', { totalTokens: 700 })], opts)).toEqual(['ok']);
  });
});
