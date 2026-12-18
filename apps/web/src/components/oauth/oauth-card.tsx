import type { ReactNode } from 'react';

/** The small centred card the OAuth sign-in and consent pages share. */
export function OAuthCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-background px-4 py-10">
      <section className="w-full max-w-[420px] space-y-4 rounded-[18px] border border-line bg-card px-6 py-7 shadow-sm">
        <p className="text-[13px] font-semibold tracking-wide text-muted-foreground">Groundly</p>
        <h1 className="text-xl font-semibold tracking-[-0.01em]">{title}</h1>
        {children}
      </section>
    </main>
  );
}
