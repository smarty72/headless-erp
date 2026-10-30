import { createRoute, z } from '@hono/zod-openapi';
import { dbError } from '../errors.js';
import { TenantParams, Uuid, errors } from '../schemas.js';
import { Address, body, json, notFound, pathId, searchTerm, type App } from './common.js';

const Supplier = z
  .object({
    id: Uuid,
    tenant_id: Uuid,
    name: z.string(),
    contact_name: z.string().nullable(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    address: z.record(z.string(), z.unknown()).nullable(),
    vat_number: z.string().nullable(),
    customer_number: z.string().nullable().openapi({ description: 'Ons klantnummer bij deze leverancier' }),
    payment_days: z.number().nullable(),
    notes: z.string().nullable(),
  })
  .openapi('Supplier');
const COLUMNS = 'id, tenant_id, name, contact_name, email, phone, address, vat_number, customer_number, payment_days, notes';

const NewSupplier = z
  .object({
    name: z.string().trim().min(1, 'Naam is verplicht'),
    contact_name: z.string().optional(),
    email: z.email('Ongeldig e-mailadres').optional(),
    phone: z.string().optional(),
    address: Address.optional(),
    vat_number: z.string().optional(),
    customer_number: z.string().optional(),
    payment_days: z.number().int().min(0).max(365).optional(),
    notes: z.string().optional(),
  })
  .openapi('NewSupplier');

const SupplierUpdate = NewSupplier.partial()
  .extend({
    contact_name: z.string().nullable().optional(),
    email: z.email('Ongeldig e-mailadres').nullable().optional(),
    phone: z.string().nullable().optional(),
    address: Address.nullable().optional(),
    vat_number: z.string().nullable().optional(),
    customer_number: z.string().nullable().optional(),
    payment_days: z.number().int().min(0).max(365).nullable().optional(),
    notes: z.string().nullable().optional(),
  })
  .openapi('SupplierUpdate');

const SupplierDetail = Supplier.extend({
  purchase_orders: z.array(
    z.object({ id: Uuid, number: z.string().nullable(), status: z.string(), expected_on: z.string().nullable(), created_at: z.string() }),
  ),
  items: z.array(z.object({ id: Uuid, name: z.string(), brand: z.string().nullable() })),
}).openapi('SupplierDetail');

const Params = TenantParams.extend({ supplierId: pathId('supplierId') });
type SupplierT = z.infer<typeof Supplier>;

export function registerSuppliers(app: App) {
  app.openapi(
    createRoute({
      method: 'get',
      path: '/tenants/{tenantId}/suppliers',
      security: [{ bearer: [] }],
      request: { params: TenantParams, query: z.object({ search: z.string().optional() }) },
      responses: { 200: json(z.array(Supplier), 'Leveranciers, op naam'), ...errors },
    }),
    async (c) => {
      const { tenantId } = c.req.valid('param');
      const term = searchTerm(c.req.valid('query').search);
      let query = c.var.db.from('suppliers').select(COLUMNS).eq('tenant_id', tenantId).is('archived_at', null);
      if (term) query = query.or(`name.ilike.*${term}*,contact_name.ilike.*${term}*,email.ilike.*${term}*`);
      const { data, error } = await query.order('name');
      if (error) dbError(error);
      return c.json(data as SupplierT[], 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/tenants/{tenantId}/suppliers',
      security: [{ bearer: [] }],
      request: { params: TenantParams, body: body(NewSupplier) },
      responses: { 201: json(Supplier, 'Aangemaakt'), ...errors },
    }),
    async (c) => {
      const { tenantId } = c.req.valid('param');
      const { data, error } = await c.var.db
        .from('suppliers')
        .insert({ ...c.req.valid('json'), tenant_id: tenantId })
        .select(COLUMNS)
        .single();
      if (error) dbError(error);
      return c.json(data as SupplierT, 201);
    },
  );

  // Leverancier met zijn inkooporders en de artikelen waarvoor hij voorkeursleverancier is.
  app.openapi(
    createRoute({
      method: 'get',
      path: '/tenants/{tenantId}/suppliers/{supplierId}',
      security: [{ bearer: [] }],
      request: { params: Params },
      responses: { 200: json(SupplierDetail, 'Leverancier'), ...errors, ...notFound },
    }),
    async (c) => {
      const { tenantId, supplierId } = c.req.valid('param');
      const { data, error } = await c.var.db
        .from('suppliers')
        .select(`${COLUMNS}, purchase_orders(id, number, status, expected_on, created_at), items(id, name, brand, archived_at)`)
        .eq('tenant_id', tenantId)
        .eq('id', supplierId)
        .order('created_at', { referencedTable: 'purchase_orders', ascending: false })
        .order('name', { referencedTable: 'items' })
        .single();
      if (error) dbError(error);
      const { items, ...supplier } = data as unknown as Omit<z.infer<typeof SupplierDetail>, 'items'> & {
        items: (z.infer<typeof SupplierDetail>['items'][number] & { archived_at: string | null })[];
      };
      return c.json(
        { ...supplier, items: items.filter((item) => !item.archived_at).map(({ archived_at: _archived, ...item }) => item) },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/tenants/{tenantId}/suppliers/{supplierId}',
      security: [{ bearer: [] }],
      request: { params: Params, body: body(SupplierUpdate) },
      responses: { 200: json(Supplier, 'Bijgewerkt'), ...errors, ...notFound },
    }),
    async (c) => {
      const { tenantId, supplierId } = c.req.valid('param');
      const { data, error } = await c.var.db
        .from('suppliers')
        .update(c.req.valid('json'))
        .eq('tenant_id', tenantId)
        .eq('id', supplierId)
        .select(COLUMNS)
        .single();
      if (error) dbError(error);
      return c.json(data as SupplierT, 200);
    },
  );

  // Archiveren: inkooporders en artikelen blijven naar de leverancier verwijzen.
  app.openapi(
    createRoute({
      method: 'delete',
      path: '/tenants/{tenantId}/suppliers/{supplierId}',
      security: [{ bearer: [] }],
      request: { params: Params },
      responses: { 204: { description: 'Gearchiveerd' }, ...errors, ...notFound },
    }),
    async (c) => {
      const { tenantId, supplierId } = c.req.valid('param');
      const { error } = await c.var.db
        .from('suppliers')
        .update({ archived_at: new Date().toISOString() })
        .eq('tenant_id', tenantId)
        .eq('id', supplierId)
        .select('id')
        .single();
      if (error) dbError(error);
      return c.body(null, 204);
    },
  );
}
