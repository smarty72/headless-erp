import { createRoute, z } from '@hono/zod-openapi';
import { HTTPException } from 'hono/http-exception';
import { dbError } from '../errors.js';
import { TenantParams, Uuid, errors } from '../schemas.js';
import { Address, body, conflict, invalid, json, notFound, pathId, round2, searchTerm, type App, type Db } from './common.js';

const STATUS = ['gepland', 'bezig', 'opgeleverd', 'gefactureerd', 'geannuleerd'] as const;
const OPEN = ['gepland', 'bezig', 'opgeleverd'];

const JobSummary = z
  .object({
    id: Uuid,
    title: z.string(),
    status: z.enum(STATUS),
    starts_on: z.string().nullable(),
    ends_on: z.string().nullable(),
    created_at: z.string(),
    customer: z.object({ id: Uuid, name: z.string() }),
    order_id: Uuid.nullable(),
  })
  .openapi('JobSummary');

const TimeEntry = z
  .object({
    id: Uuid,
    work_date: z.string(),
    hours: z.number().nullable().openapi({ description: 'Leeg zolang de timer loopt' }),
    started_at: z.string().nullable(),
    billable: z.boolean(),
    note: z.string().nullable(),
    project_task_id: Uuid.nullable(),
    invoiced: z.boolean(),
  })
  .openapi('TimeEntry');
const MaterialUsage = z
  .object({
    id: Uuid,
    item_id: Uuid.nullable(),
    description: z.string(),
    quantity: z.number(),
    unit: z.string(),
    unit_price: z.number().nullable(),
    billable: z.boolean(),
    order_line_id: Uuid.nullable(),
    invoiced: z.boolean(),
    created_at: z.string(),
  })
  .openapi('MaterialUsage');
// Begrote regel van de opdracht (uit de offerte) met wat er tot nu toe is geboekt.
const JobLine = z
  .object({
    id: Uuid,
    order_line_id: Uuid,
    item_id: Uuid.nullable(),
    kind: z.enum(['arbeid', 'materiaal', 'overig']),
    description: z.string(),
    budget_quantity: z.number(),
    unit: z.string(),
    unit_price: z.number(),
    vat_rate: z.number(),
    position: z.number(),
    done: z.boolean(),
    actual_quantity: z.number().openapi({ description: 'Arbeid: geboekte uren. Anders: geboekte hoeveelheid.' }),
  })
  .openapi('JobLine');
const BILLING = ['offerte', 'nacalculatie'] as const;

const Job = JobSummary.extend({
  billing: z.enum(BILLING).openapi({ description: 'Factureren op basis van de offerte of nacalculatie (werkelijke aantallen)' }),
  tasks: z.array(JobLine),
  site_address: Address.nullable(),
  customer: z.object({ id: Uuid, name: z.string(), phone: z.string().nullable(), address: Address.nullable() }),
  order: z.object({ id: Uuid, number: z.string().nullable(), title: z.string().nullable() }).nullable(),
  time_entries: z.array(TimeEntry),
  materials: z.array(MaterialUsage),
  invoices: z.array(z.object({ id: Uuid, number: z.string().nullable(), status: z.string(), total_incl: z.number().nullable() })),
  total_hours: z.number(),
  uninvoiced_billable_hours: z.number(),
}).openapi('Job');

const NewJob = z
  .object({
    customer_id: Uuid,
    title: z.string().trim().min(1, 'Geef de opdracht een naam'),
    site_address: Address.optional().openapi({ description: 'Standaard het adres van de klant' }),
    starts_on: z.iso.date().optional(),
    ends_on: z.iso.date().optional(),
  })
  .openapi('NewJob');
const JobUpdate = z
  .object({
    title: z.string().trim().min(1).optional(),
    status: z.enum(STATUS).optional(),
    site_address: Address.nullable().optional(),
    starts_on: z.iso.date().nullable().optional(),
    ends_on: z.iso.date().nullable().optional(),
    billing: z.enum(BILLING).optional(),
  })
  .openapi('JobUpdate');

const NewTimeEntry = z
  .object({
    hours: z.number().positive().max(24),
    work_date: z.iso.date().optional(),
    billable: z.boolean().optional().openapi({ description: 'Standaard: ja zonder offerte, nee met offerte' }),
    note: z.string().optional(),
    item_id: Uuid.optional().openapi({ description: 'Ander uurtarief dan het standaardtarief' }),
    project_task_id: Uuid.optional().openapi({ description: 'Projecttaak waarop de uren worden geboekt' }),
  })
  .openapi('NewTimeEntry');
const NewMaterial = z
  .object({
    item_id: Uuid.optional(),
    description: z.string().optional().openapi({ description: 'Verplicht zonder artikel' }),
    quantity: z.number().positive(),
    unit: z.string().optional(),
    unit_price: z.number().nonnegative().optional().openapi({ description: 'Standaard de verkoopprijs van het artikel' }),
    billable: z.boolean().optional(),
    order_line_id: Uuid.optional().openapi({ description: 'Materiaalregel van de bevestigde order' }),
  })
  .openapi('NewMaterial');
const NewTask = z.object({
  order_line_id: Uuid,
  description: z.string().trim().min(1).max(240).optional(),
}).openapi('NewProjectTask');
const TaskUpdate = z.object({ done: z.boolean().optional(), description: z.string().trim().min(1).max(240).optional() })
  .refine((value) => Object.keys(value).length > 0);

const Params = TenantParams.extend({ jobId: pathId('jobId') });
const EntryParams = Params.extend({ entryId: pathId('entryId') });
const UsageParams = Params.extend({ usageId: pathId('usageId') });

const SELECT = `id, title, status, starts_on, ends_on, created_at, order_id:quote_id, site_address, billing,
  customer:customers(id, name, phone, address), order:quotes(id, number, title),
  lines:project_tasks(id, order_line_id:quote_line_id, item_id, kind, description, budget_quantity, unit, unit_price, vat_rate, position, done),
  time_entries(id, work_date, hours, started_at, billable, note, project_task_id:job_line_id, invoice_line_id),
  material_usages(id, item_id, description, quantity, unit, unit_price, billable, order_line_id, invoice_line_id, created_at),
  invoices(id, number, status, total_incl)`;

async function loadJob(db: Db, tenantId: string, jobId: string): Promise<z.infer<typeof Job>> {
  const { data, error } = await db
    .from('projects')
    .select(SELECT)
    .eq('tenant_id', tenantId)
    .eq('id', jobId)
    .order('work_date', { referencedTable: 'time_entries', ascending: false })
    .order('created_at', { referencedTable: 'material_usages', ascending: false })
    .order('position', { referencedTable: 'project_tasks' })
    .single();
  if (error) dbError(error);
  type Raw = Record<string, unknown> & {
    time_entries: (Omit<z.infer<typeof TimeEntry>, 'invoiced'> & { invoice_line_id: string | null })[];
    material_usages: (Omit<z.infer<typeof MaterialUsage>, 'invoiced'> & { invoice_line_id: string | null })[];
  };
  const { time_entries, material_usages, lines, ...job } = data as unknown as Raw & { lines: Omit<z.infer<typeof JobLine>, 'actual_quantity'>[] };
  const entries = time_entries.map(({ invoice_line_id, ...e }) => ({ ...e, invoiced: invoice_line_id !== null }));
  return {
    ...(job as unknown as Omit<z.infer<typeof Job>, 'time_entries' | 'materials' | 'lines' | 'total_hours' | 'uninvoiced_billable_hours'>),
    tasks: lines.map((l) => ({
      ...l,
      actual_quantity: round2(
        entries.filter((e) => e.project_task_id === l.id).reduce((sum, e) => sum + (e.hours ?? 0), 0),
      ),
    })),
    time_entries: entries,
    materials: material_usages.map(({ invoice_line_id, ...m }) => ({ ...m, invoiced: invoice_line_id !== null })),
    total_hours: round2(entries.reduce((s, e) => s + (e.hours ?? 0), 0)),
    uninvoiced_billable_hours: round2(entries.filter((e) => e.billable && !e.invoiced).reduce((s, e) => s + (e.hours ?? 0), 0)),
  };
}

// Bij nacalculatie zijn geboekte uren en materiaal factureerbaar; bij factureren op basis van de offerte zitten ze al in de offerte.
async function defaultBillable(db: Db, tenantId: string, jobId: string) {
  const { data, error } = await db.from('projects').select('billing, status').eq('tenant_id', tenantId).eq('id', jobId).single();
  if (error) dbError(error);
  if (data.status === 'gefactureerd' || data.status === 'geannuleerd')
    throw new HTTPException(409, { message: 'Deze opdracht is al afgesloten' });
  return data.billing === 'nacalculatie';
}

// Een begrote regel hoort bij precies deze opdracht.
async function jobLine(db: Db, tenantId: string, jobId: string, lineId: string) {
  const { data, error } = await db
    .from('project_tasks')
    .select('id, item_id, kind, description, unit, unit_price')
    .eq('tenant_id', tenantId)
    .eq('job_id', jobId)
    .eq('id', lineId)
    .maybeSingle();
  if (error) dbError(error);
  if (!data) throw new HTTPException(404, { message: 'Regel niet gevonden op deze opdracht' });
  return data as { id: string; item_id: string | null; kind: string; description: string; unit: string; unit_price: number };
}

export function registerJobs(app: App) {
  app.openapi(
    createRoute({
      method: 'post',
      path: '/tenants/{tenantId}/projects/{jobId}/tasks',
      summary: 'Extra projecttaak toevoegen aan een arbeidsregel van de order',
      security: [{ bearer: [] }],
      request: { params: Params, body: body(NewTask) },
      responses: { 201: json(Job, 'Projecttaak toegevoegd'), ...errors, ...notFound, ...conflict },
    }),
    async (c) => {
      const { tenantId, jobId } = c.req.valid('param');
      const input = c.req.valid('json');
      const project = await c.var.db.from('projects').select('quote_id, status').eq('tenant_id', tenantId).eq('id', jobId).single();
      if (project.error) dbError(project.error);
      if (!project.data.quote_id || ['gefactureerd', 'geannuleerd'].includes(project.data.status)) {
        throw new HTTPException(409, { message: 'Dit project kan geen taak op een orderregel krijgen' });
      }
      const line = await c.var.db.from('quote_lines')
        .select('id, item_id, description, quantity, unit, unit_price, vat_rate')
        .eq('tenant_id', tenantId).eq('quote_id', project.data.quote_id).eq('id', input.order_line_id).single();
      if (line.error) dbError(line.error);
      let isLabor = ['uur', 'uren', 'dag', 'dagen'].includes(line.data.unit.toLowerCase());
      if (line.data.item_id) {
        const item = await c.var.db.from('items').select('kind').eq('tenant_id', tenantId).eq('id', line.data.item_id).maybeSingle();
        if (item.error) dbError(item.error);
        isLabor = item.data?.kind === 'arbeid';
      }
      if (!isLabor) throw new HTTPException(400, { message: 'Alleen een arbeidsregel kan een projecttaak krijgen' });

      const existing = await c.var.db.from('project_tasks').select('position').eq('tenant_id', tenantId).eq('job_id', jobId);
      if (existing.error) dbError(existing.error);
      const position = Math.max(0, ...((existing.data ?? []) as { position: number }[]).map((task) => task.position)) + 1;
      const { error } = await c.var.db.from('project_tasks').insert({
        tenant_id: tenantId, job_id: jobId, quote_line_id: line.data.id, item_id: line.data.item_id,
        kind: 'arbeid', description: input.description ?? line.data.description,
        budget_quantity: 0, unit: line.data.unit, unit_price: line.data.unit_price,
        vat_rate: line.data.vat_rate, position,
      });
      if (error) dbError(error);
      return c.json(await loadJob(c.var.db, tenantId, jobId), 201);
    },
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/tenants/{tenantId}/projects/{jobId}/tasks/{entryId}',
      summary: 'Projecttaak afvinken of heropenen',
      security: [{ bearer: [] }],
      request: { params: EntryParams, body: body(TaskUpdate) },
      responses: { 200: json(Job, 'Projecttaak bijgewerkt'), ...errors, ...notFound },
    }),
    async (c) => {
      const { tenantId, jobId, entryId } = c.req.valid('param');
      const { data, error } = await c.var.db.from('project_tasks').update(c.req.valid('json'))
        .eq('tenant_id', tenantId).eq('job_id', jobId).eq('id', entryId).select('id');
      if (error) dbError(error);
      if (!data.length) throw new HTTPException(404, { message: 'Projecttaak niet gevonden' });
      return c.json(await loadJob(c.var.db, tenantId, jobId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/tenants/{tenantId}/projects',
      security: [{ bearer: [] }],
      request: {
        params: TenantParams,
        query: z.object({
          status: z.enum([...STATUS, 'open']).optional().openapi({ description: '"open" = gepland, bezig of opgeleverd' }),
          customer_id: Uuid.optional(),
          search: z.string().optional(),
        }),
      },
      responses: { 200: json(z.array(JobSummary), 'Opdrachten'), ...errors },
    }),
    async (c) => {
      const { tenantId } = c.req.valid('param');
      const { status, customer_id } = c.req.valid('query');
      const term = searchTerm(c.req.valid('query').search);
      let query = c.var.db
        .from('projects')
        .select('id, title, status, starts_on, ends_on, created_at, order_id:quote_id, customer:customers(id, name)')
        .eq('tenant_id', tenantId);
      if (status === 'open') query = query.in('status', OPEN);
      else if (status) query = query.eq('status', status);
      if (customer_id) query = query.eq('customer_id', customer_id);
      if (term) {
        const { data: matchingCustomers, error: customerError } = await c.var.db
          .from('customers')
          .select('id')
          .eq('tenant_id', tenantId)
          .is('archived_at', null)
          .or(`name.ilike.*${term}*,email.ilike.*${term}*,phone.ilike.*${term}*`);
        if (customerError) dbError(customerError);
        const customerIds = (matchingCustomers ?? []).map((customer) => customer.id);
        query = customerIds.length
          ? query.or(`title.ilike.*${term}*,customer_id.in.(${customerIds.join(',')})`)
          : query.ilike('title', `%${term}%`);
      }
      const { data, error } = await query
        .order('starts_on', { ascending: true, nullsFirst: false })
        .order('created_at', { ascending: false });
      if (error) dbError(error);
      return c.json(data as unknown as z.infer<typeof JobSummary>[], 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/tenants/{tenantId}/projects',
      summary: 'Legacy route; projecten ontstaan uit bevestigde arbeidsorders',
      security: [{ bearer: [] }],
      request: { params: TenantParams, body: body(NewJob) },
      responses: { 409: json(z.object({ error: z.string() }), 'Projecten ontstaan alleen uit bevestigde orders'), ...errors },
    }),
    async () => {
      throw new HTTPException(409, { message: 'Een project ontstaat alleen na akkoord op een order met arbeidsregels.' });
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/tenants/{tenantId}/projects/{jobId}',
      security: [{ bearer: [] }],
      request: { params: Params },
      responses: { 200: json(Job, 'Opdracht met uren, materiaal en facturen'), ...errors, ...notFound },
    }),
    async (c) => {
      const { tenantId, jobId } = c.req.valid('param');
      return c.json(await loadJob(c.var.db, tenantId, jobId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/tenants/{tenantId}/projects/{jobId}',
      security: [{ bearer: [] }],
      request: { params: Params, body: body(JobUpdate) },
      responses: { 200: json(Job, 'Bijgewerkt'), ...errors, ...notFound },
    }),
    async (c) => {
      const { tenantId, jobId } = c.req.valid('param');
      const patch = c.req.valid('json');
      const { data, error } = await c.var.db
        .from('projects')
        .update(patch)
        .eq('tenant_id', tenantId)
        .eq('id', jobId)
        .select('id')
        .single();
      if (error) dbError(error);
      // Andere factureerwijze: nog niet gefactureerde uren en materiaal op begrote regels volgen mee.
      if (patch.billing) {
        const billable = patch.billing === 'nacalculatie';
        const timeSync = await c.var.db.from('time_entries').update({ billable }).eq('tenant_id', tenantId).eq('job_id', jobId)
          .not('job_line_id', 'is', null).is('invoice_line_id', null);
        if (timeSync.error) dbError(timeSync.error);
        const materialSync = await c.var.db.from('material_usages').update({ billable }).eq('tenant_id', tenantId).eq('job_id', jobId)
          .not('order_line_id', 'is', null).is('invoice_line_id', null);
        if (materialSync.error) dbError(materialSync.error);
      }
      return c.json(await loadJob(c.var.db, tenantId, data.id), 200);
    },
  );

  // Uren achteraf invullen.
  app.openapi(
    createRoute({
      method: 'post',
      path: '/tenants/{tenantId}/projects/{jobId}/time-entries',
      security: [{ bearer: [] }],
      request: { params: Params, body: body(NewTimeEntry) },
      responses: { 201: json(Job, 'Uren geboekt'), ...errors, ...notFound, ...conflict },
    }),
    async (c) => {
      const { tenantId, jobId } = c.req.valid('param');
      const entry = c.req.valid('json');
      const billable = entry.billable ?? (await defaultBillable(c.var.db, tenantId, jobId));
      let projectTaskId = entry.project_task_id;
      if (!projectTaskId) {
        const firstTask = await c.var.db.from('project_tasks').select('id').eq('tenant_id', tenantId)
          .eq('job_id', jobId).eq('kind', 'arbeid').order('position').limit(1).maybeSingle();
        if (firstTask.error) dbError(firstTask.error);
        projectTaskId = firstTask.data?.id;
      }
      const line = projectTaskId ? await jobLine(c.var.db, tenantId, jobId, projectTaskId) : null;
      if (line && line.kind !== 'arbeid') throw new HTTPException(400, { message: 'Uren boek je op een arbeidsregel' });
      const { project_task_id, ...entryFields } = entry;
      const { error } = await c.var.db
        .from('time_entries')
        .insert({ ...entryFields, job_line_id: projectTaskId, item_id: entry.item_id ?? line?.item_id ?? undefined, billable, tenant_id: tenantId, job_id: jobId, source: 'app' });
      if (error) dbError(error);
      return c.json(await loadJob(c.var.db, tenantId, jobId), 201);
    },
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/tenants/{tenantId}/projects/{jobId}/time-entries/{entryId}',
      security: [{ bearer: [] }],
      request: { params: EntryParams, body: body(NewTimeEntry.partial()) },
      responses: { 200: json(Job, 'Bijgewerkt'), ...errors, ...notFound, ...conflict },
    }),
    async (c) => {
      const { tenantId, jobId, entryId } = c.req.valid('param');
      const patch = c.req.valid('json');
      const { project_task_id, ...fields } = patch;
      const { data, error } = await c.var.db
        .from('time_entries')
        .update({ ...fields, ...(project_task_id !== undefined ? { job_line_id: project_task_id } : {}) })
        .eq('tenant_id', tenantId)
        .eq('job_id', jobId)
        .eq('id', entryId)
        .is('invoice_line_id', null)
        .select('id');
      if (error) dbError(error);
      if (!data.length) throw new HTTPException(409, { message: 'Gefactureerde uren pas je niet meer aan' });
      return c.json(await loadJob(c.var.db, tenantId, jobId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/tenants/{tenantId}/projects/{jobId}/time-entries/{entryId}',
      security: [{ bearer: [] }],
      request: { params: EntryParams },
      responses: { 200: json(Job, 'Verwijderd'), ...errors, ...conflict },
    }),
    async (c) => {
      const { tenantId, jobId, entryId } = c.req.valid('param');
      const { data, error } = await c.var.db
        .from('time_entries')
        .delete()
        .eq('tenant_id', tenantId)
        .eq('job_id', jobId)
        .eq('id', entryId)
        .is('invoice_line_id', null)
        .select('id');
      if (error) dbError(error);
      if (!data.length) throw new HTTPException(409, { message: 'Gefactureerde uren verwijder je niet' });
      return c.json(await loadJob(c.var.db, tenantId, jobId), 200);
    },
  );

  // Materiaal op de klus; bij een artikel met voorraad boekt de database af.
  app.openapi(
    createRoute({
      method: 'post',
      path: '/tenants/{tenantId}/projects/{jobId}/materials',
      security: [{ bearer: [] }],
      request: { params: Params, body: body(NewMaterial) },
      responses: { 201: json(Job, 'Materiaal geboekt'), ...errors, ...notFound, ...conflict, ...invalid },
    }),
    async (c) => {
      const { tenantId, jobId } = c.req.valid('param');
      const m = c.req.valid('json');
      const billable = m.billable ?? (await defaultBillable(c.var.db, tenantId, jobId));
      let { description, unit, unit_price } = m;
      let item_id = m.item_id;
      if (m.order_line_id) {
        const project = await c.var.db.from('projects').select('quote_id').eq('tenant_id', tenantId).eq('id', jobId).single();
        if (project.error) dbError(project.error);
        if (!project.data.quote_id) throw new HTTPException(409, { message: 'Materiaal moet bij een order horen' });
        const line = await c.var.db.from('quote_lines')
          .select('id, item_id, description, unit, unit_price, is_note')
          .eq('tenant_id', tenantId).eq('quote_id', project.data.quote_id).eq('id', m.order_line_id).single();
        if (line.error) dbError(line.error);
        if (line.data.is_note) throw new HTTPException(400, { message: 'Een opmerking is geen materiaalregel' });
        if (line.data.item_id) {
          const item = await c.var.db.from('items').select('kind').eq('tenant_id', tenantId).eq('id', line.data.item_id).maybeSingle();
          if (item.error) dbError(item.error);
          if (item.data?.kind === 'arbeid') throw new HTTPException(400, { message: 'Op een arbeidsregel boek je uren' });
        } else if (['uur', 'uren', 'dag', 'dagen'].includes(line.data.unit.toLowerCase())) {
          throw new HTTPException(400, { message: 'Op een arbeidsregel boek je uren' });
        }
        item_id ??= line.data.item_id ?? undefined;
        description ??= line.data.description;
        unit ??= line.data.unit;
        unit_price ??= line.data.unit_price;
      }
      if (item_id) {
        const item = await c.var.db
          .from('items')
          .select('name, brand, unit, sale_price')
          .eq('tenant_id', tenantId)
          .eq('id', item_id)
          .single();
        if (item.error) dbError(item.error);
        description ??= [item.data.brand, item.data.name].filter(Boolean).join(' ');
        unit ??= item.data.unit as string;
        unit_price ??= item.data.sale_price as number;
      }
      if (!description || !unit) throw new HTTPException(400, { message: 'Kies een artikel of geef omschrijving en eenheid' });
      const { error } = await c.var.db.from('material_usages').insert({
        tenant_id: tenantId,
        job_id: jobId,
        item_id,
        order_line_id: m.order_line_id,
        description,
        quantity: m.quantity,
        unit,
        unit_price,
        billable,
        source: 'app',
      });
      if (error) dbError(error);
      return c.json(await loadJob(c.var.db, tenantId, jobId), 201);
    },
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/tenants/{tenantId}/projects/{jobId}/materials/{usageId}',
      summary: 'Materiaal weghalen; voorraad wordt teruggeboekt',
      security: [{ bearer: [] }],
      request: { params: UsageParams },
      responses: { 200: json(Job, 'Verwijderd'), ...errors, ...conflict },
    }),
    async (c) => {
      const { tenantId, jobId, usageId } = c.req.valid('param');
      const { data, error } = await c.var.db
        .from('material_usages')
        .delete()
        .eq('tenant_id', tenantId)
        .eq('job_id', jobId)
        .eq('id', usageId)
        .is('invoice_line_id', null)
        .select('id');
      if (error) dbError(error);
      if (!data.length) throw new HTTPException(409, { message: 'Gefactureerd materiaal verwijder je niet' });
      return c.json(await loadJob(c.var.db, tenantId, jobId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/tenants/{tenantId}/projects/{jobId}/invoice',
      summary: 'Conceptfactuur maken: offerteregels plus factureerbare uren en materiaal',
      security: [{ bearer: [] }],
      request: { params: Params },
      responses: { 201: json(z.object({ invoice_id: Uuid }), 'Conceptfactuur'), ...errors, ...notFound, ...conflict },
    }),
    async (c) => {
      const { tenantId, jobId } = c.req.valid('param');
      const { data, error } = await c.var.db
        .rpc('create_invoice_from_job', { p_tenant: tenantId, p_job: jobId })
        .single<{ id: string }>();
      if (error) dbError(error);
      return c.json({ invoice_id: data.id }, 201);
    },
  );
}
