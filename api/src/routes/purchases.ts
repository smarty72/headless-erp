import { createRoute, z } from '@hono/zod-openapi';
import { HTTPException } from 'hono/http-exception';
import { dbError } from '../errors.js';
import { TenantParams, Uuid, errors } from '../schemas.js';
import { Line, Totals, body, conflict, invalid, json, notFound, pathId, totals, type App, type Db, type LineInput } from './common.js';

const STATUS = ['concept', 'besteld', 'deels_ontvangen', 'ontvangen', 'geannuleerd'] as const;

// Inkoopregels: zoals offerteregels, maar zonder negatieve prijs.
const PurchaseLine = Line.extend({ unit_price: z.number().nonnegative('Prijs mag niet negatief zijn') }).openapi('PurchaseLine');
const OrderLine = PurchaseLine.extend({
  id: Uuid,
  position: z.number(),
  received_quantity: z.number().openapi({ description: 'Tot nu toe ontvangen' }),
}).openapi('PurchaseOrderLine');
const Receipt = z
  .object({ id: z.number(), order_line_id: Uuid, quantity: z.number(), received_on: z.string(), note: z.string().nullable(), created_at: z.string() })
  .openapi('PurchaseReceipt');

const SupplierRef = z.object({ id: Uuid, name: z.string() }).openapi('SupplierRef');
const OrderSummary = z
  .object({
    id: Uuid,
    number: z.string().nullable(),
    status: z.enum(STATUS),
    reference: z.string().nullable(),
    expected_on: z.string().nullable(),
    ordered_at: z.string().nullable(),
    created_at: z.string(),
    supplier: SupplierRef,
    total_incl: z.number(),
  })
  .openapi('PurchaseOrderSummary');
const Order = OrderSummary.omit({ total_incl: true })
  .extend({ notes: z.string().nullable(), lines: z.array(OrderLine), receipts: z.array(Receipt) })
  .extend(Totals.shape)
  .openapi('PurchaseOrder');

const NewOrder = z
  .object({
    supplier_id: Uuid,
    reference: z.string().optional(),
    notes: z.string().optional(),
    expected_on: z.iso.date().optional(),
    lines: z.array(PurchaseLine).default([]),
  })
  .openapi('NewPurchaseOrder');
const OrderUpdate = z
  .object({
    supplier_id: Uuid.optional(),
    reference: z.string().nullable().optional(),
    notes: z.string().nullable().optional(),
    expected_on: z.iso.date().nullable().optional(),
    lines: z.array(PurchaseLine).optional().openapi({ description: 'Vervangt alle regels (alleen bij een concept)' }),
  })
  .openapi('PurchaseOrderUpdate');
const NewReceipt = z
  .object({
    lines: z
      .array(z.object({ line_id: Uuid, quantity: z.number().positive('Aantal moet groter dan 0 zijn') }))
      .min(1, 'Geef aan wat je hebt ontvangen'),
    received_on: z.iso.date().optional(),
    note: z.string().optional(),
  })
  .openapi('NewPurchaseReceipt');

const Params = TenantParams.extend({ orderId: pathId('orderId') });
const SELECT = `id, number, status, reference, notes, expected_on, ordered_at, created_at, supplier:suppliers(id, name),
  lines:purchase_order_lines(id, item_id, description, quantity, unit, unit_price, vat_rate, position, received_quantity),
  receipts:purchase_receipts(id, order_line_id, quantity, received_on, note, created_at)`;

type Row = Omit<z.infer<typeof Order>, keyof z.infer<typeof Totals>>;

async function loadOrder(db: Db, tenantId: string, orderId: string): Promise<z.infer<typeof Order>> {
  const { data, error } = await db
    .from('purchase_orders')
    .select(SELECT)
    .eq('tenant_id', tenantId)
    .eq('id', orderId)
    .order('position', { referencedTable: 'purchase_order_lines' })
    .order('id', { referencedTable: 'purchase_receipts' })
    .single();
  if (error) dbError(error);
  const order = data as unknown as Row;
  return { ...order, ...totals(order.lines) };
}

async function replaceLines(db: Db, tenantId: string, orderId: string, lines: LineInput[]) {
  const del = await db.from('purchase_order_lines').delete().eq('tenant_id', tenantId).eq('order_id', orderId);
  if (del.error) dbError(del.error);
  if (!lines.length) return;
  const ins = await db
    .from('purchase_order_lines')
    .insert(lines.map((l, i) => ({ ...l, tenant_id: tenantId, order_id: orderId, position: i + 1 })));
  if (ins.error) dbError(ins.error);
}

export function registerPurchases(app: App) {
  app.openapi(
    createRoute({
      method: 'get',
      path: '/tenants/{tenantId}/purchase-orders',
      security: [{ bearer: [] }],
      request: {
        params: TenantParams,
        query: z.object({ status: z.enum(STATUS).optional(), supplier_id: Uuid.optional() }),
      },
      responses: { 200: json(z.array(OrderSummary), 'Inkooporders, nieuwste eerst'), ...errors },
    }),
    async (c) => {
      const { tenantId } = c.req.valid('param');
      const { status, supplier_id } = c.req.valid('query');
      let query = c.var.db
        .from('purchase_orders')
        .select('id, number, status, reference, expected_on, ordered_at, created_at, supplier:suppliers(id, name), purchase_order_lines(quantity, unit_price, vat_rate)')
        .eq('tenant_id', tenantId);
      if (status) query = query.eq('status', status);
      if (supplier_id) query = query.eq('supplier_id', supplier_id);
      const { data, error } = await query.order('created_at', { ascending: false });
      if (error) dbError(error);
      type R = Omit<z.infer<typeof OrderSummary>, 'total_incl'> & { purchase_order_lines: LineInput[] };
      return c.json(
        (data as unknown as R[]).map(({ purchase_order_lines, ...o }) => ({ ...o, total_incl: totals(purchase_order_lines).total_incl })),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/tenants/{tenantId}/purchase-orders',
      security: [{ bearer: [] }],
      request: { params: TenantParams, body: body(NewOrder) },
      responses: { 201: json(Order, 'Concept-inkooporder'), ...errors, ...invalid },
    }),
    async (c) => {
      const { tenantId } = c.req.valid('param');
      const { lines, ...order } = c.req.valid('json');
      const { data, error } = await c.var.db
        .from('purchase_orders')
        .insert({ ...order, tenant_id: tenantId })
        .select('id')
        .single();
      if (error) dbError(error);
      await replaceLines(c.var.db, tenantId, data.id, lines);
      return c.json(await loadOrder(c.var.db, tenantId, data.id), 201);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/tenants/{tenantId}/purchase-orders/{orderId}',
      security: [{ bearer: [] }],
      request: { params: Params },
      responses: { 200: json(Order, 'Inkooporder met regels, ontvangsten en totalen'), ...errors, ...notFound },
    }),
    async (c) => {
      const { tenantId, orderId } = c.req.valid('param');
      return c.json(await loadOrder(c.var.db, tenantId, orderId), 200);
    },
  );

  // Leverancier en regels pas je alleen aan zolang het een concept is; opmerkingen en verwachte levering blijven bewerkbaar.
  app.openapi(
    createRoute({
      method: 'patch',
      path: '/tenants/{tenantId}/purchase-orders/{orderId}',
      security: [{ bearer: [] }],
      request: { params: Params, body: body(OrderUpdate) },
      responses: { 200: json(Order, 'Bijgewerkt'), ...errors, ...notFound, ...conflict, ...invalid },
    }),
    async (c) => {
      const { tenantId, orderId } = c.req.valid('param');
      const { lines, ...fields } = c.req.valid('json');
      const current = await loadOrder(c.var.db, tenantId, orderId);
      if (current.status !== 'concept' && (lines || fields.supplier_id)) {
        throw new HTTPException(409, { message: 'Leverancier en regels liggen vast na bestellen' });
      }
      if (Object.keys(fields).length) {
        const { error } = await c.var.db.from('purchase_orders').update(fields).eq('tenant_id', tenantId).eq('id', orderId);
        if (error) dbError(error);
      }
      if (lines) await replaceLines(c.var.db, tenantId, orderId, lines);
      return c.json(await loadOrder(c.var.db, tenantId, orderId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/tenants/{tenantId}/purchase-orders/{orderId}',
      security: [{ bearer: [] }],
      request: { params: Params },
      responses: { 204: { description: 'Verwijderd' }, ...errors, ...notFound, ...conflict },
    }),
    async (c) => {
      const { tenantId, orderId } = c.req.valid('param');
      const { data, error } = await c.var.db
        .from('purchase_orders')
        .delete()
        .eq('tenant_id', tenantId)
        .eq('id', orderId)
        .eq('status', 'concept')
        .select('id');
      if (error) dbError(error);
      if (!data.length) throw new HTTPException(409, { message: 'Alleen een concept-inkooporder kan worden verwijderd' });
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/tenants/{tenantId}/purchase-orders/{orderId}/place',
      summary: 'Inkooporder bestellen: krijgt een nummer en ligt daarna vast',
      security: [{ bearer: [] }],
      request: { params: Params },
      responses: { 200: json(Order, 'Besteld'), ...errors, ...notFound, ...conflict },
    }),
    async (c) => {
      const { tenantId, orderId } = c.req.valid('param');
      const { error } = await c.var.db.rpc('place_purchase_order', { p_tenant: tenantId, p_order: orderId });
      if (error) dbError(error);
      return c.json(await loadOrder(c.var.db, tenantId, orderId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/tenants/{tenantId}/purchase-orders/{orderId}/receive',
      summary: 'Ontvangst boeken (ook deels); voorraad van artikelen met voorraadbeheer gaat omhoog',
      security: [{ bearer: [] }],
      request: { params: Params, body: body(NewReceipt) },
      responses: { 200: json(Order, 'Ontvangen'), ...errors, ...notFound, ...conflict },
    }),
    async (c) => {
      const { tenantId, orderId } = c.req.valid('param');
      const { lines, received_on, note } = c.req.valid('json');
      const { error } = await c.var.db.rpc('receive_purchase_order', {
        p_tenant: tenantId,
        p_order: orderId,
        p_lines: lines,
        p_received_on: received_on ?? null,
        p_note: note ?? null,
      });
      if (error) dbError(error);
      return c.json(await loadOrder(c.var.db, tenantId, orderId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/tenants/{tenantId}/purchase-orders/{orderId}/close',
      summary: 'Deels ontvangen inkooporder afsluiten: de rest komt niet meer',
      security: [{ bearer: [] }],
      request: { params: Params },
      responses: { 200: json(Order, 'Afgesloten'), ...errors, ...notFound, ...conflict },
    }),
    async (c) => {
      const { tenantId, orderId } = c.req.valid('param');
      const { error } = await c.var.db.rpc('close_purchase_order', { p_tenant: tenantId, p_order: orderId });
      if (error) dbError(error);
      return c.json(await loadOrder(c.var.db, tenantId, orderId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/tenants/{tenantId}/purchase-orders/{orderId}/cancel',
      summary: 'Inkooporder annuleren (alleen zolang er niets is ontvangen)',
      security: [{ bearer: [] }],
      request: { params: Params },
      responses: { 200: json(Order, 'Geannuleerd'), ...errors, ...notFound, ...conflict },
    }),
    async (c) => {
      const { tenantId, orderId } = c.req.valid('param');
      const { error } = await c.var.db.rpc('cancel_purchase_order', { p_tenant: tenantId, p_order: orderId });
      if (error) dbError(error);
      return c.json(await loadOrder(c.var.db, tenantId, orderId), 200);
    },
  );
}
