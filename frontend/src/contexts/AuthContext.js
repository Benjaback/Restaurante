import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { supabase } from '../services/supabase';

const AuthContext = createContext(null);

// Traduce los errores de Supabase Auth
function mensajeAuth(error) {
  const m = error?.message || '';
  if (/invalid login credentials/i.test(m)) return 'Credenciales inválidas';
  if (/banned/i.test(m)) return 'Tu cuenta de empleado está inactiva';
  if (/email not confirmed/i.test(m)) return 'Confirmá tu email antes de iniciar sesión';
  if (/already registered|already exists/i.test(m)) return 'Ya existe una cuenta con ese email';
  if (/password should be at least/i.test(m)) return 'La contraseña es demasiado corta';
  if (/rate limit/i.test(m)) return 'Demasiados intentos, esperá unos minutos';
  if (/valid email|invalid email/i.test(m)) return 'El email no es válido';
  return m || 'Error de autenticación';
}

// Arma { user, empleado } con la misma forma que devolvía Django
async function cargarPerfil(session) {
  if (!session) return { user: null, empleado: null };
  const uid = session.user.id;

  const [{ data: perfil }, { data: emp }] = await Promise.all([
    supabase.from('perfiles').select('username, is_superuser').eq('id', uid).maybeSingle(),
    supabase
      .from('empleados')
      .select('id, nombre, apellido, activo, rol:roles(nombre), turno:turnos(nombre)')
      .eq('user_id', uid)
      .maybeSingle(),
  ]);

  const user = {
    id: uid,
    username: perfil?.username || session.user.email,
    email: session.user.email,
    is_staff: false,
    is_superuser: Boolean(perfil?.is_superuser),
  };
  const empleado = emp && emp.activo
    ? {
        id: emp.id,
        nombre: emp.nombre,
        apellido: emp.apellido,
        rol: emp.rol?.nombre ?? null,
        turno: emp.turno?.nombre ?? null,
      }
    : null;
  return { user, empleado };
}

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [empleado, setEmpleado] = useState(null);
  const [token, setToken] = useState(null);
  const [loading, setLoading] = useState(true);

  const aplicarSesion = useCallback(async (session) => {
    const datos = await cargarPerfil(session);
    setToken(session?.access_token ?? null);
    setUser(datos.user);
    setEmpleado(datos.empleado);
    return datos;
  }, []);

  useEffect(() => {
    let activo = true;

    supabase.auth.getSession().then(async ({ data }) => {
      if (!activo) return;
      await aplicarSesion(data.session);
      if (activo) setLoading(false);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((evento, session) => {
      // No usar await dentro del callback (lo recomienda supabase-js)
      if (evento === 'SIGNED_OUT') {
        setToken(null);
        setUser(null);
        setEmpleado(null);
      } else if (evento === 'TOKEN_REFRESHED') {
        setToken(session?.access_token ?? null);
      } else if (evento === 'USER_UPDATED') {
        setTimeout(() => aplicarSesion(session), 0);
      }
    });

    return () => {
      activo = false;
      sub.subscription.unsubscribe();
    };
  }, [aplicarSesion]);

  const login = async (email, password) => {
    const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw new Error(mensajeAuth(error));
    return aplicarSesion(data.session);
  };

  // Devuelve { necesitaConfirmar: true } si Supabase pide confirmar el email
  const register = async (username, email, password) => {
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: { username: username.trim() },
        emailRedirectTo: window.location.origin,
      },
    });
    if (error) throw new Error(mensajeAuth(error));
    if (!data.session) return { necesitaConfirmar: true };
    await aplicarSesion(data.session);
    return { necesitaConfirmar: false };
  };

  const logout = useCallback(async () => {
    try {
      await supabase.auth.signOut();
    } catch { /* igual se limpia la sesión local */ }
    setToken(null);
    setUser(null);
    setEmpleado(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, empleado, token, loading, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth debe usarse dentro de AuthProvider');
  return ctx;
};
