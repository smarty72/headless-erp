import { createRoute, z } from '@hono/zod-openapi';
import { HTTPException } from 'hono/http-exception';
import { dbError } from '../errors.js';
import { env } from '../env.js';
import { TenantParams, Uuid, errors } from '../schemas.js';
import { conflict, json, notFound, pathId, round2, type App, type Db } from './common.js';

// Betaallinks voor facturen via Mollie Payment Links: de klant scant de QR-code en betaalt (bijv. iDEAL).
// Een betaling wordt pas op de factuur geboekt als Mollie bevestigt dat de link betaald is.

const PaymentLink = z
  .object({
    id: Uuid,
    checkout_url: z.string(),
    amount: z.number(),
    status: z.enum(['open', 'paid']),
    paid_at: z.string().nullable(),
    created_at: z.string(),
  })
  .openapi('PaymentLink');
const PaymentLinkState = z
  .object({ enabled: z.boolean().openapi({ description: 'Is Mollie ingesteld op de server?' }), link: PaymentLink.nullable() })
  .openapi('PaymentLinkState');

const Params = TenantParams.extend({ invoiceId: pathId('invoiceId') });
const COLUMNS = 'id, provider_id, checkout_url, amount, status, paid_at, created_at';
type LinkRow = z.infer<typeof PaymentLink> & { provider_id: string };

// De sleutel komt uit de instellingen van de organisatie (Instellingen > Facturatie); null = Mollie staat uit.
async function apiKey(db: Db, tenantId: string): Promise<string | null> {
  const { data, error } = await db.rpc('mollie_api_key', { p_tenant: tenantId });
  if (error) dbError(error);
  return (data as string | null) || null;
}

async function mollie<T>(key: string, path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`https://api.mollie.com/v2${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...init?.headers },
    });
  } catch {
    throw new HTTPException(502, { message: 'Mollie is tijdelijk niet bereikbaar.' });
  }
  if (!response.ok) {
    const failure = (await response.json().catch(() => null)) as { detail?: string } | null;
    console.error('Mollie request failed', { path, status: response.status, detail: failure?.detail });
    if (response.status === 401 || response.status === 403) {
      throw new HTTPException(502, { message: 'Mollie heeft de API-sleutel geweigerd. Controleer de sleutel onder Instellingen > Facturatie.' });
    }
    throw new HTTPException(502, { message: `Mollie kon de betaallink niet verwerken${failure?.detail ? `: ${failure.detail}` : ` (${response.status})`}.` });
  }
  return (await response.json()) as T;
}

const toLink = ({ provider_id: _provider, ...link }: LinkRow) => link;

async function latestLink(db: Db, tenantId: string, invoiceId: string): Promise<LinkRow | null> {
  const { data, error } = await db
    .from('payment_links')
    .select(COLUMNS)
    .eq('tenant_id', tenantId)
    .eq('invoice_id', invoiceId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) dbError(error);
  return data as LinkRow | null;
}

// Staat de link open, vraag dan bij Mollie of er betaald is en boek dat zo ja.
async function refresh(db: Db, tenantId: string, link: LinkRow | null, key: string | null): Promise<LinkRow | null> {
  if (!link || link.status === 'paid' || !key) return link;
  const remote = await mollie<{ paidAt: string | null }>(key, `/payment-links/${encodeURIComponent(link.provider_id)}`);
  if (!remote.paidAt) return link;
  const { error } = await db.rpc('settle_payment_link', { p_tenant: tenantId, p_link: link.id });
  if (error) dbError(error);
  return { ...link, status: 'paid', paid_at: remote.paidAt };
}

export function registerPaymentLinks(app: App) {
  // Status van de betaallink; vraagt bij een open link ook Mollie om de betaalstatus (voor polling).
  app.openapi(
    createRoute({
      method: 'get',
      path: '/tenants/{tenantId}/invoices/{invoiceId}/payment-link',
      security: [{ bearer: [] }],
      request: { params: Params },
      responses: { 200: json(PaymentLinkState, 'Laatste betaallink van de factuur'), ...errors, ...notFound },
    }),
    async (c) => {
      const { tenantId, invoiceId } = c.req.valid('param');
      const key = await apiKey(c.var.db, tenantId);
      const link = await refresh(c.var.db, tenantId, await latestLink(c.var.db, tenantId, invoiceId), key);
      return c.json({ enabled: !!key, link: link ? toLink(link) : null }, 200);
    },
  );

  // Betaallink voor het openstaande bedrag; een bestaande open link met hetzelfde bedrag komt terug.
  app.openapi(
    createRoute({
      method: 'post',
      path: '/tenants/{tenantId}/invoices/{invoiceId}/payment-link',
      summary: 'Betaallink (QR) maken voor het openstaande bedrag',
      security: [{ bearer: [] }],
      request: { params: Params },
      responses: { 201: json(PaymentLinkState, 'Betaallink'), ...errors, ...notFound, ...conflict },
    }),
    async (c) => {
      const { tenantId, invoiceId } = c.req.valid('param');
      const db = c.var.db;
      const key = await apiKey(db, tenantId);
      if (!key) throw new HTTPException(503, { message: 'Online betalen staat uit: zet Mollie aan onder Instellingen > Facturatie.' });

      const { data, error } = await db
        .from('invoices')
        .select('number, status, total_incl, payments(amount)')
        .eq('tenant_id', tenantId)
        .eq('id', invoiceId)
        .single();
      if (error) dbError(error);
      const invoice = data as unknown as { number: string | null; status: string; total_incl: number | null; payments: { amount: number }[] };
      if (invoice.status !== 'definitief' && invoice.status !== 'vervallen') {
        throw new HTTPException(409, { message: 'Alleen een openstaande definitieve factuur kan online worden betaald.' });
      }
      const open = round2((invoice.total_incl ?? 0) - invoice.payments.reduce((sum, p) => sum + p.amount, 0));
      if (open <= 0) throw new HTTPException(409, { message: 'Er staat niets meer open op deze factuur.' });

      const existing = await refresh(db, tenantId, await latestLink(db, tenantId, invoiceId), key);
      if (existing?.status === 'paid' && existing.amount >= open) {
        throw new HTTPException(409, { message: 'Deze factuur is al betaald via Mollie.' });
      }
      if (existing?.status === 'open' && existing.amount === open) {
        return c.json({ enabled: true, link: toLink(existing) }, 201);
      }

      const origin = env.webOrigins[0];
      const remote = await mollie<{ id: string; _links: { paymentLink: { href: string } } }>(key, '/payment-links', {
        method: 'POST',
        body: JSON.stringify({
          description: `Factuur ${invoice.number ?? ''}`.trim(),
          amount: { currency: 'EUR', value: open.toFixed(2) },
          // Mollie wil een bereikbare https-URL; lokaal laten we de doorverwijzing weg.
          ...(origin?.startsWith('https://') ? { redirectUrl: `${origin}/facturen/${invoiceId}` } : {}),
        }),
      });

      const inserted = await db
        .from('payment_links')
        .insert({
          tenant_id: tenantId,
          invoice_id: invoiceId,
          provider_id: remote.id,
          checkout_url: remote._links.paymentLink.href,
          amount: open,
        })
        .select(COLUMNS)
        .single();
      if (inserted.error) dbError(inserted.error);
      return c.json({ enabled: true, link: toLink(inserted.data as LinkRow) }, 201);
    },
  );
}
