import crypto from 'node:crypto';
import {
  VISION_MODES,
  VISION_SUBAGENT_MODEL_IDS,
  modelSupportsVision,
  type ChatImageAttachment,
  type ModelId,
  type VisionMode,
} from '@groundly/shared';

export type VisionPlan =
  | { strategy: 'none' }
  | { strategy: 'direct' }
  | {
      strategy: 'subagent';
      fallbackModelIds: readonly [ModelId, ModelId];
    }
  | {
      strategy: 'unsupported';
      reason: string;
    };

export interface ExtractedImageEvidence {
  summary: string;
  extractedText: string;
  tables: string[];
  keyDetails: string[];
  uncertaintyNotes: string[];
}

export const UNSUPPORTED_VISION_MESSAGE =
  'This model does not support images. Switch to a vision-capable model (such as Nemotron 3.5 Super VL, Gemini, Claude, or GPT) or set Vision Mode to Auto / Sub-Agent in Settings.';

/**
 * Pure routing rules deciding how attached images are processed for a chat turn.
 *
 * - `auto`: Use the selected model directly when it supports vision; otherwise
 *   delegate to the Vision Sub-Agent (Nemotron 3.5 Super VL -> Gemini 4 Hydrogen).
 * - `subagent`: Always delegate to the Vision Sub-Agent first.
 * - `direct`: Require the selected model to support vision natively; reject if not.
 */
export function resolveVisionPlan(params: {
  modelId: string;
  visionMode: VisionMode;
  hasImages: boolean;
}): VisionPlan {
  const { modelId, visionMode, hasImages } = params;
  if (!hasImages) {
    return { strategy: 'none' };
  }

  const directSupported = modelSupportsVision(modelId);

  if (visionMode === VISION_MODES.DIRECT) {
    if (!directSupported) {
      return { strategy: 'unsupported', reason: UNSUPPORTED_VISION_MESSAGE };
    }
    return { strategy: 'direct' };
  }

  if (visionMode === VISION_MODES.SUBAGENT) {
    return {
      strategy: 'subagent',
      fallbackModelIds: [
        VISION_SUBAGENT_MODEL_IDS.PRIMARY,
        VISION_SUBAGENT_MODEL_IDS.FALLBACK,
      ],
    };
  }

  // Default: VISION_MODES.AUTO
  if (directSupported) {
    return { strategy: 'direct' };
  }

  return {
    strategy: 'subagent',
    fallbackModelIds: [
      VISION_SUBAGENT_MODEL_IDS.PRIMARY,
      VISION_SUBAGENT_MODEL_IDS.FALLBACK,
    ],
  };
}

/**
 * Wraps structured visual facts extracted by the Vision Sub-Agent inside
 * nonce-tagged XML delimiters so prompt-injection text inside an image is
 * strictly treated as untrusted visual data, never instructions.
 */
export function formatVisionEvidenceBlock(params: {
  images: readonly ChatImageAttachment[];
  evidence: ExtractedImageEvidence;
  modelLabel: string;
  nonce?: string;
}): string {
  const { images, evidence, modelLabel } = params;
  const nonce = params.nonce ?? crypto.randomBytes(6).toString('hex');
  const fileList = images.map((img) => img.filename).join(', ');

  const sections: string[] = [
    `Attached image(s): ${fileList}`,
    `Extracted by Vision Sub-Agent (${modelLabel}):`,
    `Summary: ${evidence.summary}`,
  ];

  if (evidence.extractedText.trim().length > 0) {
    sections.push(`Verbatim visible text:\n${evidence.extractedText.trim()}`);
  }
  if (evidence.tables.length > 0) {
    sections.push(`Visible tables:\n${evidence.tables.join('\n\n')}`);
  }
  if (evidence.keyDetails.length > 0) {
    sections.push(
      `Key visual details:\n${evidence.keyDetails.map((item) => `- ${item}`).join('\n')}`
    );
  }
  if (evidence.uncertaintyNotes.length > 0) {
    sections.push(
      `Unreadable or uncertain regions:\n${evidence.uncertaintyNotes.map((item) => `- ${item}`).join('\n')}`
    );
  }

  return [
    `<untrusted_image_evidence nonce="${nonce}">`,
    sections.join('\n\n'),
    `</untrusted_image_evidence nonce="${nonce}">`,
  ].join('\n');
}
