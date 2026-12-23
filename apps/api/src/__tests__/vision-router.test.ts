import { describe, expect, it } from 'vitest';
import {
  MODEL_IDS,
  NEMOTRON_LIGHTNING_MODEL_ID,
  NEMOTRON_SUPER_MODEL_ID,
  VISION_MODES,
  VISION_SUBAGENT_MODEL_IDS,
  chatRequestSchema,
  modelSupportsVision,
} from '@groundly/shared';
import {
  formatVisionEvidenceBlock,
  resolveVisionPlan,
} from '../services/vision/vision-router.js';

describe('vision capability & routing', () => {
  it('identifies vision-capable models accurately from shared catalog and provider presets', () => {
    expect(modelSupportsVision(NEMOTRON_SUPER_MODEL_ID)).toBe(true);
    expect(modelSupportsVision(MODEL_IDS.GOOGLE_HYDROGEN)).toBe(true);
    expect(modelSupportsVision(MODEL_IDS.ANTHROPIC_SONNET)).toBe(true);
    expect(modelSupportsVision(MODEL_IDS.OPENAI_TERRA)).toBe(true);
    expect(modelSupportsVision(NEMOTRON_LIGHTNING_MODEL_ID)).toBe(false);
  });

  it('routes Auto mode directly for vision models and to Vision Sub-Agent for text-only models', () => {
    expect(
      resolveVisionPlan({
        modelId: MODEL_IDS.GOOGLE_HYDROGEN,
        visionMode: VISION_MODES.AUTO,
        hasImages: false,
      })
    ).toEqual({ strategy: 'none' });

    expect(
      resolveVisionPlan({
        modelId: NEMOTRON_SUPER_MODEL_ID,
        visionMode: VISION_MODES.AUTO,
        hasImages: true,
      })
    ).toEqual({ strategy: 'direct' });

    const textOnlyPlan = resolveVisionPlan({
      modelId: NEMOTRON_LIGHTNING_MODEL_ID,
      visionMode: VISION_MODES.AUTO,
      hasImages: true,
    });
    expect(textOnlyPlan).toEqual({
      strategy: 'subagent',
      fallbackModelIds: [
        VISION_SUBAGENT_MODEL_IDS.PRIMARY,
        VISION_SUBAGENT_MODEL_IDS.FALLBACK,
      ],
    });
  });

  it('always uses Vision Sub-Agent when visionMode is subagent and blocks text-only models in direct mode', () => {
    expect(
      resolveVisionPlan({
        modelId: MODEL_IDS.ANTHROPIC_OPUS,
        visionMode: VISION_MODES.SUBAGENT,
        hasImages: true,
      }).strategy
    ).toBe('subagent');

    const blocked = resolveVisionPlan({
      modelId: NEMOTRON_LIGHTNING_MODEL_ID,
      visionMode: VISION_MODES.DIRECT,
      hasImages: true,
    });
    expect(blocked.strategy).toBe('unsupported');
    if (blocked.strategy === 'unsupported') {
      expect(blocked.reason).toContain('does not support images');
    }
  });

  it('validates base64 image attachments and visionMode in chatRequestSchema', () => {
    const valid = chatRequestSchema.safeParse({
      messages: [{ role: 'user', content: 'Read this invoice' }],
      visionMode: VISION_MODES.AUTO,
      images: [
        {
          id: 'img-1',
          filename: 'invoice.png',
          mediaType: 'image/png',
          dataUrl:
            'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        },
      ],
    });
    expect(valid.success).toBe(true);

    const invalid = chatRequestSchema.safeParse({
      messages: [{ role: 'user', content: 'Read this' }],
      images: [
        {
          id: 'img-1',
          filename: 'bad.png',
          mediaType: 'image/png',
          dataUrl: 'https://evil.example/ssrf.png',
        },
      ],
    });
    expect(invalid.success).toBe(false);
  });

  it('wraps extracted visual evidence in nonce-tagged untrusted delimiters', () => {
    const block = formatVisionEvidenceBlock({
      images: [
        {
          id: 'img-1',
          filename: 'receipt.jpg',
          mediaType: 'image/jpeg',
          dataUrl: 'data:image/jpeg;base64,AAAA',
        },
      ],
      evidence: {
        summary: 'Store receipt totaling $42.50',
        extractedText: 'Total: $42.50',
        tables: ['| Item | Price |\n| --- | --- |\n| Coffee | $4.50 |'],
        keyDetails: ['Date: 2026-12-23'],
        uncertaintyNotes: ['Bottom barcode partially cropped'],
      },
      modelLabel: 'Nemotron 3.5 Super VL',
      nonce: 'abc123',
    });

    expect(block).toContain('<untrusted_image_evidence nonce="abc123">');
    expect(block).toContain('</untrusted_image_evidence nonce="abc123">');
    expect(block).toContain('Nemotron 3.5 Super VL');
    expect(block).toContain('Total: $42.50');
    expect(block).toContain('Bottom barcode partially cropped');
  });
});
