import type { Metadata } from 'next';
import Link from 'next/link';

import { EmailVerificationPanel } from '@/components/auth/EmailVerificationPanel';
import { ImageSlot } from '@/components/media/ImageSlot';
import { apiRequest } from '@/lib/api/client';
import type { EmailVerificationInspect } from '@/lib/types';
import styles from '../entrar/page.module.css';

export const metadata: Metadata = {
  title: 'Confirmar email',
};

interface PageProps {
  searchParams: Promise<{ token?: string }>;
}

const INVALID_INSPECTION: EmailVerificationInspect = {
  status: 'invalid',
  purpose: null,
  email: null,
  userName: null,
  expiresAt: null,
};

export default async function VerifyEmailPage({ searchParams }: PageProps) {
  const { token } = await searchParams;
  const trimmedToken = token?.trim() ?? '';

  let inspection = INVALID_INSPECTION;
  if (trimmedToken) {
    try {
      inspection = await apiRequest<EmailVerificationInspect>('/auth/email-verification/inspect', {
        method: 'POST',
        withSession: false,
        body: { token: trimmedToken },
      });
    } catch {
      inspection = INVALID_INSPECTION;
    }
  }

  return (
    <main className={styles.page}>
      <aside className={styles.aside}>
        <Link href="/" className={styles.brand}>
          Codex
        </Link>
        <div>
          <ImageSlot
            placeholder="Ilustração: envelope, escudo de segurança, confirmação"
            onDark
            width={520}
            height={260}
            className={styles.asideArt}
          />
          <h1 className={styles.asideTitle}>Segurança em primeiro lugar.</h1>
          <p className={styles.asideLead}>
            Confirmamos a posse do seu email para garantir que apenas você controle o acesso à sua
            conta no Codex.
          </p>
        </div>
        <div />
      </aside>

      <div className={styles.formColumn}>
        <div className={styles.formShell}>
          <EmailVerificationPanel token={trimmedToken || null} inspection={inspection} />
        </div>
      </div>
    </main>
  );
}
