import type { Metadata } from 'next';
import { LoginRoute } from '@/components/auth/login-route';

export const metadata: Metadata = {
  title: 'Sign in · Groundly',
  description: 'Sign in or sign up to Groundly with Google.',
};

/** Sign in and sign up share one page. Signed-in visitors go to /home. */
export default function LoginPage() {
  return <LoginRoute />;
}
