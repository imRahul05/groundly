import { describe, expect, it } from 'vitest';
import { computeVersionDiff, extractDiffLines } from '../services/version-diff.js';

const DOC_ID = '00000000-0000-4000-8000-000000000010';
const V1 = {
  id: '00000000-0000-4000-8000-000000000001',
  versionNumber: 1,
  pageCount: 2,
  createdAt: '2026-12-01T00:00:00.000Z',
};
const V3 = {
  id: '00000000-0000-4000-8000-000000000003',
  versionNumber: 3,
  pageCount: 3,
  createdAt: '2026-12-10T00:00:00.000Z',
};

describe('version diff engine', () => {
  it('strips synthetic section prefixes and deduplicates chunk overlap lines', () => {
    const lines = extractDiffLines([
      {
        chunkIndex: 0,
        pageNumber: 1,
        sectionPath: 'Pricing',
        content: '[Section: Pricing]\nLine A\nLine B\nLine C',
      },
      {
        chunkIndex: 1,
        pageNumber: 1,
        sectionPath: 'Pricing',
        content: '[Section: Pricing]\nLine B\nLine C\nLine D',
      },
    ]);

    expect(lines.map((l) => l.text)).toEqual(['Line A', 'Line B', 'Line C', 'Line D']);
  });

  it('detects additions, removals, and modified lines between v1 and v3', () => {
    const diff = computeVersionDiff({
      documentId: DOC_ID,
      documentTitle: 'Health Policy',
      fromVersion: V1,
      toVersion: V3,
      fromChunks: [
        {
          chunkIndex: 0,
          pageNumber: 1,
          sectionPath: 'Coverage > Waiting Period',
          content: [
            '[Section: Coverage > Waiting Period]',
            'Policy covers hospitalization expenses.',
            'Pre-existing disease waiting period is 48 months.',
            'Legacy paper claim bonus applies to all plans.',
            'Renewal is lifelong without age limit.',
          ].join('\n'),
        },
      ],
      toChunks: [
        {
          chunkIndex: 0,
          pageNumber: 1,
          sectionPath: 'Coverage > Waiting Period',
          content: [
            '[Section: Coverage > Waiting Period]',
            'Policy covers hospitalization expenses.',
            'Pre-existing disease waiting period is 36 months.',
            'Renewal is lifelong without age limit.',
            'Global emergency cover is now included up to sum insured.',
          ].join('\n'),
        },
      ],
    });

    expect(diff.summary.modifiedLines).toBe(1);
    expect(diff.summary.removedLines).toBe(1);
    expect(diff.summary.addedLines).toBe(1);
    expect(diff.summary.totalChanges).toBe(3);
    expect(diff.hunks.length).toBeGreaterThanOrEqual(1);

    const allLines = diff.hunks.flatMap((h) => h.lines);
    const modified = allLines.find((l) => l.kind === 'modified');
    expect(modified?.previousText).toContain('48 months');
    expect(modified?.text).toContain('36 months');
    expect(allLines.some((l) => l.kind === 'removed' && l.text.includes('Legacy paper claim'))).toBe(true);
    expect(allLines.some((l) => l.kind === 'added' && l.text.includes('Global emergency cover'))).toBe(true);
  });

  it('returns zero changes and empty hunks for identical versions', () => {
    const chunk = [
      {
        chunkIndex: 0,
        pageNumber: 1,
        sectionPath: 'Summary',
        content: 'Line one\nLine two',
      },
    ];
    const diff = computeVersionDiff({
      documentId: DOC_ID,
      documentTitle: 'Same Doc',
      fromVersion: V1,
      toVersion: V3,
      fromChunks: chunk,
      toChunks: chunk,
    });

    expect(diff.summary.totalChanges).toBe(0);
    expect(diff.summary.unchangedLines).toBe(2);
    expect(diff.hunks).toHaveLength(0);
  });
});
