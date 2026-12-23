import {
  VISION_MODES,
  modelSupportsVision,
  type VisionMode,
} from '@groundly/shared';

const VISION_MODE_STORAGE_KEY = 'groundly:vision-mode';

export interface VisionAttachmentCapability {
  canAttach: boolean;
  helperLabel: string;
  disabledReason: string | null;
}

export function readStoredVisionMode(): VisionMode {
  if (typeof window === 'undefined') {
    return VISION_MODES.AUTO;
  }
  try {
    const raw = window.localStorage.getItem(VISION_MODE_STORAGE_KEY);
    if (
      raw === VISION_MODES.AUTO ||
      raw === VISION_MODES.SUBAGENT ||
      raw === VISION_MODES.DIRECT
    ) {
      return raw;
    }
  } catch {
    // Ignore storage restrictions (e.g., private browsing).
  }
  return VISION_MODES.AUTO;
}

export function writeStoredVisionMode(mode: VisionMode): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(VISION_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage restrictions.
  }
}

export function getVisionAttachmentCapability(
  modelId: string,
  visionMode: VisionMode
): VisionAttachmentCapability {
  const directSupported = modelSupportsVision(modelId);

  if (visionMode === VISION_MODES.DIRECT && !directSupported) {
    return {
      canAttach: false,
      helperLabel: 'Model does not support images',
      disabledReason:
        'This model does not support images. Switch to a vision model (Nemotron 3.5 Super VL, Gemini, Claude, or GPT) or change Vision Mode to Auto in Settings.',
    };
  }

  if (visionMode === VISION_MODES.SUBAGENT || !directSupported) {
    return {
      canAttach: true,
      helperLabel: 'Read via Vision Sub-Agent (Nemotron 3.5 Super VL)',
      disabledReason: null,
    };
  }

  return {
    canAttach: true,
    helperLabel: 'Read directly by selected model',
    disabledReason: null,
  };
}
