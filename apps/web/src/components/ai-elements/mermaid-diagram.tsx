'use client';

import { useEffect, useId, useState } from 'react';
import { Check, Code2, Copy, GitBranch, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

interface MermaidDiagramProps {
  code: string;
  isStreaming: boolean;
}

type ViewMode = 'diagram' | 'code';

interface RenderState {
  source: string;
  theme: 'dark' | 'light';
  svg: string | null;
  error: string | null;
}

function readIsDarkTheme(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.classList.contains('dark');
}

export function MermaidDiagram({ code, isStreaming }: MermaidDiagramProps) {
  const rawId = useId();
  const diagramId = `mermaid-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [viewMode, setViewMode] = useState<ViewMode>('diagram');
  const [isCopied, setIsCopied] = useState(false);
  const [isDark, setIsDark] = useState<boolean>(readIsDarkTheme);
  const [renderState, setRenderState] = useState<RenderState>({
    source: '',
    theme: readIsDarkTheme() ? 'dark' : 'light',
    svg: null,
    error: null,
  });

  const trimmedCode = code.trim();
  const activeTheme: 'dark' | 'light' = isDark ? 'dark' : 'light';

  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() => {
      setIsDark(root.classList.contains('dark'));
    });
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (isStreaming || trimmedCode.length === 0) {
      return;
    }

    let isCancelled = false;

    async function renderDiagram(): Promise<void> {
      try {
        const mermaidModule = await import('mermaid');
        const mermaid = mermaidModule.default;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: activeTheme === 'dark' ? 'dark' : 'neutral',
          fontFamily: 'inherit',
        });

        const uniqueId = `${diagramId}-${Date.now()}`;
        const { svg } = await mermaid.render(uniqueId, trimmedCode);

        if (!isCancelled) {
          setRenderState({
            source: trimmedCode,
            theme: activeTheme,
            svg,
            error: null,
          });
        }
      } catch (err) {
        if (!isCancelled) {
          const message =
            err instanceof Error ? err.message : 'Invalid Mermaid syntax';
          setRenderState({
            source: trimmedCode,
            theme: activeTheme,
            svg: null,
            error: message,
          });
        }
      }
    }

    void renderDiagram();
    return () => {
      isCancelled = true;
    };
  }, [trimmedCode, isStreaming, activeTheme, diagramId]);

  const isUpToDate =
    renderState.source === trimmedCode && renderState.theme === activeTheme;
  const renderedSvg = isUpToDate ? renderState.svg : null;
  const renderError = isUpToDate ? renderState.error : null;
  const isRendering = !isStreaming && trimmedCode.length > 0 && !isUpToDate;

  async function handleCopy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(trimmedCode);
      setIsCopied(true);
      window.setTimeout(() => setIsCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  }

  return (
    <div className="my-4 overflow-hidden rounded-xl border border-border/80 bg-card/80">
      <div className="flex items-center justify-between gap-2 border-b border-border/70 bg-muted/40 px-3 py-1.5">
        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium text-muted-foreground">
          <GitBranch className="size-3.5 shrink-0" />
          <span>Mermaid diagram</span>
          {(isStreaming || isRendering) && (
            <Loader2 className="size-3 animate-spin text-blue-500" />
          )}
        </span>

        <div className="flex items-center gap-1">
          <div
            role="tablist"
            aria-label="Diagram view mode"
            className="inline-flex rounded-md border border-border/70 bg-background/80 p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'diagram'}
              onClick={() => setViewMode('diagram')}
              className={cn(
                'rounded px-2 py-0.5 text-[11px] font-medium transition-colors',
                viewMode === 'diagram'
                  ? 'bg-foreground text-background'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              Diagram
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'code'}
              onClick={() => setViewMode('code')}
              className={cn(
                'inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition-colors',
                viewMode === 'code'
                  ? 'bg-foreground text-background'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Code2 className="size-3" />
              <span>Code</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleCopy()}
            aria-label="Copy Mermaid source"
            className="inline-flex h-6 items-center gap-1 rounded-md border border-border/70 bg-background/80 px-2 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {isCopied ? (
              <>
                <Check className="size-3 text-emerald-500" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="size-3" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      </div>

      {viewMode === 'code' || isStreaming || renderError ? (
        <div className="space-y-2 p-3.5">
          {renderError && viewMode === 'diagram' && (
            <p className="text-[11px] text-muted-foreground">
              Could not render diagram — showing Mermaid source instead.
            </p>
          )}
          <pre className="overflow-x-auto rounded-lg bg-muted/50 p-3 font-mono text-xs leading-relaxed text-foreground">
            <code>{trimmedCode}</code>
          </pre>
        </div>
      ) : renderedSvg ? (
        <div
          className="overflow-x-auto p-4 [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-w-full"
          dangerouslySetInnerHTML={{ __html: renderedSvg }}
        />
      ) : (
        <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
          <Loader2 className="size-4 animate-spin text-blue-500" />
          <span>Rendering diagram…</span>
        </div>
      )}
    </div>
  );
}
