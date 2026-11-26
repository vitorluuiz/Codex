'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';

import { Button } from '@/components/ds';
import {
  acceptEmailVerificationAction,
  rejectEmailVerificationAction,
  resendVerificationEmailAction,
} from '@/lib/actions/auth';
import type { EmailVerificationInspect } from '@/lib/types';
import styles from './EmailVerificationPanel.module.css';

interface EmailVerificationPanelProps {
  token: string | null;
  inspection: EmailVerificationInspect;
}

export function EmailVerificationPanel({ token, inspection }: EmailVerificationPanelProps) {
  const [pendingAction, setPendingAction] = useState<'accept' | 'reject' | 'resend' | null>(null);
  const [, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [rejectedMessage, setRejectedMessage] = useState<string | null>(null);
  const [resendMessage, setResendMessage] = useState<string | null>(null);

  const isEmailChange = inspection.purpose === 'email_change';

  function handleAccept() {
    if (!token) return;
    setError(null);
    setPendingAction('accept');
    startTransition(async () => {
      const result = await acceptEmailVerificationAction(token);
      if (result?.error) {
        setError(result.error);
        setPendingAction(null);
      }
    });
  }

  function handleReject() {
    if (!token) return;
    setError(null);
    setPendingAction('reject');
    startTransition(async () => {
      const result = await rejectEmailVerificationAction(token);
      if (result.error) {
        setError(result.error);
      } else if (result.rejected) {
        setRejectedMessage(
          result.message ??
            (isEmailChange
              ? 'Alteração de email recusada. O email atual da conta foi mantido.'
              : 'Validação recusada. A conta pendente foi removida.'),
        );
      }
      setPendingAction(null);
    });
  }

  function handleResend() {
    if (!inspection.email) return;
    setError(null);
    setResendMessage(null);
    setPendingAction('resend');
    startTransition(async () => {
      const result = await resendVerificationEmailAction(inspection.email!);
      if (result.error) {
        setError(result.error);
      } else {
        setResendMessage(result.message);
      }
      setPendingAction(null);
    });
  }

  if (rejectedMessage) {
    return (
      <div className={styles.panel} role="status">
        <span className={styles.badgeNeutral}>Solicitação recusada</span>
        <h1 className={styles.title}>
          {isEmailChange ? 'Alteração cancelada' : 'Cadastro cancelado'}
        </h1>
        <p className={styles.lead}>{rejectedMessage}</p>
        <p className={styles.note}>
          Nenhuma ação adicional é necessária. Você pode fechar esta página com segurança.
        </p>
        <Link href="/entrar" className={styles.linkAction}>
          Voltar para a página inicial de acesso
        </Link>
      </div>
    );
  }

  if (inspection.status === 'valid' && token) {
    return (
      <div className={styles.panel}>
        <span className={styles.badgeInfo}>Confirmação de email</span>
        <h1 className={styles.title}>
          {isEmailChange ? 'Confirmar alteração de email' : 'Confirmar criação de conta'}
        </h1>

        <p className={styles.lead}>
          {isEmailChange ? (
            <>
              O endereço <strong>{inspection.email}</strong> foi solicitado como novo email da conta
              de <strong>{inspection.userName}</strong> no Codex.
            </>
          ) : (
            <>
              O endereço <strong>{inspection.email}</strong> está sendo usado para criar uma conta
              no Codex em nome de <strong>{inspection.userName}</strong>.
            </>
          )}
        </p>

        <p className={styles.note}>
          {isEmailChange
            ? 'Aceite para concluir a troca de email ou recuse caso não tenha solicitado esta alteração.'
            : 'Aceite para validar o email e ativar a conta automaticamente, ou recuse caso você não tenha feito este cadastro.'}
        </p>

        {error && <p className={styles.error}>{error}</p>}

        <div className={styles.actions}>
          <Button
            type="button"
            size="lg"
            block
            disabled={pendingAction !== null}
            onClick={handleAccept}
          >
            {pendingAction === 'accept'
              ? 'Validando…'
              : isEmailChange
                ? 'Aceitar novo email'
                : 'Aceitar e validar conta'}
          </Button>

          <Button
            type="button"
            variant="danger"
            size="lg"
            block
            disabled={pendingAction !== null}
            onClick={handleReject}
          >
            {pendingAction === 'reject'
              ? 'Recusando…'
              : isEmailChange
                ? 'Recusar alteração'
                : 'Recusar — não fui eu'}
          </Button>
        </div>
      </div>
    );
  }

  if (inspection.status === 'already_accepted') {
    return (
      <div className={styles.panel} role="status">
        <span className={styles.badgeSuccess}>Email já validado</span>
        <h1 className={styles.title}>Esta conta já foi confirmada</h1>
        <p className={styles.lead}>
          O endereço <strong>{inspection.email}</strong> já teve a validação concluída anteriormente.
        </p>
        <Link href="/entrar" className={styles.linkAction}>
          Ir para o login
        </Link>
      </div>
    );
  }

  if (inspection.status === 'already_rejected') {
    return (
      <div className={styles.panel} role="status">
        <span className={styles.badgeNeutral}>Solicitação recusada</span>
        <h1 className={styles.title}>Este link já foi recusado</h1>
        <p className={styles.lead}>
          A solicitação de validação para este endereço já foi cancelada anteriormente.
        </p>
        <Link href="/entrar" className={styles.linkAction}>
          Voltar para o login
        </Link>
      </div>
    );
  }

  if (inspection.status === 'expired') {
    return (
      <div className={styles.panel} role="status">
        <span className={styles.badgeDanger}>Link expirado</span>
        <h1 className={styles.title}>Este link de confirmação expirou</h1>
        <p className={styles.lead}>
          Por segurança, os links de validação têm prazo limitado.
          {inspection.email && !isEmailChange
            ? ` Você pode solicitar um novo link para ${inspection.email}.`
            : ' Solicite uma nova confirmação pelo seu perfil ou tela de cadastro.'}
        </p>

        {error && <p className={styles.error}>{error}</p>}
        {resendMessage && <p className={styles.success}>{resendMessage}</p>}

        {inspection.email && !isEmailChange && (
          <Button
            type="button"
            size="lg"
            block
            disabled={pendingAction !== null}
            onClick={handleResend}
          >
            {pendingAction === 'resend' ? 'Reenviando…' : 'Enviar novo link de confirmação'}
          </Button>
        )}

        <Link href="/entrar" className={styles.linkAction}>
          Voltar para o login
        </Link>
      </div>
    );
  }

  return (
    <div className={styles.panel} role="status">
      <span className={styles.badgeDanger}>Link inválido</span>
      <h1 className={styles.title}>Não foi possível validar este link</h1>
      <p className={styles.lead}>
        O link de confirmação está incompleto, inválido ou já foi substituído por um envio mais
        recente.
      </p>
      <Link href="/entrar" className={styles.linkAction}>
        Voltar para o login
      </Link>
    </div>
  );
}
