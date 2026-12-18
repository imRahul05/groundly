'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { OAuthCard } from '@/components/oauth/oauth-card';
import { answerConsent, readSignedInEmail } from '@/lib/auth/oauth-flow';

/** Neon Auth sends the user here to allow or deny an MCP client. */
export default function OAuthConsentPage() {
  return (
    <Suspense fallback={null}>
      <ConsentCard />
    </Suspense>
  );
}

function ConsentCard() {
  const params = useSearchParams();
  const clientName = params.get('client_name') ?? params.get('client_id');
  const [email, setEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState<'allow' | 'deny' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void readSignedInEmail().then(setEmail);
  }, []);

  async function answer(accept: boolean): Promise<void> {
    setBusy(accept ? 'allow' : 'deny');
    setError(null);
    try {
      await answerConsent(accept);
    } catch (err) {
      setBusy(null);
      setError(err instanceof Error ? err.message : 'Could not send your answer.');
    }
  }

  return (
    <OAuthCard title="Allow this app to use Groundly?">
      <p className="text-sm text-muted-foreground">
        {clientName ? <b className="font-medium text-foreground">{clientName}</b> : 'An app'} is asking to search your
        documents and ask questions about them{email ? ` as ${email}` : ''}. Its answers are saved to your chat history.
      </p>
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        <li>It can read every document in your Groundly library.</li>
        <li>Answers use your own model keys or your free allowance.</li>
        <li>It can&apos;t upload, change or delete anything.</li>
      </ul>
      <div className="flex gap-2">
        <Button type="button" variant="outline" className="h-11 flex-1" disabled={busy !== null} onClick={() => void answer(false)}>
          {busy === 'deny' && <Loader2 aria-hidden="true" className="mr-2 size-4 animate-spin motion-reduce:animate-none" />}
          Deny
        </Button>
        <Button type="button" className="h-11 flex-1" disabled={busy !== null} onClick={() => void answer(true)}>
          {busy === 'allow' && <Loader2 aria-hidden="true" className="mr-2 size-4 animate-spin motion-reduce:animate-none" />}
          Allow
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </OAuthCard>
  );
}
