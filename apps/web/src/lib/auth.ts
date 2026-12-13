import type { AuthError, User } from '@supabase/supabase-js';
import { getSupabase, setRememberSession } from './supabase';
import type {
  AccountUpdateRequest,
  UserProfile,
} from '../types';

function getAppUrl(): string {
  if (typeof window === 'undefined') {
    throw new Error('Authentication redirects require a browser environment.');
  }

  return window.location.origin;
}

const PASSWORD_MIN_LENGTH = 12;

export interface AuthResult {
  user: User | null;
  message: string;
  requiresVerification?: boolean;
}

export interface PasswordValidation {
  valid: boolean;
  errors: string[];
  score: number;
}

export interface SignUpInput {
  fullName: string;
  email: string;
  password: string;
  confirmPassword: string;
}

export interface SignInInput {
  email: string;
  password: string;
  rememberMe?: boolean;
}

export interface ResetPasswordInput {
  password: string;
  confirmPassword: string;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

function authMessage(error: AuthError): string {
  const message = error.message.toLowerCase();

  if (
    message.includes('invalid login credentials') ||
    message.includes('invalid credentials')
  ) {
    return 'The email address or password is incorrect.';
  }

  if (message.includes('email not confirmed')) {
    return 'Please verify your email address before signing in.';
  }

  if (
    message.includes('user already registered') ||
    message.includes('already been registered')
  ) {
    return 'An account with this email already exists. Try signing in instead.';
  }

  if (message.includes('password should be')) {
    return 'Your password does not meet the security requirements.';
  }

  if (message.includes('rate limit')) {
    return 'Too many attempts. Please wait a few minutes and try again.';
  }

  if (message.includes('expired')) {
    return 'This authentication link has expired. Request a new one.';
  }

  if (message.includes('network')) {
    return 'A network error occurred. Check your connection and try again.';
  }

  return error.message;
}

export function validatePassword(password: string): PasswordValidation {
  const errors: string[] = [];

  if (password.length < PASSWORD_MIN_LENGTH) {
    errors.push(`Use at least ${PASSWORD_MIN_LENGTH} characters.`);
  }

  if (!/[a-z]/.test(password)) {
    errors.push('Include at least one lowercase letter.');
  }

  if (!/[A-Z]/.test(password)) {
    errors.push('Include at least one uppercase letter.');
  }

  if (!/[0-9]/.test(password)) {
    errors.push('Include at least one number.');
  }

  if (!/[^A-Za-z0-9]/.test(password)) {
    errors.push('Include at least one special character.');
  }

  let score = 0;

  if (password.length >= 12) score += 1;
  if (password.length >= 16) score += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1;
  if (/[0-9]/.test(password)) score += 1;
  if (/[^A-Za-z0-9]/.test(password)) score += 1;

  return {
    valid: errors.length === 0,
    errors,
    score,
  };
}

function validateEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function validateFullName(name: string): boolean {
  const normalized = normalizeName(name);

  return normalized.length >= 2 && normalized.length <= 80;
}

function validateMatchingPasswords(
  password: string,
  confirmPassword: string,
): void {
  if (password !== confirmPassword) {
    throw new Error('Your passwords do not match.');
  }

  const validation = validatePassword(password);

  if (!validation.valid) {
    throw new Error(validation.errors.join(' '));
  }
}

/**
 * Register a new account using email and password.
 *
 * Supabase handles password hashing and verification-token delivery.
 * Email confirmation must be enabled in the Supabase project settings.
 */
export async function signUp(
  input: SignUpInput,
): Promise<AuthResult> {
  const fullName = normalizeName(input.fullName);
  const email = normalizeEmail(input.email);

  if (!validateFullName(fullName)) {
    throw new Error('Enter a valid full name between 2 and 80 characters.');
  }

  if (!validateEmail(email)) {
    throw new Error('Enter a valid email address.');
  }

  validateMatchingPasswords(input.password, input.confirmPassword);

  // Keep newly created sessions temporary until the user opts in at sign-in.
  setRememberSession(false);

  const supabase = getSupabase();

  const { data, error } = await supabase.auth.signUp({
    email,
    password: input.password,
    options: {
      emailRedirectTo: `${getAppUrl()}/auth/callback?next=/studio`,
      data: {
        full_name: fullName,
        display_name: fullName,
        onboarding_completed: false,
      },
    },
  });

  if (error) {
    throw new Error(authMessage(error));
  }

  return {
    user: data.user,
    requiresVerification: !data.session,
    message: data.session
      ? 'Your account has been created.'
      : 'Your account has been created. Check your email to verify your address.',
  };
}

/**
 * Sign in with an email address and password.
 */
export async function signIn(
  input: SignInInput,
): Promise<AuthResult> {
  const email = normalizeEmail(input.email);

  if (!validateEmail(email)) {
    throw new Error('Enter a valid email address.');
  }

  if (!input.password) {
    throw new Error('Enter your password.');
  }

  setRememberSession(input.rememberMe === true);

  const supabase = getSupabase();

  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password: input.password,
  });

  if (error) {
    throw new Error(authMessage(error));
  }

  if (!data.user) {
    throw new Error('Authentication completed without a user account.');
  }

  return {
    user: data.user,
    message: 'You are now signed in.',
  };
}

/**
 * Begin Google OAuth.
 *
 * Configure Google as an OAuth provider in Supabase and register the
 * Supabase callback URL in the Google Cloud OAuth client.
 */
export async function signInWithGoogle(rememberMe = false): Promise<void> {
  setRememberSession(rememberMe);

  const supabase = getSupabase();

  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: `${getAppUrl()}/auth/callback?next=/studio`,
      queryParams: {
        access_type: 'offline',
        prompt: 'consent',
      },
    },
  });

  if (error) {
    throw new Error(authMessage(error));
  }
}

/**
 * Resend the email verification link.
 */
export async function resendVerificationEmail(
  email: string,
): Promise<void> {
  const normalizedEmail = normalizeEmail(email);

  if (!validateEmail(normalizedEmail)) {
    throw new Error('Enter a valid email address.');
  }

  const supabase = getSupabase();

  const { error } = await supabase.auth.resend({
    type: 'signup',
    email: normalizedEmail,
    options: {
      emailRedirectTo: `${getAppUrl()}/auth/callback?next=/studio`,
    },
  });

  if (error) {
    throw new Error(authMessage(error));
  }
}

/**
 * Send a password-recovery email.
 *
 * The recovery URL is handled by the dedicated reset-password route.
 */
export async function requestPasswordReset(
  email: string,
): Promise<void> {
  const normalizedEmail = normalizeEmail(email);

  if (!validateEmail(normalizedEmail)) {
    throw new Error('Enter a valid email address.');
  }

  const supabase = getSupabase();

  const { error } = await supabase.auth.resetPasswordForEmail(
    normalizedEmail,
    {
      redirectTo: `${getAppUrl()}/reset-password`,
    },
  );

  if (error) {
    throw new Error(authMessage(error));
  }
}

/**
 * Update the password during a valid recovery session.
 */
export async function resetPassword(
  input: ResetPasswordInput,
): Promise<void> {
  validateMatchingPasswords(input.password, input.confirmPassword);

  const supabase = getSupabase();

  const { data: sessionData, error: sessionError } =
    await supabase.auth.getSession();

  if (sessionError || !sessionData.session) {
    throw new Error(
      'Your password recovery session is invalid or expired. Request a new recovery email.',
    );
  }

  const { error } = await supabase.auth.updateUser({
    password: input.password,
  });

  if (error) {
    throw new Error(authMessage(error));
  }
}

/**
 * Update the authenticated user's profile metadata.
 *
 * This updates Supabase Auth metadata. A separate profiles table
 * should be maintained by a database trigger and RLS policies.
 */
export async function updateAccount(
  input: AccountUpdateRequest,
): Promise<User> {
  const updates: Record<string, string> = {};

  if (input.fullName !== undefined) {
    const fullName = normalizeName(input.fullName);

    if (!validateFullName(fullName)) {
      throw new Error('Enter a valid full name.');
    }

    updates.full_name = fullName;
    updates.display_name = fullName;
  }

  if (input.avatarUrl !== undefined) {
    const avatarUrl = input.avatarUrl.trim();

    if (avatarUrl && !/^https:\/\//i.test(avatarUrl)) {
      throw new Error('Profile images must use a secure HTTPS URL.');
    }

    updates.avatar_url = avatarUrl;
  }

  if (Object.keys(updates).length === 0) {
    throw new Error('There are no account changes to save.');
  }

  const supabase = getSupabase();

  const { data, error } = await supabase.auth.updateUser({
    data: updates,
  });

  if (error) {
    throw new Error(authMessage(error));
  }

  if (!data.user) {
    throw new Error('The account update did not return a user.');
  }

  return data.user;
}

/**
 * Change the password for an existing authenticated account.
 *
 * Reauthentication is performed with the current password before
 * updating it. This prevents a stale session alone from being
 * sufficient to change the password.
 */
export async function changePassword(
  currentPassword: string,
  newPassword: string,
  confirmPassword: string,
): Promise<void> {
  if (!currentPassword) {
    throw new Error('Enter your current password.');
  }

  validateMatchingPasswords(newPassword, confirmPassword);

  const supabase = getSupabase();

  const { data: userData, error: userError } =
    await supabase.auth.getUser();

  if (userError || !userData.user?.email) {
    throw new Error('Your session has expired. Please sign in again.');
  }

  const { error: reauthError } =
    await supabase.auth.signInWithPassword({
      email: userData.user.email,
      password: currentPassword,
    });

  if (reauthError) {
    throw new Error('Your current password is incorrect.');
  }

  const { error } = await supabase.auth.updateUser({
    password: newPassword,
  });

  if (error) {
    throw new Error(authMessage(error));
  }
}

/**
 * Sign out from the current session.
 */
export async function signOut(): Promise<void> {
  const supabase = getSupabase();

  const { error } = await supabase.auth.signOut({
    scope: 'local',
  });

  if (error) {
    throw new Error(authMessage(error));
  }
}

/**
 * Retrieve the authenticated user's account information.
 */
export async function getAccountProfile(): Promise<UserProfile | null> {
  const supabase = getSupabase();

  const { data, error } = await supabase.auth.getUser();

  if (error) {
    throw new Error(authMessage(error));
  }

  if (!data.user) {
    return null;
  }

  const user = data.user;

  return {
    id: user.id,
    email: user.email ?? '',
    fullName:
      user.user_metadata?.full_name ??
      user.user_metadata?.display_name ??
      user.email?.split('@')[0] ??
      'Kims Bot User',
    avatarUrl: user.user_metadata?.avatar_url ?? undefined,
    createdAt: user.created_at,
    updatedAt: user.updated_at,
  };
}

/**
 * Verify that the current account has a confirmed email address.
 */
export function isEmailVerified(user: User | null): boolean {
  return Boolean(user?.email_confirmed_at);
}

/**
 * Subscribe to Supabase authentication events.
 *
 * The returned unsubscribe method should be called when the
 * component or application provider is unmounted.
 */
export function subscribeToAuthChanges(
  callback: (user: User | null) => void,
): () => void {
  const supabase = getSupabase();

  const {
    data: { subscription },
  } = supabase.auth.onAuthStateChange((_event, session) => {
    callback(session?.user ?? null);
  });

  return () => subscription.unsubscribe();
}
