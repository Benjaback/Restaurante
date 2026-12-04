import { createClient } from '@supabase/supabase-js';

const url = process.env.REACT_APP_SUPABASE_URL;
const anonKey = process.env.REACT_APP_SUPABASE_ANON_KEY;

if (!url || !anonKey) {
  // eslint-disable-next-line no-console
  console.error(
    'Faltan REACT_APP_SUPABASE_URL y/o REACT_APP_SUPABASE_ANON_KEY. ' +
    'Copiá frontend/.env.example a frontend/.env.local y completalos.'
  );
}

// La anon key es pública por diseño: la seguridad la dan las políticas RLS.
export const supabase = createClient(url || 'http://localhost:54321', anonKey || 'falta-configurar');
