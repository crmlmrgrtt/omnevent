import { createContext, useContext, useEffect, useState } from 'react';
import { supabase } from '../config/supabaseClient';

const AuthContext = createContext({});

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null); // Holds role, department_id, account_status
  const [loading, setLoading] = useState(true);

  const fetchUserProfile = async (authUser) => {
    if (!authUser) {
      setProfile(null);
      setLoading(false);
      return;
    }

    // Fetch user record joined with role name and department code
    const { data, error } = await supabase
      .from('users')
      .select(`
        user_id,
        dwcc_id_number,
        first_name,
        last_name,
        email,
        account_status,
        department_id,
        roles ( role_name ),
        departments ( department_code, department_name )
      `)
      .eq('email', authUser.email)
      .single();

    if (!error && data) {
      setProfile({
        ...data,
        role_name: data.roles?.role_name,
        department_code: data.departments?.department_code,
      });
    }
    setLoading(false);
  };

  useEffect(() => {
    // 1. Check active session on initial load
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user ?? null);
      fetchUserProfile(session?.user ?? null);
    });

    // 2. Listen for login/logout changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        setUser(session?.user ?? null);
        fetchUserProfile(session?.user ?? null);
      }
    );

    return () => subscription.unsubscribe();
  }, []);

  const signOut = () => supabase.auth.signOut();

  return (
    <AuthContext.Provider value={{ user, profile, loading, signOut }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);