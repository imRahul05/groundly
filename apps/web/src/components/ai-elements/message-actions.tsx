'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

interface MessageActionsProps {
  children: ReactNode;
  className?: string;
}

export function MessageActions({ children, className }: MessageActionsProps) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-1 text-muted-foreground',
        className
      )}
    >
      {children}
    </div>
  );
}

interface MessageActionProps {
  label: string;
  tooltip?: string;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}

export function MessageAction({
  label,
  tooltip,
  onClick,
  disabled = false,
  className,
  children,
}: MessageActionProps) {
  const button = (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className={cn(
        'inline-flex h-7 max-sm:min-h-11 max-sm:min-w-11 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-45',
        className
      )}
    >
      {children}
    </button>
  );

  if (!tooltip) {
    return button;
  }

  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipContent side="bottom" sideOffset={6}>
        {tooltip}
      </TooltipContent>
    </Tooltip>
  );
}

interface CopyActionButtonProps {
  text: string;
  tooltip?: string;
  showLabel?: boolean;
  className?: string;
}

export function CopyActionButton({
  text,
  tooltip = 'Copy response',
  showLabel = false,
  className,
}: CopyActionButtonProps) {
  const [isCopied, setIsCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  async function handleCopy() {
    if (!text.trim()) return;
    try {
      await navigator.clipboard.writeText(text);
      setIsCopied(true);
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => setIsCopied(false), 2000);
    } catch {
      toast.error('Unable to access clipboard.');
    }
  }

  return (
    <MessageAction
      label={isCopied ? 'Copied' : tooltip}
      tooltip={isCopied ? 'Copied!' : tooltip}
      onClick={() => void handleCopy()}
      className={cn(
        isCopied && 'text-emerald-600 dark:text-emerald-400',
        className
      )}
    >
      {isCopied ? (
        <Check className="h-3.5 w-3.5" />
      ) : (
        <Copy className="h-3.5 w-3.5" />
      )}
      {showLabel && <span>{isCopied ? 'Copied' : 'Copy'}</span>}
    </MessageAction>
  );
}
