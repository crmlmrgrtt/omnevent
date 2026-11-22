import { createContext, useContext, useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';

const AuthContext = createContext({});

export const AuthProvider = ({ children }) => {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [profileError, setProfileError] = useState(null);
  const [loading, setLoading] = useState(true);

  const fetchUserProfile = async (currentSession) => {
    const authUserId = currentSession?.user?.id;
    const accessToken = currentSession?.access_token;

    if (!authUserId || !accessToken) {
      setProfile(null);
      setLoading(false);
      return;
    }

    try {
      setProfileError(null);

      // Ensure the Supabase client session is synced with the fresh JWT
      const { data: { session: liveSession } } = await supabase.auth.getSession();
      if (!liveSession?.access_token) {
        setProfile(null);
        setLoading(false);
        return;
      }

      const { data, error } = await supabase
        .from('users')
        .select(`
          *,
          roles ( role_id, role_name ),
          departments ( department_id, department_code, department_name )
        `)
        .eq('auth_user_id', authUserId)
        .single();

      if (error) throw error;

      const roleObj = Array.isArray(data.roles) ? data.roles[0] : data.roles;
      const deptObj = Array.isArray(data.departments) ? data.departments[0] : data.departments;

      setProfile({
        ...data,
        roles: roleObj || null,
        departments: deptObj || null,
      });
    } catch (err) {
      console.error('Error loading DWCC user profile:', err.message);
      setProfile(null);
      setProfileError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let mounted = true;

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!mounted) return;
      setSession(session);
      if (session?.user) {
        fetchUserProfile(session);
      } else {
        setLoading(false);
      }
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      setSession(session);

      if (event === 'SIGNED_OUT' || !session?.user) {
        setProfile(null);
        setProfileError(null);
        setLoading(false);
        return;
      }

      // Defer slightly so Supabase finishes persisting the new session token
      setLoading(true);
      setTimeout(() => {
        if (mounted) fetchUserProfile(session);
      }, 100);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const signOut = async () => {
    await supabase.auth.signOut({ scope: 'local' });
    setSession(null);
    setProfile(null);
    setProfileError(null);
  };

  const value = {
    session,
    user: session?.user ?? null,
    profile,
    profileError,
    role: profile?.roles?.role_name ?? null,
    loading,
    signOut,
    refreshProfile: () => session && fetchUserProfile(session),
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => useContext(AuthContext);