import { createRoute, z } from '@hono/zod-openapi';
import { HTTPException } from 'hono/http-exception';
import { dbError } from '../errors.js';
import { TenantParams, Uuid, errors } from '../schemas.js';
import { toEmployee } from './employees.js';
import { body, conflict, invalid, json, notFound, pathId, round2, type App, type Db } from './common.js';

// Planning: blokken (periode + uren) van een opdracht, per medewerker op een tijdlijn.
// Een begrote regel van een opdracht kan over meerdere blokken verdeeld worden.

const Block = z
  .object({
    id: Uuid,
    project_id: Uuid,
    project_task_id: Uuid.nullable(),
    assignee_id: Uuid.nullable().openapi({ description: 'Leeg = nog niet aan iemand toegewezen' }),
    starts_on: z.string(),
    ends_on: z.string(),
    hours: z.number(),
    note: z.string().nullable(),
  })
  .openapi('PlanningBlock');

const PlanningJob = z
  .object({
    id: Uuid,
    title: z.string(),
    status: z.string(),
    starts_on: z.string().nullable(),
    ends_on: z.string().nullable(),
    customer: z.object({ id: Uuid, name: z.string() }),
    tasks: z.array(
      z.object({
        id: Uuid,
        kind: z.enum(['arbeid', 'materiaal', 'overig']),
        description: z.string(),
        unit: z.string(),
        budget_quantity: z.number(),
        done: z.boolean(),
      }),
    ),
  })
  .openapi('PlanningJob');

const Planning = z
  .object({
    members: z.array(
      z.object({
        id: Uuid,
        name: z.string(),
        phone: z.string().nullable(),
        email: z.string().nullable(),
        avatar_url: z.string().nullable(),
        user_id: Uuid.nullable(),
      }),
    ),
    projects: z.array(PlanningJob),
    blocks: z.array(Block),
  })
  .openapi('Planning');

const NewBlock = z
  .object({
    project_id: Uuid,
    project_task_id: Uuid.optional(),
    assignee_id: Uuid.nullable().optional(),
    starts_on: z.iso.date(),
    ends_on: z.iso.date().optional().openapi({ description: 'Standaard gelijk aan de startdatum' }),
    hours: z.number().positive().max(999).optional(),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .openapi('NewPlanningBlock');
const BlockUpdate = z
  .object({
    assignee_id: Uuid.nullable().optional(),
    starts_on: z.iso.date().optional(),
    ends_on: z.iso.date().optional(),
    hours: z.number().positive().max(999).optional(),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .openapi('PlanningBlockUpdate');

const BlockParams = TenantParams.extend({ blockId: pathId('blockId') });
const BLOCK_COLUMNS = 'id, project_id:job_id, project_task_id:job_line_id, assignee_id, starts_on, ends_on, hours, note';

// De periode van de opdracht omvat alle blokken: ligt een blok erbuiten, dan wordt de periode groter.
// (Een periode die de gebruiker ruimer heeft gezet, blijft staan.)
async function syncJobDates(db: Db, tenantId: string, jobId: string) {
  const [blocks, job] = await Promise.all([
    db.from('planning_blocks').select('starts_on, ends_on').eq('tenant_id', tenantId).eq('job_id', jobId),
    db.from('projects').select('starts_on, ends_on').eq('tenant_id', tenantId).eq('id', jobId).single(),
  ]);
  if (blocks.error) dbError(blocks.error);
  if (job.error) dbError(job.error);
  const rows = (blocks.data ?? []) as { starts_on: string; ends_on: string }[];
  if (!rows.length) return;
  const current = job.data as { starts_on: string | null; ends_on: string | null };
  const min = rows.reduce((m, r) => (r.starts_on < m ? r.starts_on : m), rows[0]!.starts_on);
  const max = rows.reduce((m, r) => (r.ends_on > m ? r.ends_on : m), rows[0]!.ends_on);
  const starts_on = current.starts_on && current.starts_on < min ? current.starts_on : min;
  const ends_on = current.ends_on && current.ends_on > max ? current.ends_on : max;
  if (starts_on === current.starts_on && ends_on === current.ends_on) return;
  const update = await db.from('projects').update({ starts_on, ends_on }).eq('tenant_id', tenantId).eq('id', jobId);
  if (update.error) dbError(update.error);
}

export function registerPlanning(app: App) {
  app.openapi(
    createRoute({
      method: 'get',
      path: '/tenants/{tenantId}/planning',
      summary: 'Projectplanning: medewerkers, projecten met taken en alle blokken',
      security: [{ bearer: [] }],
      request: { params: TenantParams },
      responses: { 200: json(Planning, 'Planning'), ...errors },
    }),
    async (c) => {
      const { tenantId } = c.req.valid('param');
      const db = c.var.db;
      const [members, projects, blocks] = await Promise.all([
        db.from('employees').select('id, name, phone, email, avatar_path, user_id, archived_at').eq('tenant_id', tenantId).order('name'),
        db
          .from('projects')
          .select('id, title, status, starts_on, ends_on, customer:customers(id, name), tasks:project_tasks(id, kind, description, unit, budget_quantity, position, done)')
          .eq('tenant_id', tenantId)
          .in('status', ['gepland', 'bezig', 'opgeleverd'])
          .order('created_at', { ascending: false })
          .order('position', { referencedTable: 'project_tasks' }),
        db.from('planning_blocks').select(BLOCK_COLUMNS).eq('tenant_id', tenantId).order('starts_on'),
      ]);
      for (const r of [members, projects, blocks]) if (r.error) dbError(r.error);
      return c.json({
        // Gearchiveerde medewerkers verdwijnen van het bord, behalve als er nog blokken aan hangen.
        members: ((members.data ?? []) as unknown as (Parameters<typeof toEmployee>[1])[])
          .filter((e) => !e.archived_at || (blocks.data ?? []).some((b) => (b as { assignee_id: string | null }).assignee_id === e.id))
          .map((e) => {
            const { avatar_url, id, name, phone, email, user_id } = toEmployee(db, e);
            return { id, name, phone, email, avatar_url, user_id };
          }),
        projects: (projects.data ?? []) as unknown as z.infer<typeof Planning>['projects'],
        blocks: ((blocks.data ?? []) as z.infer<typeof Block>[]).map((b) => ({ ...b, hours: round2(Number(b.hours)) })),
      }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/tenants/{tenantId}/planning/blocks',
      summary: 'Blok inplannen',
      security: [{ bearer: [] }],
      request: { params: TenantParams, body: body(NewBlock) },
      responses: { 201: json(Block, 'Ingepland'), ...errors, ...conflict, ...invalid },
    }),
    async (c) => {
      const { tenantId } = c.req.valid('param');
      const input = c.req.valid('json');
      const ends_on = input.ends_on ?? input.starts_on;
      if (ends_on < input.starts_on) throw new HTTPException(400, { message: 'Het einde ligt voor de start' });
      const project = await c.var.db.from('projects').select('status').eq('tenant_id', tenantId).eq('id', input.project_id).maybeSingle();
      if (project.error) dbError(project.error);
      if (!project.data) throw new HTTPException(404, { message: 'Project niet gevonden' });
      if (['gefactureerd', 'geannuleerd'].includes(project.data.status)) throw new HTTPException(409, { message: 'Dit project is afgesloten' });
      if (input.project_task_id) {
        const task = await c.var.db.from('project_tasks').select('done').eq('tenant_id', tenantId)
          .eq('job_id', input.project_id).eq('id', input.project_task_id).maybeSingle();
        if (task.error) dbError(task.error);
        if (!task.data) throw new HTTPException(404, { message: 'Projecttaak niet gevonden' });
        if (task.data.done) throw new HTTPException(409, { message: 'Een afgeronde taak kan niet worden ingepland' });
      }
      const { data, error } = await c.var.db
        .from('planning_blocks')
        .insert({
          job_id: input.project_id,
          job_line_id: input.project_task_id,
          assignee_id: input.assignee_id ?? null,
          starts_on: input.starts_on,
          ends_on,
          hours: input.hours,
          note: input.note,
          tenant_id: tenantId,
        })
        .select(BLOCK_COLUMNS)
        .single();
      if (error) dbError(error);
      await syncJobDates(c.var.db, tenantId, input.project_id);
      return c.json({ ...(data as z.infer<typeof Block>), hours: round2(Number((data as { hours: number }).hours)) }, 201);
    },
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/tenants/{tenantId}/planning/blocks/{blockId}',
      summary: 'Blok verplaatsen, vergroten of verkleinen',
      security: [{ bearer: [] }],
      request: { params: BlockParams, body: body(BlockUpdate) },
      responses: { 200: json(Block, 'Bijgewerkt'), ...errors, ...notFound, ...conflict },
    }),
    async (c) => {
      const { tenantId, blockId } = c.req.valid('param');
      const { data, error } = await c.var.db
        .from('planning_blocks')
        .update(c.req.valid('json'))
        .eq('tenant_id', tenantId)
        .eq('id', blockId)
        .select(`${BLOCK_COLUMNS}`)
        .single();
      if (error) dbError(error);
      const block = data as z.infer<typeof Block>;
      await syncJobDates(c.var.db, tenantId, block.project_id);
      return c.json({ ...block, hours: round2(Number(block.hours)) }, 200);
    },
  );

  // Hele opdracht naar een andere periode: de opdracht en al haar blokken schuiven evenveel dagen op.
  app.openapi(
    createRoute({
      method: 'post',
      path: '/tenants/{tenantId}/planning/projects/{projectId}/shift',
      summary: 'Project en al zijn blokken een aantal dagen verschuiven',
      security: [{ bearer: [] }],
      request: { params: TenantParams.extend({ projectId: pathId('projectId') }), body: body(z.object({ days: z.number().int().min(-3650).max(3650) })) },
      responses: { 200: json(z.object({ ok: z.literal(true) }), 'Verschoven'), ...errors, ...notFound },
    }),
    async (c) => {
      const { tenantId, projectId } = c.req.valid('param');
      const { error } = await c.var.db.rpc('shift_job_planning', { p_tenant: tenantId, p_job: projectId, p_days: c.req.valid('json').days });
      if (error) dbError(error);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/tenants/{tenantId}/planning/blocks/{blockId}',
      summary: 'Blok uit de planning halen',
      security: [{ bearer: [] }],
      request: { params: BlockParams },
      responses: { 204: { description: 'Verwijderd' }, ...errors, ...notFound },
    }),
    async (c) => {
      const { tenantId, blockId } = c.req.valid('param');
      const { data, error } = await c.var.db.from('planning_blocks').delete().eq('tenant_id', tenantId).eq('id', blockId).select('project_id:job_id');
      if (error) dbError(error);
      if (!data.length) throw new HTTPException(404, { message: 'Blok niet gevonden' });
      await syncJobDates(c.var.db, tenantId, (data[0] as { project_id: string }).project_id);
      return c.body(null, 204);
    },
  );
}
