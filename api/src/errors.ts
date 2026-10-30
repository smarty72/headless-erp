import { HTTPException } from 'hono/http-exception';
import type { PostgrestError } from '@supabase/supabase-js';

// Vertaalt Postgres/PostgREST-fouten naar HTTP-statussen die kanalen begrijpen.
const statusByCode: Record<string, 400 | 403 | 404 | 409 | 422> = {
  '42501': 403, // RLS of ontbrekende rechten
  '23503': 422, // foreign key, bijv. klant van een ander bedrijf
  '23505': 409, // uniek, bijv. dubbel nummer
  '23514': 409, // check of onveranderlijke factuur
  '22P02': 400, // ongeldige uuid of waarde
  P0002: 404, // no_data_found uit een functie
  PGRST116: 404, // .single() zonder resultaat
};

// Tabel, kolom of functie ontbreekt: bijna altijd een migratie die nog niet is toegepast.
const missingSchema = new Set(['PGRST202', 'PGRST204', 'PGRST205', '42P01', '42703', '42883']);

export function dbError(error: PostgrestError): never {
  if (missingSchema.has(error.code)) {
    console.error('Database mist een migratie of kolom', { code: error.code, message: error.message });
    throw new HTTPException(500, { message: 'De database is niet bijgewerkt: er ontbreekt een onderdeel. Draai `supabase db push` en probeer het opnieuw.', cause: error });
  }
  const status = statusByCode[error.code] ?? 500;
  if (status === 500) console.error('Databasefout', { code: error.code, message: error.message });
  throw new HTTPException(status, { message: status === 500 ? 'Databasefout' : error.message, cause: error });
}
