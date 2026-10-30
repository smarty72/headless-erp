import { createClient } from '@supabase/supabase-js';

// In productie zet de server de publieke Supabase-gegevens in de pagina (window.__VAKWERK__);
// lokaal komen ze uit web/.env.
const runtime = (window as { __VAKWERK__?: { supabaseUrl?: string; supabaseKey?: string } }).__VAKWERK__;
const url = runtime?.supabaseUrl ?? (import.meta.env.VITE_SUPABASE_URL as string | undefined);
const key = runtime?.supabaseKey ?? (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined);
if (!url || !key) throw new Error('Vul VITE_SUPABASE_URL en VITE_SUPABASE_PUBLISHABLE_KEY in web/.env in');

// Alleen voor inloggen: alle bedrijfsdata loopt via de headless API.
export const supabase = createClient(url, key);
