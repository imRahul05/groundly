'use client';

import {
  ArrowRight,
  Cpu,
  FileSpreadsheet,
  KeyRound,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  LLM_PROVIDERS,
  type DemoLlamaParseQuota,
  type DemoTokenQuota,
} from '@groundly/shared';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { LEGAL_PATHS, LegalLink } from '@/components/legal/legal-page';
import { Button } from '@/components/ui/button';
import { ProviderLogo } from '@/components/ai-elements/provider-logo';

interface WelcomeOnboardingDialogProps {
  isOpen: boolean;
  onDismiss: () => void;
  onConfigureKeys: () => void;
  demoTokenQuota?: DemoTokenQuota | null;
  demoLlamaParseQuota?: DemoLlamaParseQuota | null;
}

const SUPPORTED_MODEL_PROVIDERS = [
  { id: LLM_PROVIDERS.GOOGLE, label: 'Google Gemini' },
  { id: LLM_PROVIDERS.ANTHROPIC, label: 'Anthropic Claude' },
  { id: LLM_PROVIDERS.OPENAI, label: 'OpenAI' },
  { id: LLM_PROVIDERS.NVIDIA, label: 'NVIDIA Nemotron' },
  { id: LLM_PROVIDERS.DEEPSEEK, label: 'DeepSeek' },
  { id: LLM_PROVIDERS.MOONSHOT, label: 'Kimi' },
  { id: LLM_PROVIDERS.QWEN, label: 'Qwen' },
  { id: LLM_PROVIDERS.OPENROUTER, label: 'OpenRouter' },
] as const;

export function WelcomeOnboardingDialog({
  isOpen,
  onDismiss,
  onConfigureKeys,
  demoTokenQuota = null,
  demoLlamaParseQuota = null,
}: WelcomeOnboardingDialogProps) {
  const tokenLimitLabel = (demoTokenQuota?.limit ?? 50_000).toLocaleString();
  const llamaCreditsLimit = demoLlamaParseQuota?.limit ?? 2_000;
  const llamaPagesLimit = Math.floor(
    llamaCreditsLimit / Math.max(demoLlamaParseQuota?.creditsPerPage ?? 10, 1)
  );

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      onDismiss();
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogContent className="w-[calc(100vw-1.5rem)] max-w-none sm:max-w-xl md:max-w-2xl max-h-[90dvh] flex flex-col overflow-hidden p-0 gap-0">
        <DialogHeader className="shrink-0 border-b border-border/70 px-5 py-4 sm:px-6">
          <div className="flex items-center gap-3 pr-8">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-foreground text-background font-mono text-sm font-bold">
              G
            </div>
            <div className="space-y-0.5">
              <DialogTitle className="text-sm font-semibold sm:text-base">
                Welcome to Groundly
              </DialogTitle>
              <DialogDescription className="text-[11px] sm:text-xs">
                Model-independent, citation-verified document intelligence.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-5 py-4 sm:px-6 sm:py-5 space-y-4">
          {/* What Groundly is */}
          <div className="rounded-xl border border-border/75 bg-muted/30 p-3.5 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
              <Sparkles className="h-3.5 w-3.5 text-muted-foreground" />
              <span>What this workspace does</span>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Upload PDFs, DOCX, CSV, or Markdown files and ask questions across
              active document versions. Every answer is grounded with hybrid
              vector + lexical search, clickable page citations, and built-in
              prompt-injection protection.
            </p>
          </div>

          {/* Model-independent + Recommended BYOK cards */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col justify-between rounded-xl border border-border/75 bg-card p-3.5 space-y-2.5">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  <Cpu className="h-3.5 w-3.5 text-foreground/80" />
                  <span>Model-independent BYOK</span>
                </div>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  Not locked to a single vendor. Bring your own API key from any
                  supported provider and switch models anytime per chat.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {SUPPORTED_MODEL_PROVIDERS.map((provider) => (
                  <span
                    key={provider.id}
                    className="inline-flex items-center gap-1.5 rounded-md border border-border/80 bg-muted/40 px-2 py-1 text-[10px] font-medium text-foreground/90"
                  >
                    <ProviderLogo provider={provider.id} className="h-3 w-3" />
                    <span>{provider.label}</span>
                  </span>
                ))}
              </div>
            </div>

            <div className="flex flex-col justify-between rounded-xl border border-border/75 bg-card p-3.5 space-y-2.5">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  <FileSpreadsheet className="h-3.5 w-3.5 text-foreground/80" />
                  <span>Best parsing performance</span>
                </div>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  For complex multi-column PDFs, financial/policy tables, and
                  scanned documents, connect your own{' '}
                  <span className="font-medium text-foreground">LlamaParse</span>{' '}
                  key (free local parser fallback is always included).
                </p>
              </div>
              <p className="text-[10.5px] font-mono text-muted-foreground">
                Starter trial included: {tokenLimitLabel} free tokens ·{' '}
                {llamaCreditsLimit.toLocaleString()} LlamaParse credits (
                {llamaPagesLimit}p)
              </p>
            </div>
          </div>

          {/* Security reassurance */}
          <div className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-muted/20 px-3.5 py-2.5 text-[11px] leading-relaxed text-muted-foreground">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span>
              Your API keys are write-only—stored with AES-256-GCM encryption or
              tab-only RAM, isolated per account via Postgres RLS, and deletable
              in one click. See the{' '}
              <LegalLink href={LEGAL_PATHS.PRIVACY}>Privacy Policy</LegalLink>{' '}
              and <LegalLink href={LEGAL_PATHS.TERMS}>Terms</LegalLink>.
            </span>
          </div>
        </div>

        <div className="shrink-0 flex flex-col-reverse gap-2 border-t border-border/70 bg-muted/20 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onDismiss}
            className="h-9 text-xs text-muted-foreground hover:text-foreground"
          >
            Start with free trial
          </Button>

          <Button
            type="button"
            size="sm"
            onClick={onConfigureKeys}
            className="h-9 gap-1.5 px-4 text-xs"
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span>Configure API Keys</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
