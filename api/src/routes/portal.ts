import { createHash, randomBytes } from 'node:crypto';
import { createRoute, z } from '@hono/zod-openapi';
import { createClient } from '@supabase/supabase-js';
import { dbError } from '../errors.js';
import { env } from '../env.js';
import { ErrorBody } from '../schemas.js';
import { Address, body, json, totals, type App, type Db } from './common.js';

// Klantportaal: de ontvanger opent een persoonlijke link (/o/<token>), bekijkt de offerte en geeft akkoord.
// Geen account: het token in de link is de sleutel. In de database staat alleen de hash (zie 20261029190000_klantportaal.sql).
// De routes hieronder draaien met de anon-sleutel; de database geeft via security-definer-functies precies een offerte vrij.

const anon = createClient(env.supabaseUrl, env.supabaseKey, { auth: { persistSession: false, autoRefreshToken: false } });
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const Token = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Ongeldige link').openapi({ param: { name: 'token', in: 'path' } });

const DAY = 24 * 60 * 60 * 1000;

// Maakt een nieuwe link voor een offerte en geeft de volledige URL terug. Het token zelf wordt nergens bewaard.
export async function createPortalLink(db: Db, tenantId: string, quoteId: string, validUntil: string | null): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  // Geldig tot een maand na de geldigheid van de offerte, zodat de klant ook na de datum nog kan lezen wat is afgesproken.
  const expires = validUntil ? new Date(`${validUntil}T23:59:59`).getTime() + 30 * DAY : Date.now() + 60 * DAY;
  const { error } = await db.from('portal_links').insert({
    tenant_id: tenantId, quote_id: quoteId, token_hash: hashToken(token), expires_at: new Date(expires).toISOString(),
  });
  if (error) dbError(error);
  const base = (env.publicWebUrl ?? env.webOrigins[0] ?? '').replace(/\/$/, '');
  return `${base}/o/${token}`;
}

type PortalRow = {
  status: string;
  can_accept?: boolean;
  expired?: boolean;
  quote?: { number: string | null; title: string | null; notes: string | null; valid_until: string | null };
  lines?: { description: string; quantity: number; unit: string; unit_price: number; vat_rate: number; is_note: boolean }[];
  tenant?: { name: string; address: z.infer<typeof Address> | null; phone: string | null; email: string | null; kvk_number: string | null; vat_number: string | null; iban: string | null; logo_path: string | null };
  customer?: { name: string; address: z.infer<typeof Address> | null; vat_number: string | null };
};

const PortalQuote = z
  .object({
    status: z.string(),
    can_accept: z.boolean(),
    expired: z.boolean(),
    quote: z.object({ number: z.string().nullable(), title: z.string().nullable(), notes: z.string().nullable(), valid_until: z.string().nullable() }).nullable(),
    lines: z.array(z.object({ description: z.string(), quantity: z.number(), unit: z.string(), unit_price: z.number(), vat_rate: z.number(), is_note: z.boolean() })),
    tenant: z.record(z.string(), z.unknown()).nullable(),
    customer: z.record(z.string(), z.unknown()).nullable(),
    total_excl: z.number(),
    total_vat: z.number(),
    total_incl: z.number(),
    vat_breakdown: z.array(z.object({ rate: z.number(), excl: z.number(), vat: z.number() })),
  })
  .openapi('PortalQuote');

const failure = (description: string) => json(ErrorBody, description);

export function registerPortal(app: App) {
  app.openapi(
    createRoute({
      method: 'get',
      path: '/public/quotes/{token}',
      summary: 'Offerte bekijken via de persoonlijke link (geen login)',
      request: { params: z.object({ token: Token }) },
      responses: { 200: json(PortalQuote, 'De offerte'), 404: failure('Link onbekend of verlopen') },
    }),
    async (c) => {
      const { data, error } = await anon.rpc('portal_quote', { p_token_hash: hashToken(c.req.valid('param').token) });
      if (error) dbError(error);
      const row = data as PortalRow;
      const lines = row.lines ?? [];
      const t = row.tenant;
      return c.json({
        status: row.status,
        can_accept: row.can_accept ?? false,
        expired: row.expired ?? false,
        quote: row.quote ?? null,
        lines,
        tenant: t ? { ...t, logo_url: t.logo_path ? anon.storage.from('logos').getPublicUrl(t.logo_path).data.publicUrl : null, logo_path: undefined } : null,
        customer: row.customer ?? null,
        ...totals(lines.filter((l) => !l.is_note)),
      }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/public/quotes/{token}/accept',
      summary: 'Akkoord geven op de offerte met je naam',
      request: {
        params: z.object({ token: Token }),
        body: body(z.object({ name: z.string().trim().min(2, 'Vul je naam in').max(120) })),
      },
      responses: {
        200: json(z.object({ status: z.string() }), 'Geaccepteerd'),
        404: failure('Link onbekend of verlopen'),
        409: failure('De offerte kan niet meer worden geaccepteerd'),
      },
    }),
    async (c) => {
      const { data, error } = await anon.rpc('portal_accept_quote', {
        p_token_hash: hashToken(c.req.valid('param').token),
        p_name: c.req.valid('json').name,
      });
      if (error) dbError(error);
      return c.json({ status: (data as { status: string }).status }, 200);
    },
  );
}
