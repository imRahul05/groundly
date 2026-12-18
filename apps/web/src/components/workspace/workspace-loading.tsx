import { Loader2 } from 'lucide-react';

/** Full-page spinner while Groundly checks who is signed in. */
export function WorkspaceLoading() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span className="font-mono text-xs">Loading Groundly…</span>
      </div>
    </div>
  );
}
