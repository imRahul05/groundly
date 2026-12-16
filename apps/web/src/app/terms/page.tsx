import type { Metadata } from 'next';
import {
  CONTACT_URL,
  LEGAL_PATHS,
  LegalLink,
  LegalPage,
  LegalSection,
} from '@/components/legal/legal-page';

export const metadata: Metadata = {
  title: 'Terms of Service — Groundly',
  description: 'The rules for using Groundly.',
};

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of Service"
      summary="The rules for using Groundly. By signing in, you agree to them."
      updated="16 December 2026"
      otherPage={{ href: LEGAL_PATHS.PRIVACY, label: 'Privacy Policy' }}
    >
      <LegalSection title="What Groundly does">
        <p>
          Groundly answers questions about documents you upload and points to the
          passages it used. It is an early version and is offered free of charge,
          so features may change or stop.
        </p>
      </LegalSection>

      <LegalSection title="Check important answers">
        <p>
          Answers are written by AI and can be wrong or incomplete, even when they
          cite a source. Open the source before you rely on one. Groundly does not
          give legal, financial, medical or other professional advice.
        </p>
      </LegalSection>

      <LegalSection title="Your documents">
        <p>
          Your documents stay yours. You allow us to store and process them, and
          to send them to the companies listed in the{' '}
          <LegalLink href={LEGAL_PATHS.PRIVACY}>Privacy Policy</LegalLink>, only
          to provide the service. Upload only files you have the right to use and
          share this way.
        </p>
      </LegalSection>

      <LegalSection title="Fair use">
        <p>Please do not:</p>
        <ul>
          <li>break the law or other people&apos;s rights</li>
          <li>upload malware or content that is illegal to hold</li>
          <li>try to reach other users&apos; data or get around usage limits</li>
          <li>overload the service or resell access to it</li>
        </ul>
        <p>We may limit or close accounts that do.</p>
      </LegalSection>

      <LegalSection title="Free allowance and your own keys">
        <p>
          New accounts get a limited free allowance, which can change. If you add
          your own API key, that provider bills you directly for what you use.
          Costs shown in Groundly are estimates; your provider&apos;s bill is the
          one that counts.
        </p>
      </LegalSection>

      <LegalSection title="Availability and liability">
        <p>
          Groundly is provided as it is, without guarantees that it will always be
          available or free of errors. Keep your own copies of your files. As far
          as the law allows, we are not responsible for losses that come from
          using Groundly or relying on its answers. Nothing here limits rights the
          law does not let you give up.
        </p>
      </LegalSection>

      <LegalSection title="Ending and changes">
        <p>
          You can stop at any time and delete your account in the app. If these
          terms change, the date at the top changes too, and using Groundly after
          that means you accept the new version. Questions?{' '}
          <LegalLink href={CONTACT_URL}>Open an issue on GitHub</LegalLink>.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
