'use client';

import { useId } from 'react';
import { LLM_PROVIDERS, type LlmProvider } from '@verilens/shared';

interface ProviderLogoProps {
  provider: LlmProvider;
  className?: string;
}

/**
 * Renders official brand-colored provider marks for Google Gemini,
 * Anthropic Claude, and OpenAI with high legibility in both light and dark themes.
 */
export function ProviderLogo({
  provider,
  className = 'h-3.5 w-3.5 shrink-0',
}: ProviderLogoProps) {
  const geminiGradientId = useId();

  if (provider === LLM_PROVIDERS.GOOGLE) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        <defs>
          <linearGradient
            id={geminiGradientId}
            x1="2.5"
            y1="2.5"
            x2="21.5"
            y2="21.5"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#4285F4" />
            <stop offset="52%" stopColor="#8E75FF" />
            <stop offset="100%" stopColor="#D96570" />
          </linearGradient>
        </defs>
        <path
          d="M12 2.5C12.8 7.4 16.6 11.2 21.5 12C16.6 12.8 12.8 16.6 12 21.5C11.2 16.6 7.4 12.8 2.5 12C7.4 11.2 11.2 7.4 12 2.5Z"
          fill={`url(#${geminiGradientId})`}
        />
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
        <path
          d="M14.3 4.5H17.3L22 19.5H19L14.3 4.5ZM6.7 4.5H9.8L14.5 19.5H11.5L10.5 16.1H5.9L4.9 19.5H2L6.7 4.5ZM6.7 13.5H9.7L8.2 8.4L6.7 13.5Z"
          fill="#D97757"
        />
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
