'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Loader2, LogOut } from 'lucide-react';
import { toast } from 'sonner';
import { LEGAL_PATHS } from '@/components/legal/legal-page';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface AccountPanelProps {
  email: string;
  onLogout: () => void;
  onDeleteAccount: () => Promise<void>;
}

const CONFIRM_WORD = 'DELETE';

/** Sign out, and delete the account once DELETE has been typed. */
export function AccountPanel({ email, onLogout, onDeleteAccount }: AccountPanelProps) {
  const [typed, setTyped] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);

  async function handleDelete() {
    setIsDeleting(true);
    try {
      await onDeleteAccount();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Your account could not be deleted. Try again.');
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <div>
      <p className="mb-4 text-sm text-muted-foreground">Signed in as {email}.</p>
      <Button
        type="button"
        variant="outline"
        onClick={onLogout}
        className="h-11 gap-2 rounded-[10px] border-line2 bg-card px-3.5 text-sm font-medium sm:h-10"
      >
        <LogOut aria-hidden="true" className="size-4" />
        Sign out
      </Button>

      <div className="mt-5 rounded-[14px] border border-destructive/35 p-4">
        <h4 className="mb-1 text-[15px] font-semibold text-destructive">Delete account</h4>
        <p className="mb-3 text-sm text-muted-foreground">
          This deletes your account, every document, version, chat and saved key, for good. It can&apos;t be undone.
        </p>
        <label htmlFor="delete-confirm" className="mb-1.5 block text-[13px] text-muted-foreground">
          Type {CONFIRM_WORD} to confirm
        </label>
        <div className="flex flex-wrap gap-2">
          <Input
            id="delete-confirm"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            className="h-11 w-40 rounded-[10px] border-line2 bg-background px-3 text-base sm:h-10"
          />
          <Button
            type="button"
            variant="destructive"
            disabled={typed !== CONFIRM_WORD || isDeleting}
            onClick={() => void handleDelete()}
            className="h-11 rounded-[10px] px-4 text-sm font-medium sm:h-10"
          >
            {isDeleting && <Loader2 aria-hidden="true" className="mr-1.5 size-4 animate-spin motion-reduce:animate-none" />}
            Delete everything
          </Button>
        </div>
      </div>

      <p className="mt-5 flex gap-4 text-[13px] text-faint">
        <Link href={LEGAL_PATHS.PRIVACY} className="underline-offset-2 hover:underline">Privacy</Link>
        <Link href={LEGAL_PATHS.TERMS} className="underline-offset-2 hover:underline">Terms</Link>
      </p>
    </div>
  );
}
