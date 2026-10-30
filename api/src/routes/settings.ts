import { createRoute, z } from '@hono/zod-openapi';
import { dbError } from '../errors.js';
import { TenantParams, errors } from '../schemas.js';
import { body, json, type App, type Db } from './common.js';

// Instellingen per organisatie, onderverdeeld in type. Ontbrekende rijen betekenen de standaardwaarden.

const Settings = z
  .object({
    verkoop: z.object({
      time_tracking: z.boolean().openapi({ description: 'Uren registreren (timer, aan het werk)' }),
      nearby_customers: z.boolean().openapi({ description: 'Melden als je bij een klant in de buurt bent (gebruikt de locatie van het apparaat)' }),
      quote_valid_days: z.number().int().min(1).max(365).openapi({ description: 'Een offerte is zoveel dagen geldig' }),
    }),
    inkoop: z.object({ suppliers: z.boolean().openapi({ description: 'Leveranciers en inkooporders' }) }),
    planning: z.object({
      enabled: z.boolean().openapi({ description: 'Planning (tijdlijn met blokken per medewerker)' }),
      hours_per_day: z.number().min(1).max(24).openapi({ description: 'Uren per werkdag, voor het standaardaantal uren van een blok' }),
    }),
    facturatie: z.object({
      invoicing: z.boolean().openapi({ description: 'Factureren (facturen, betalingen)' }),
      payment_days: z.number().int().openapi({ description: 'Betaaltermijn van facturen in dagen' }),
      default_billing: z.enum(['offerte', 'nacalculatie']).openapi({ description: 'Standaard factureerwijze van een nieuwe opdracht' }),
      mollie_enabled: z.boolean(),
      mollie_key_hint: z.string().nullable().openapi({ description: 'Begin en einde van de opgeslagen sleutel; de sleutel zelf komt nooit terug' }),
    }),
  })
  .openapi('Settings');

const SettingsUpdate = z
  .object({
    verkoop: z.object({ time_tracking: z.boolean(), nearby_customers: z.boolean(), quote_valid_days: z.number().int().min(1).max(365) }).optional(),
    inkoop: z.object({ suppliers: z.boolean() }).optional(),
    planning: z.object({ enabled: z.boolean(), hours_per_day: z.number().min(1).max(24) }).optional(),
    facturatie: z
      .object({
        invoicing: z.boolean(),
        payment_days: z.number().int().min(0).max(120).optional(),
        default_billing: z.enum(['offerte', 'nacalculatie']).optional(),
        mollie_enabled: z.boolean(),
        mollie_api_key: z.string().trim().optional().openapi({ description: 'Leeg of weglaten laat de bestaande sleutel staan' }),
      })
      .optional(),
  })
  .openapi('SettingsUpdate');

export type TenantSettings = z.infer<typeof Settings>;

export async function loadSettings(db: Db, tenantId: string): Promise<TenantSettings> {
  const { data, error } = await db.from('tenant_settings').select('type, options').eq('tenant_id', tenantId);
  if (error) dbError(error);
  // De betaaltermijn staat sinds het begin in tenants.settings (ook gebruikt bij het definitief maken van een factuur).
  const tenant = await db.from('tenants').select('settings').eq('id', tenantId).single();
  if (tenant.error) dbError(tenant.error);
  const paymentDays = Number((tenant.data.settings as { payment_days?: number } | null)?.payment_days ?? 14);
  const by = Object.fromEntries((data ?? []).map((r) => [r.type as string, (r.options ?? {}) as Record<string, unknown>]));
  return {
    verkoop: {
      time_tracking: by.verkoop?.time_tracking !== false,
      nearby_customers: by.verkoop?.nearby_customers === true,
      quote_valid_days: typeof by.verkoop?.quote_valid_days === 'number' ? by.verkoop.quote_valid_days : 14,
    },
    inkoop: { suppliers: by.inkoop?.suppliers !== false },
    planning: {
      enabled: by.planning?.enabled !== false,
      hours_per_day: typeof by.planning?.hours_per_day === 'number' ? by.planning.hours_per_day : 8,
    },
    facturatie: {
      invoicing: by.facturatie?.invoicing !== false,
      payment_days: paymentDays,
      default_billing: by.facturatie?.default_billing === 'nacalculatie' ? 'nacalculatie' : 'offerte',
      mollie_enabled: by.facturatie?.mollie_enabled === true,
      mollie_key_hint: typeof by.facturatie?.mollie_key_hint === 'string' ? by.facturatie.mollie_key_hint : null,
    },
  };
}

export function registerSettings(app: App) {
  app.openapi(
    createRoute({
      method: 'get',
      path: '/tenants/{tenantId}/settings',
      summary: 'Instellingen van de organisatie',
      security: [{ bearer: [] }],
      request: { params: TenantParams },
      responses: { 200: json(Settings, 'Instellingen per type'), ...errors },
    }),
    async (c) => c.json(await loadSettings(c.var.db, c.req.valid('param').tenantId), 200),
  );

  app.openapi(
    createRoute({
      method: 'put',
      path: '/tenants/{tenantId}/settings',
      summary: 'Instellingen wijzigen (eigenaar of beheerder)',
      security: [{ bearer: [] }],
      request: { params: TenantParams, body: body(SettingsUpdate) },
      responses: { 200: json(Settings, 'Bijgewerkte instellingen'), ...errors },
    }),
    async (c) => {
      const { tenantId } = c.req.valid('param');
      const input = c.req.valid('json');
      const db = c.var.db;
      for (const [type, options] of [['verkoop', input.verkoop], ['inkoop', input.inkoop], ['planning', input.planning]] as const) {
        if (!options) continue;
        const { error } = await db.from('tenant_settings').upsert({ tenant_id: tenantId, type, options }, { onConflict: 'tenant_id,type' });
        if (error) dbError(error);
      }
      if (input.facturatie?.payment_days !== undefined) {
        const cur = await db.from('tenants').select('settings').eq('id', tenantId).single();
        if (cur.error) dbError(cur.error);
        const { error } = await db.from('tenants')
          .update({ settings: { ...(cur.data.settings as object), payment_days: input.facturatie.payment_days } })
          .eq('id', tenantId);
        if (error) dbError(error);
      }
      if (input.facturatie) {
        const { error } = await db.rpc('save_invoicing_settings', {
          p_tenant: tenantId,
          p_invoicing: input.facturatie.invoicing,
          p_mollie_enabled: input.facturatie.mollie_enabled,
          p_api_key: input.facturatie.mollie_api_key || null,
          p_default_billing: input.facturatie.default_billing ?? null,
        });
        if (error) dbError(error);
      }
      return c.json(await loadSettings(db, tenantId), 200);
    },
  );
}
