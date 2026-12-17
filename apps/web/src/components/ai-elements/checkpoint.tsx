'use client';

import { History } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface CheckpointDividerProps {
  onRestore: () => void;
  isRestoring: boolean;
}

export function CheckpointDivider({
  onRestore,
  isRestoring,
}: CheckpointDividerProps) {
  return (
    <div className="group flex items-center gap-3 py-1 opacity-60 transition-opacity hover:opacity-100">
      <div className="h-px flex-1 bg-border/60" />
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={isRestoring}
        onClick={onRestore}
        className="h-6 gap-1.5 px-2 font-mono text-[10px] max-sm:min-h-11 text-muted-foreground hover:text-foreground"
      >
        <History className="h-3 w-3" />
        <span>Restore checkpoint</span>
      </Button>
      <div className="h-px flex-1 bg-border/60" />
    </div>
  );
}
