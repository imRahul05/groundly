import type { Metadata } from 'next';
import { MobileCallbackRoute } from '@/components/auth/mobile-callback-route';

export const metadata: Metadata = {
  title: 'Opening Groundly…',
  description: 'Complete Groundly sign-in and return to the Android app.',
  robots: { index: false, follow: false },
};

/**
 * Mints the short-lived Ed25519 JWT from the active Neon Auth session and hands
 * it back to the native Android app via `groundly://auth/callback?token=...`.
 */
export default function MobileCallbackPage() {
  return <MobileCallbackRoute />;
}
