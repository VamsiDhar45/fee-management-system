import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import toast from 'react-hot-toast';
import { supabase } from '../supabase';

type UserRole = 'admin' | 'manager' | 'accountant';

interface AuthContextType {
  session: Session | null;
  user: User | null;
  role: UserRole | null;
  loading: boolean;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function isUserLocked(user?: User | null): boolean {
  const bannedUntil = (user as (User & { banned_until?: string }) | null)?.banned_until;
  if (!bannedUntil) return false;
  const ms = new Date(bannedUntil).getTime();
  return Number.isFinite(ms) && ms > Date.now();
}

function isAuthRevokedError(error: { status?: number; message?: string } | null): boolean {
  if (!error) return false;
  const msg = (error.message || '').toLowerCase();
  return (
    error.status === 401 ||
    error.status === 403 ||
    msg.includes('banned') ||
    msg.includes('does not exist') ||
    msg.includes('not found') ||
    msg.includes('jwt')
  );
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [role, setRole] = useState<UserRole | null>(null);
  const [loading, setLoading] = useState(true);
  const handlingLockRef = useRef(false);

  const forceLogoutLockedUser = async () => {
    if (handlingLockRef.current) return;
    handlingLockRef.current = true;
    try {
      await supabase.auth.signOut();
      setSession(null);
      setUser(null);
      setRole(null);
      toast.error('Your account has been locked or removed. Please contact your manager.');
    } finally {
      setLoading(false);
      handlingLockRef.current = false;
    }
  };

  const verifyUserAndLoadRole = async (nextSession: Session | null) => {
    if (!nextSession?.user) {
      setSession(null);
      setUser(null);
      setRole(null);
      setLoading(false);
      return;
    }

    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (isAuthRevokedError(userError) || isUserLocked(userData?.user)) {
      await forceLogoutLockedUser();
      return;
    }

    setSession(nextSession);
    setUser(userData?.user ?? nextSession.user);
    await fetchRole(nextSession.user.id);
  };

  useEffect(() => {
    // Get active session
    supabase.auth.getSession().then(({ data: { session } }) => {
      verifyUserAndLoadRole(session);
    });

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      verifyUserAndLoadRole(session);
    });

    const handleWindowFocus = async () => {
      const { data: { session: currentSession } } = await supabase.auth.getSession();
      if (!currentSession) return;
      const { data: userData, error: userError } = await supabase.auth.getUser();
      if (isAuthRevokedError(userError) || isUserLocked(userData?.user)) {
        await forceLogoutLockedUser();
      }
    };

    window.addEventListener('focus', handleWindowFocus);

    return () => {
      subscription.unsubscribe();
      window.removeEventListener('focus', handleWindowFocus);
    };
  }, []);

  const fetchRole = async (userId: string) => {
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', userId)
        .single();
      
      if (error) {
        console.error('Error fetching role:', error.message);
        // Default to accountant for safety if profile fetch fails
        setRole('accountant');
      } else if (data) {
        setRole(data.role as UserRole);
      }
    } catch (err) {
      console.error(err);
      setRole('accountant');
    } finally {
      setLoading(false);
    }
  };

  const signOut = async () => {
    await supabase.auth.signOut();
  };

  return (
    <AuthContext.Provider value={{ session, user, role, loading, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
