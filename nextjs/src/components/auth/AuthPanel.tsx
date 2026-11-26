'use client';

import Link from 'next/link';
import { useActionState, useState, useTransition } from 'react';
import { useFormStatus } from 'react-dom';

import { Button, Checkbox, Input } from '@/components/ds';
import { formatRoomCode } from '@/components/join/RoomCodeInput';
import {
  loginAction,
  resendVerificationEmailAction,
  signupAction,
  startOAuthAction,
  type AuthFormState,
} from '@/lib/actions/auth';
import { cx } from '@/lib/cx';
import { extractRoomCodeFromRedirect } from '@/lib/safeRedirect';
import { PROVIDERS } from './ProviderIcons';
import styles from './AuthPanel.module.css';

type Mode = 'login' | 'signup';

const INITIAL_STATE: AuthFormState = { error: null };

function SubmitButton({ children, disabled }: { children: string; disabled: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="lg" block disabled={disabled || pending} className={styles.submit}>
      {pending ? 'Aguarde…' : children}
    </Button>
  );
}

/**
 * Um `<form>` com tres botoes de submit, e nao tres `onClick`: assim a falha do provedor tem
 * onde aparecer. Antes o retorno da action era descartado e um provedor fora do ar virava um
 * clique morto.
 */
function ProviderButtons() {
  const { pending } = useFormStatus();

  return (
    <>
      {PROVIDERS.map(({ id, label, Mark }) => (
        <button
          key={id}
          type="submit"
          name="provider"
          value={id}
          className={styles.provider}
          disabled={pending}
        >
          <Mark />
          Continuar com {label}
        </button>
      ))}
    </>
  );
}

function Providers({
  mode,
  initialError,
  redirectTo,
}: {
  mode: Mode;
  initialError: string | null;
  redirectTo: string;
}) {
  const [state, formAction] = useActionState(startOAuthAction, { error: initialError });

  return (
    <>
      {state.error && <p className={styles.formError}>{state.error}</p>}
      <form
        action={formAction}
        className={cx(styles.providers, mode === 'signup' && styles.providersTight)}
      >
        <input type="hidden" name="redirectTo" value={redirectTo} />
        <ProviderButtons />
      </form>
    </>
  );
}

function Divider({ label, tight }: { label: string; tight?: boolean }) {
  return (
    <div className={cx(styles.divider, tight && styles.dividerTight)}>
      <span className={styles.dividerLine} />
      <span className={styles.dividerLabel}>{label}</span>
      <span className={styles.dividerLine} />
    </div>
  );
}

function ResendVerificationControl({ email }: { email: string }) {
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{ error: string | null; message: string | null }>({
    error: null,
    message: null,
  });

  function handleResend() {
    startTransition(async () => {
      const result = await resendVerificationEmailAction(email);
      setFeedback(result);
    });
  }

  return (
    <div className={styles.resendBlock}>
      <Button
        type="button"
        variant="secondary"
        size="md"
        block
        disabled={pending}
        onClick={handleResend}
      >
        {pending ? 'Reenviando…' : 'Reenviar email de confirmação'}
      </Button>
      {feedback.error && <p className={styles.formError}>{feedback.error}</p>}
      {feedback.message && <p className={styles.formSuccess}>{feedback.message}</p>}
    </div>
  );
}

function LoginForm({ redirectTo }: { redirectTo: string }) {
  const [state, formAction] = useActionState(loginAction, INITIAL_STATE);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);

  return (
    <>
      <h1 className={styles.title}>Bem-vindo de volta!</h1>
      <p className={styles.lead}>Entre para continuar sua sequência de estudos.</p>

      {state.error && (
        <div className={styles.formError}>
          <p className={styles.formErrorText}>{state.error}</p>
          {state.unverifiedEmail && <ResendVerificationControl email={state.unverifiedEmail} />}
        </div>
      )}

      <form action={formAction} className={styles.fields}>
        <input type="hidden" name="redirectTo" value={redirectTo} />
        <Input
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="voce@exemplo.com"
          value={email}
          onChange={(event) => setEmail(event.target.value.toLowerCase())}
        />
        <Input
          label="Senha"
          name="password"
          type="password"
          autoComplete="current-password"
          placeholder="••••••••"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <input type="hidden" name="rememberMe" value={rememberMe ? 'on' : 'off'} />

        <div className={styles.row}>
          <Checkbox label="Lembrar de mim" checked={rememberMe} onChange={setRememberMe} />
          <Link href="/recuperar-senha" className={styles.forgot}>
            Esqueceu a senha?
          </Link>
        </div>

        <SubmitButton disabled={!email.trim() || !password.trim()}>Entrar</SubmitButton>
      </form>
    </>
  );
}

function SignupForm({
  redirectTo,
  onGoToLogin,
}: {
  redirectTo: string;
  onGoToLogin: () => void;
}) {
  const [state, formAction] = useActionState(signupAction, INITIAL_STATE);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [emailConfirm, setEmailConfirm] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');

  if (state.pendingVerificationEmail) {
    return (
      <div className={styles.verificationBox} role="status">
        <h1 className={styles.title}>Confirme seu email</h1>
        <p className={styles.lead}>
          Enviamos um link de confirmação para <strong>{state.pendingVerificationEmail}</strong>.
        </p>
        <p className={styles.verificationCopy}>
          Abra a mensagem na sua caixa de entrada (ou spam) e acesse o link para aceitar e ativar a
          sua conta no Codex. Caso não reconheça este cadastro, também é possível recusar pela mesma
          tela.
        </p>

        <ResendVerificationControl email={state.pendingVerificationEmail} />

        <Button
          type="button"
          variant="ghost"
          size="md"
          block
          onClick={onGoToLogin}
          className={styles.backToLogin}
        >
          Ir para a tela de login
        </Button>
      </div>
    );
  }

  const normalizedEmail = email.trim().toLowerCase();
  const normalizedConfirm = emailConfirm.trim().toLowerCase();
  const emailMismatch = normalizedConfirm.length > 0 && normalizedEmail !== normalizedConfirm;
  const hasMinMaxLength = password.length >= 12 && password.length <= 32;
  const hasLowercase = /\p{Ll}/u.test(password);
  const hasUppercase = /\p{Lu}/u.test(password);
  const passwordValid = hasMinMaxLength && hasLowercase && hasUppercase;
  const passwordInvalidWhileTyping = password.length > 0 && !passwordValid;
  const passwordMismatch = passwordConfirm.length > 0 && password !== passwordConfirm;
  const disabled =
    !name.trim() ||
    !normalizedEmail ||
    !passwordValid ||
    !normalizedConfirm ||
    !passwordConfirm ||
    emailMismatch ||
    passwordMismatch;

  return (
    <>
      <h1 className={styles.title}>Crie sua conta</h1>
      <p className={cx(styles.lead, styles.leadTight)}>Comece sua sequência de estudos hoje.</p>

      {state.error && <p className={styles.formError}>{state.error}</p>}

      <form action={formAction} className={cx(styles.fields, styles.fieldsTight)}>
        <input type="hidden" name="redirectTo" value={redirectTo} />
        <Input
          label="Nome completo"
          name="name"
          autoComplete="name"
          placeholder="Seu nome"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <Input
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="voce@exemplo.com"
          value={email}
          onChange={(event) => setEmail(event.target.value.toLowerCase())}
        />
        <Input
          label="Confirmar email"
          type="email"
          placeholder="voce@exemplo.com"
          value={emailConfirm}
          onChange={(event) => setEmailConfirm(event.target.value.toLowerCase())}
          error={emailMismatch ? 'Os emails não coincidem' : null}
        />
        <Input
          label="Senha"
          name="password"
          type="password"
          autoComplete="new-password"
          placeholder="Crie uma senha"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          error={
            passwordInvalidWhileTyping
              ? 'A senha não atende a todos os requisitos abaixo'
              : null
          }
        />
        <ul className={styles.passwordRules} aria-label="Requisitos da senha">
          <li
            className={cx(
              styles.passwordRule,
              password.length > 0 && (hasMinMaxLength ? styles.passwordRuleMet : styles.passwordRuleUnmet),
            )}
          >
            Entre 12 e 32 caracteres
          </li>
          <li
            className={cx(
              styles.passwordRule,
              password.length > 0 && (hasLowercase ? styles.passwordRuleMet : styles.passwordRuleUnmet),
            )}
          >
            Pelo menos uma letra minúscula
          </li>
          <li
            className={cx(
              styles.passwordRule,
              password.length > 0 && (hasUppercase ? styles.passwordRuleMet : styles.passwordRuleUnmet),
            )}
          >
            Pelo menos uma letra maiúscula
          </li>
        </ul>
        <Input
          label="Confirmar senha"
          type="password"
          autoComplete="new-password"
          placeholder="Repita a senha"
          value={passwordConfirm}
          onChange={(event) => setPasswordConfirm(event.target.value)}
          error={passwordMismatch ? 'As senhas não coincidem' : null}
        />

        <SubmitButton disabled={disabled}>Criar conta</SubmitButton>
      </form>
    </>
  );
}

export function AuthPanel({
  initialMode,
  initialError = null,
  redirectTo = '/perfil',
}: {
  initialMode: Mode;
  /** Erro trazido de volta pelo callback do provedor (`/entrar?erro=oauth`). */
  initialError?: string | null;
  /** Caminho interno seguro para onde voltar após autenticar. */
  redirectTo?: string;
}) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const isLogin = mode === 'login';
  const returningRoomCode = extractRoomCodeFromRedirect(redirectTo);

  return (
    <div>
      {returningRoomCode && (
        <div className={styles.roomReturnBanner} role="status">
          Após entrar, você voltará automaticamente para a{' '}
          <strong>Sala {formatRoomCode(returningRoomCode)}</strong>.
        </div>
      )}

      <div className={styles.tabs} role="tablist" aria-label="Entrar ou criar conta">
        <button
          type="button"
          role="tab"
          aria-selected={isLogin}
          className={cx(styles.tab, isLogin && styles.tabActive)}
          onClick={() => setMode('login')}
        >
          Entrar
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={!isLogin}
          className={cx(styles.tab, !isLogin && styles.tabActive)}
          onClick={() => setMode('signup')}
        >
          Criar conta
        </button>
      </div>

      {isLogin ? (
        <LoginForm redirectTo={redirectTo} />
      ) : (
        <SignupForm redirectTo={redirectTo} onGoToLogin={() => setMode('login')} />
      )}

      <Divider label={isLogin ? 'ou continue com' : 'ou cadastre-se com'} tight={!isLogin} />
      <Providers mode={mode} initialError={initialError} redirectTo={redirectTo} />

      <p className={cx(styles.footNote, !isLogin && styles.footNoteTight)}>
        {isLogin ? (
          <>
            Não tem uma conta?{' '}
            <button type="button" className={styles.linkButton} onClick={() => setMode('signup')}>
              Crie uma agora
            </button>
          </>
        ) : (
          <>
            Já tem uma conta?{' '}
            <button type="button" className={styles.linkButton} onClick={() => setMode('login')}>
              Entrar
            </button>
          </>
        )}
      </p>
    </div>
  );
}
