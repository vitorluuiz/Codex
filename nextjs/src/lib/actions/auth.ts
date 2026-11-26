'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { ApiError, ApiNotConfiguredError, apiRequest } from '@/lib/api/client';
import {
  OAUTH_STATE_COOKIE,
  OAUTH_STATE_MAX_AGE,
  SESSION_COOKIE,
  persistSession,
} from '@/lib/cookies';
import { sanitizeRedirectPath } from '@/lib/safeRedirect';
import type { EmailVerificationPurpose, OAuthProvider, User } from '@/lib/types';

export interface AuthFormState {
  error: string | null;
  /** Preenchido apos signup bem-sucedido quando o email aguarda confirmacao. */
  pendingVerificationEmail?: string | null;
  /** Preenchido no login quando a conta existe mas ainda nao foi confirmada. */
  unverifiedEmail?: string | null;
}

export interface EmailVerificationActionResult {
  error: string | null;
  rejected?: boolean;
  purpose?: EmailVerificationPurpose | null;
  message?: string | null;
}

export interface ResendVerificationResult {
  error: string | null;
  message: string | null;
}

interface AuthResponse {
  token: string;
  expiresIn: number;
  user: User;
}

interface SignupResponse {
  requiresEmailVerification: boolean;
  email: string;
}

interface EmailVerificationAcceptResponse {
  purpose: EmailVerificationPurpose;
  token: string;
  expiresIn: number;
  user: User;
  redirectTo: string;
}

interface EmailVerificationRejectResponse {
  purpose: EmailVerificationPurpose;
  message: string;
}

function normalizeEmail(raw: FormDataEntryValue | null): string {
  return String(raw ?? '').trim().toLowerCase();
}

function describe(error: unknown): string {
  if (error instanceof ApiNotConfiguredError) {
    return 'A API de autenticação ainda não está configurada. Defina API_BASE_URL.';
  }
  if (error instanceof ApiError) {
    if (error.code === 'EMAIL_NOT_VERIFIED') {
      return 'Confirme seu email antes de entrar. Verifique sua caixa de entrada.';
    }
    if (error.code === 'RATE_LIMITED') {
      return 'Aguarde alguns instantes antes de solicitar um novo email de confirmação.';
    }
    if (error.code === 'VERIFICATION_TOKEN_EXPIRED') {
      return 'Este link de validação expirou. Solicite um novo email de confirmação.';
    }
    if (error.code === 'VERIFICATION_TOKEN_INVALID') {
      return 'Este link de validação é inválido ou já foi utilizado.';
    }
    if (error.status === 401) return 'Email ou senha incorretos.';
    if (error.status === 409) return 'Já existe uma conta com este email.';
    return error.message;
  }
  return 'Não foi possível concluir. Tente novamente.';
}

/** `POST /auth/login` */
export async function loginAction(
  _prev: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const redirectTo = sanitizeRedirectPath(String(formData.get('redirectTo') ?? ''), '/perfil');
  const email = normalizeEmail(formData.get('email'));
  try {
    const result = await apiRequest<AuthResponse>('/auth/login', {
      method: 'POST',
      withSession: false,
      body: {
        email,
        password: String(formData.get('password') ?? ''),
        rememberMe: formData.get('rememberMe') === 'on',
      },
    });
    await persistSession(result.token, result.expiresIn);
  } catch (error) {
    if (error instanceof ApiError && error.code === 'EMAIL_NOT_VERIFIED') {
      return {
        error: describe(error),
        unverifiedEmail: email,
      };
    }
    return { error: describe(error) };
  }
  redirect(redirectTo);
}

const PASSWORD_MIN_LENGTH = 12;
const PASSWORD_MAX_LENGTH = 32;
const PASSWORD_POLICY_MESSAGE =
  'A senha deve ter entre 12 e 32 caracteres, contendo pelo menos uma letra minúscula e uma letra maiúscula.';

function isValidSignupPassword(password: string): boolean {
  return (
    password.length >= PASSWORD_MIN_LENGTH &&
    password.length <= PASSWORD_MAX_LENGTH &&
    /\p{Ll}/u.test(password) &&
    /\p{Lu}/u.test(password)
  );
}

/** `POST /auth/signup` */
export async function signupAction(
  _prev: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const redirectTo = sanitizeRedirectPath(String(formData.get('redirectTo') ?? ''), '/perfil');
  const email = normalizeEmail(formData.get('email'));
  const password = String(formData.get('password') ?? '');

  if (!isValidSignupPassword(password)) {
    return { error: PASSWORD_POLICY_MESSAGE };
  }

  try {
    const result = await apiRequest<SignupResponse>('/auth/signup', {
      method: 'POST',
      withSession: false,
      body: {
        name: String(formData.get('name') ?? '').trim(),
        email,
        password,
        redirectTo,
      },
    });
    return {
      error: null,
      pendingVerificationEmail: result.email,
    };
  } catch (error) {
    return { error: describe(error) };
  }
}

/** `POST /auth/email-verification/resend` */
export async function resendVerificationEmailAction(
  rawEmail: string,
): Promise<ResendVerificationResult> {
  const email = rawEmail.trim().toLowerCase();
  try {
    const result = await apiRequest<{ message: string }>('/auth/email-verification/resend', {
      method: 'POST',
      withSession: false,
      body: { email },
    });
    return { error: null, message: result.message };
  } catch (error) {
    return { error: describe(error), message: null };
  }
}

/** `POST /auth/email-verification/accept` */
export async function acceptEmailVerificationAction(
  token: string,
): Promise<EmailVerificationActionResult> {
  let targetPath = '/perfil';
  try {
    const result = await apiRequest<EmailVerificationAcceptResponse>(
      '/auth/email-verification/accept',
      {
        method: 'POST',
        withSession: false,
        body: { token },
      },
    );
    await persistSession(result.token, result.expiresIn);
    targetPath = sanitizeRedirectPath(result.redirectTo, '/perfil');
  } catch (error) {
    return { error: describe(error) };
  }
  redirect(targetPath);
}

/** `POST /auth/email-verification/reject` */
export async function rejectEmailVerificationAction(
  token: string,
): Promise<EmailVerificationActionResult> {
  try {
    const result = await apiRequest<EmailVerificationRejectResponse>(
      '/auth/email-verification/reject',
      {
        method: 'POST',
        withSession: false,
        body: { token },
      },
    );
    return {
      error: null,
      rejected: true,
      purpose: result.purpose,
      message: result.message,
    };
  } catch (error) {
    return { error: describe(error) };
  }
}

/**
 * `POST /auth/logout`
 *
 * O cookie é apagado mesmo se a API falhar: deixar a pessoa presa numa sessão
 * que ela mandou encerrar é pior que uma sessão órfã no servidor, que expira
 * sozinha.
 */
export async function logoutAction() {
  try {
    await apiRequest('/auth/logout', { method: 'POST' });
  } catch {
    /* segue para limpar o cookie de qualquer forma */
  }
  const store = await cookies();
  store.delete(SESSION_COOKIE);
  redirect('/');
}

/**
 * `POST /auth/oauth/{provider}/authorize` — devolve a URL de consentimento.
 *
 * O `state` volta junto e é guardado num cookie: o callback só aceita o fluxo se o valor da
 * query bater com ele. Redireciona para fora do site em caso de sucesso, então o único
 * retorno possível é o de erro.
 */
export async function startOAuthAction(
  _prev: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const provider = String(formData.get('provider') ?? '') as OAuthProvider;
  const redirectTo = sanitizeRedirectPath(String(formData.get('redirectTo') ?? ''), '/perfil');

  let authorizeUrl: string;
  try {
    const result = await apiRequest<{ authorizeUrl: string; state: string }>(
      `/auth/oauth/${provider}/authorize`,
      { method: 'POST', withSession: false, body: { redirectTo } },
    );
    authorizeUrl = result.authorizeUrl;

    const store = await cookies();
    store.set(OAUTH_STATE_COOKIE, result.state, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: OAUTH_STATE_MAX_AGE,
    });
  } catch (error) {
    if (error instanceof ApiError && error.code === 'OAUTH_PROVIDER_NOT_CONFIGURED') {
      return { error: 'Este provedor ainda não está disponível. Entre com email e senha.' };
    }
    return { error: 'Não foi possível iniciar o login com este provedor.' };
  }
  redirect(authorizeUrl);
}
