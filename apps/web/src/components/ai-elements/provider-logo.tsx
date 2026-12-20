'use client';

import { useId } from 'react';
import {
  LLM_PROVIDERS,
  PROVIDER_PRESETS,
  isExtraProvider,
  type ExtraLlmProvider,
  type LlmProvider,
} from '@groundly/shared';

/**
 * Tile colours for the providers drawn as letters. These are Groundly's own
 * tiles, not the providers' logos.
 */
const MONOGRAM_COLORS: Record<ExtraLlmProvider, string> = {
  nvidia: '#5E8C1F',
  deepseek: '#4D6BFE',
  moonshot: '#1F2937',
  qwen: '#6E56CF',
  zai: '#2563EB',
  groq: '#C2410C',
  together: '#0F766E',
  fireworks: '#B45309',
  mistral: '#C2410C',
  xai: '#111827',
  openrouter: '#475569',
  selfhosted: '#57534E',
};

function MonogramLogo({
  provider,
  className,
}: {
  provider: ExtraLlmProvider;
  className: string;
}) {
  const letters = PROVIDER_PRESETS[provider].monogram;
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <rect width="24" height="24" rx="6" fill={MONOGRAM_COLORS[provider]} />
      <text
        x="12"
        y="12"
        dy="0.36em"
        textAnchor="middle"
        fontFamily="ui-sans-serif, system-ui, sans-serif"
        fontSize={letters.length > 1 ? 10.5 : 13}
        fontWeight={700}
        fill="#FFFFFF"
      >
        {letters}
      </text>
    </svg>
  );
}

const GEMINI_PATH =
  'M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z';

const CLAUDE_PATH =
  'M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z';

/** Colours that fade in from the spark's points over its blue base. */
const GEMINI_GRADIENTS = [
  { color: '#08B962', fadeAt: 1, x1: 7, y1: 15.5, x2: 11, y2: 12 },
  { color: '#F94543', fadeAt: 1, x1: 8, y1: 5.5, x2: 11.5, y2: 11 },
  { color: '#FABC12', fadeAt: 0.46, x1: 3.5, y1: 13.5, x2: 17.5, y2: 12 },
] as const;

interface ProviderLogoProps {
  provider: LlmProvider;
  className?: string;
}

/**
 * Renders official brand-colored provider marks for Google Gemini,
 * Anthropic Claude, and OpenAI with high legibility in both light and dark
 * themes, and a lettered tile for every other provider.
 */
export function ProviderLogo({
  provider,
  className = 'h-3.5 w-3.5 shrink-0',
}: ProviderLogoProps) {
  const gradientId = useId();

  if (isExtraProvider(provider)) {
    return <MonogramLogo provider={provider} className={className} />;
  }

  if (provider === LLM_PROVIDERS.GOOGLE) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        <defs>
          {GEMINI_GRADIENTS.map(({ color, fadeAt, ...position }) => (
            <linearGradient
              key={color}
              id={`${gradientId}${color.slice(1)}`}
              gradientUnits="userSpaceOnUse"
              {...position}
            >
              <stop stopColor={color} />
              <stop offset={fadeAt} stopColor={color} stopOpacity={0} />
            </linearGradient>
          ))}
        </defs>
        <path d={GEMINI_PATH} fill="#3186FF" />
        {GEMINI_GRADIENTS.map(({ color }) => (
          <path
            key={color}
            d={GEMINI_PATH}
            fill={`url(#${gradientId}${color.slice(1)})`}
          />
        ))}
      </svg>
    );
  }

  if (provider === LLM_PROVIDERS.ANTHROPIC) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        <path d={CLAUDE_PATH} fill="#D97757" />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M21.2 10.1A5.2 5.2 0 0 0 20.7 5.8A5.3 5.3 0 0 0 15 3.3A5.2 5.2 0 0 0 11.1 1.5A5.3 5.3 0 0 0 6.1 5.2A5.2 5.2 0 0 0 2.6 7.7A5.3 5.3 0 0 0 3.3 13.9A5.2 5.2 0 0 0 3.8 18.2A5.3 5.3 0 0 0 9.5 20.7A5.2 5.2 0 0 0 13.4 22.5A5.3 5.3 0 0 0 18.4 18.8A5.2 5.2 0 0 0 21.9 16.3A5.3 5.3 0 0 0 21.2 10.1ZM13.4 20.9A3.9 3.9 0 0 1 10.9 20L11 19.9L15.1 17.5A.7.7 0 0 0 15.4 16.9V11.2L17.1 12.2A.1.1 0 0 1 17.2 12.3V17A3.9 3.9 0 0 1 13.4 20.9ZM5.1 17.4A3.9 3.9 0 0 1 4.6 14.8L4.7 14.9L8.8 17.2A.7.7 0 0 0 9.5 17.2L14.4 14.4V16.4A.1.1 0 0 1 14.4 16.5L10.3 18.8A3.9 3.9 0 0 1 5.1 17.4ZM4 8.5A3.9 3.9 0 0 1 6 6.8V11.6A.7.7 0 0 0 6.3 12.2L11.2 15L9.5 16A.1.1 0 0 1 9.4 16L5.3 13.7A3.9 3.9 0 0 1 4 8.5ZM18 11.7L13.1 8.9L14.8 7.9A.1.1 0 0 1 14.9 7.9L19 10.2A3.9 3.9 0 0 1 18.4 17.3V12.5A.7.7 0 0 0 18 11.7ZM19.7 9.2L19.6 9.1L15.5 6.8A.7.7 0 0 0 14.8 6.8L9.9 9.6V7.6A.1.1 0 0 1 9.9 7.5L14 5.2A3.9 3.9 0 0 1 19.7 9.2ZM8.8 12.8L7.1 11.8A.1.1 0 0 1 7 11.7V7A3.9 3.9 0 0 1 13.4 4L13.3 4.1L9.2 6.5A.7.7 0 0 0 8.9 7.1L8.8 12.8ZM9.7 10.8L12 9.5L14.3 10.8V13.4L12 14.7L9.7 13.4V10.8Z"
        fill="#10A37F"
      />
    </svg>
  );
}
