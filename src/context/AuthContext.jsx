import { createContext, useContext, useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';

const AuthContext = createContext({});

export const AuthProvider = ({ children }) => {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [profileError, setProfileError] = useState(null);
  const [loading, setLoading] = useState(true);

  const fetchUserProfile = async (authUserId) => {
    try {
      setProfileError(null);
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

      // Normalize joined relations in case Supabase returns an array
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
        fetchUserProfile(session.user.id);
      } else {
        setLoading(false);
      }
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!mounted) return;
      setSession(session);
      if (session?.user) {
        setLoading(true);
        setTimeout(() => {
          if (mounted) fetchUserProfile(session.user.id);
        }, 0);
      } else {
        setProfile(null);
        setProfileError(null);
        setLoading(false);
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const signOut = async () => {
    await supabase.auth.signOut();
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
    refreshProfile: () => session?.user && fetchUserProfile(session.user.id),
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => useContext(AuthContext);