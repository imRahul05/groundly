import type { Metadata } from 'next';
import {
  CONTACT_URL,
  LEGAL_PATHS,
  LegalLink,
  LegalPage,
  LegalSection,
} from '@/components/legal/legal-page';

export const metadata: Metadata = {
  title: 'Privacy Policy — Groundly',
  description: 'What Groundly stores, who processes it and how to delete it.',
};

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      summary="What Groundly stores, which companies process it, and how you delete it."
      updated="16 December 2026"
      otherPage={{ href: LEGAL_PATHS.TERMS, label: 'Terms of Service' }}
    >
      <LegalSection title="What we store">
        <ul>
          <li>
            <strong>Your account:</strong> the name, email address and basic
            profile details Google shares when you sign in. We never see your
            Google password.
          </li>
          <li>
            <strong>Your documents:</strong> the files you upload, the text read
            from them, and the search index built from that text.
          </li>
          <li>
            <strong>Your chats:</strong> questions, answers, the sources each
            answer used, and how many tokens it took.
          </li>
          <li>
            <strong>Your API keys:</strong> only if you choose to save them. They
            are encrypted, and the full key is never shown again. Keys you use
            for one session stay in your browser tab&apos;s memory and are sent
            only with your requests.
          </li>
        </ul>
        <p>
          We use this to run Groundly for you and to enforce usage limits. We do
          not sell your data, show ads, or train AI models on your documents.
        </p>
      </LegalSection>

      <LegalSection title="Who else processes your data">
        <p>
          Groundly relies on other companies. Each receives only what its job
          needs:
        </p>
        <ul>
          <li>
            <strong>Vercel</strong> hosts the app.
          </li>
          <li>
            <strong>Neon</strong> handles sign-in and stores the database and
            your files.
          </li>
          <li>
            <strong>LlamaIndex (LlamaParse)</strong> receives uploaded files to
            read their text and tables.
          </li>
          <li>
            <strong>Google, Anthropic or OpenAI</strong> receive your question,
            recent chat history and the matching document passages, depending on
            the model you pick. Document text also goes to Google or OpenAI to
            build the search index.
          </li>
          <li>
            <strong>Deepgram</strong> receives your voice if you dictate. Without
            it, your browser&apos;s own speech service is used, which may send
            audio to the browser&apos;s maker. Groundly does not keep recordings.
          </li>
        </ul>
        <p>
          These companies may process data outside your country, under their own
          terms. If you add your own API key, your agreement with that provider
          applies. Some free plans, including Google&apos;s, allow the provider to
          use your content to improve its products.
        </p>
      </LegalSection>

      <LegalSection title="Who can see your documents">
        <p>
          Other users cannot. The database itself checks that every request only
          reaches your own data. The person who runs Groundly has technical access
          to the systems that store it, and uses that access only to keep the
          service working, fix problems or follow the law.
        </p>
        <p>
          No online service is perfectly secure. Please do not upload material
          you are not allowed to share with the companies above.
        </p>
      </LegalSection>

      <LegalSection title="Deleting your data">
        <ul>
          <li>
            <strong>A document or chat:</strong> delete it in the app. Deleting a
            document also removes its file and search index. Answers already
            written about it stay in your chats until you delete those.
          </li>
          <li>
            <strong>Everything:</strong> use the bin icon at the top of the
            workspace. It removes your Groundly documents, chats and saved keys.
          </li>
        </ul>
        <p>
          After you delete your account we keep a scrambled code made from your
          email and your free-usage count, so the free allowance cannot be
          claimed twice. Your sign-in record at Neon and short-term backups can
          remain after deletion. Contact us if you want the sign-in record
          removed too.
        </p>
      </LegalSection>

      <LegalSection title="Cookies">
        <p>
          We use cookies to keep you signed in, and your browser&apos;s storage to
          remember your theme and that you have seen the welcome screen. There are
          no advertising or tracking cookies.
        </p>
      </LegalSection>

      <LegalSection title="Changes and contact">
        <p>
          If this policy changes, the date at the top changes too. To ask about
          your data or request a copy, correction or removal,{' '}
          <LegalLink href={CONTACT_URL}>open an issue on GitHub</LegalLink>.
          Issues are public, so leave out personal details and document content.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
