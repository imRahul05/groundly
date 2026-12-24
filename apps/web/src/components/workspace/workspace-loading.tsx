import { Loader2 } from 'lucide-react';

interface WorkspaceLoadingProps {
  label?: string;
  detail?: string;
}

/** Branded full-page loading state while Groundly checks session or signs in. */
export function WorkspaceLoading({
  label = 'Loading Groundly…',
  detail = 'Preparing your workspace',
}: WorkspaceLoadingProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-screen items-center justify-center bg-background px-6"
    >
      <div className="flex flex-col items-center gap-4 text-center">
        <div className="flex size-11 items-center justify-center rounded-2xl border border-border/80 bg-card shadow-xs">
          <span className="font-mono text-base font-bold tracking-tight text-foreground">
            G
          </span>
        </div>
        <div className="space-y-1">
          <div className="flex items-center justify-center gap-2 text-sm font-medium text-foreground">
            <Loader2
              aria-hidden="true"
              className="size-3.5 animate-spin text-muted-foreground"
            />
            <span>{label}</span>
          </div>
          <p className="font-prose text-xs text-muted-foreground">{detail}</p>
        </div>
      </div>
    </div>
  );
}
