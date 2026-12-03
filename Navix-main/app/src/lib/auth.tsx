import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { unregisterPush } from "./push";
import { PASSWORD_RULE } from "./checks";
import { BUCKET } from "./providers";
import { supabase } from "./supabase";
import type { Profile, Role } from "./types";

interface AuthState {
  session: Session | null;
  profile: Profile | null;
  loading: boolean;
  refreshProfile: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<string | null>;
  signUp: (input: { email: string; password: string; fullName: string; role: Exclude<Role, "admin"> }) => Promise<{ error: string | null; needsConfirmation: boolean }>;
  signOut: () => Promise<void>;
  /** Deletes the signed-in account (refused while a job is in progress); returns an error message or null. */
  deleteAccount: () => Promise<string | null>;
  /** Emails a reset code to this address. Always reports success, so it never reveals whether an account exists. */
  sendResetCode: (email: string) => Promise<string | null>;
  /** Checks the emailed code, which signs the user in, then sets the new password. */
  resetPassword: (email: string, code: string, password: string) => Promise<string | null>;
  changePassword: (password: string) => Promise<string | null>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  const loadProfile = useCallback(async (userId: string | undefined) => {
    if (!userId) { setProfile(null); return; }
    const { data } = await supabase.from("profiles").select("id, role, full_name, company_id, phone, whatsapp").eq("id", userId).maybeSingle();
    setProfile((data as Profile | null) ?? null);
  }, []);

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!active) return;
      setSession(data.session);
      await loadProfile(data.session?.user.id);
      if (active) setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      // Load the profile outside the callback, as Supabase recommends.
      setTimeout(() => { loadProfile(next?.user.id); }, 0);
    });
    return () => { active = false; sub.subscription.unsubscribe(); };
  }, [loadProfile]);

  const value = useMemo<AuthState>(() => ({
    session,
    profile,
    loading,
    refreshProfile: () => loadProfile(session?.user.id),
    async signIn(email, password) {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      return error ? friendlyAuthError(error.message) : null;
    },
    async signUp({ email, password, fullName, role }) {
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: { data: { full_name: fullName.trim(), role } },
      });
      if (error) return { error: friendlyAuthError(error.message), needsConfirmation: false };
      return { error: null, needsConfirmation: !data.session };
    },
    async signOut() {
      await unregisterPush().catch(() => {});
      await supabase.auth.signOut();
      setProfile(null);
    },
    async sendResetCode(email) {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim());
      return error && !/not found|no user/i.test(error.message) ? friendlyAuthError(error.message) : null;
    },
    async resetPassword(email, code, password) {
      const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: "recovery" });
      if (error) return friendlyAuthError(error.message);
      const { error: e2 } = await supabase.auth.updateUser({ password });
      return e2 ? friendlyAuthError(e2.message) : null;
    },
    async changePassword(password) {
      const { error } = await supabase.auth.updateUser({ password });
      return error ? friendlyAuthError(error.message) : null;
    },
    async deleteAccount() {
      // Push tokens are erased with the account, so there is nothing to unregister afterwards.
      await unregisterPush().catch(() => {});
      const { data, error } = await supabase.rpc("delete_my_account");
      if (error) return error.message;
      const paths = (data as string[] | null) ?? [];
      // The sign-in token stays valid until it expires, long enough to remove the provider's own files.
      if (paths.length) await supabase.storage.from(BUCKET).remove(paths).catch(() => {});
      // The sign-in no longer exists on the server, so only clear it on this device.
      await supabase.auth.signOut({ scope: "local" });
      setProfile(null);
      return null;
    },
  }), [session, profile, loading, loadProfile]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}

function friendlyAuthError(message: string): string {
  if (/invalid login credentials/i.test(message)) return "Email or password is incorrect.";
  if (/email not confirmed/i.test(message)) return "Confirm your email first, using the link we sent you.";
  if (/already registered/i.test(message)) return "An account with this email already exists. Sign in instead.";
  if (/password/i.test(message) && /characters/i.test(message)) return PASSWORD_RULE;
  if (/weak|easy to guess|pwned|leaked/i.test(message)) return "This password has appeared in a data breach. Choose a different one.";
  if (/expired|invalid.*(otp|token)|token.*(expired|invalid)/i.test(message)) return "That code is wrong or has expired. Ask for a new one.";
  if (/rate limit|too many|security purposes/i.test(message)) return "Too many attempts. Wait a few minutes, then try again.";
  if (/same.*password|different from the old/i.test(message)) return "Choose a password different from your current one.";
  return message;
}
