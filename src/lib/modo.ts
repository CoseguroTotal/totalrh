import { esInstalacionDemo } from "../../supabase/functions/_shared/demo-rules";

/**
 * Decide si es la demo comercial mirando el backend del .env. Lovable puede cambiar la dirección
 * (VITE_SUPABASE_URL) a un dominio propio *.lovable.cloud que ya no incluye el id del proyecto
 * (pasó el 2026-12-10), así que se mira primero VITE_SUPABASE_PROJECT_ID.
 */
export const esDemoSegunEnv = (env: { VITE_SUPABASE_PROJECT_ID?: string; VITE_SUPABASE_URL?: string }) =>
  esInstalacionDemo(env.VITE_SUPABASE_PROJECT_ID) || esInstalacionDemo(env.VITE_SUPABASE_URL);

/**
 * true en la demo comercial (landing + acceso por código). En la instalación de un cliente
 * "/" lleva directo al login.
 */
export const ES_DEMO = esDemoSegunEnv({
  VITE_SUPABASE_PROJECT_ID: import.meta.env.VITE_SUPABASE_PROJECT_ID,
  VITE_SUPABASE_URL: import.meta.env.VITE_SUPABASE_URL,
});
