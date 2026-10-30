import { createRoute, z } from '@hono/zod-openapi';
import { createClient } from '@supabase/supabase-js';
import { HTTPException } from 'hono/http-exception';
import { dbError } from '../errors.js';
import { env } from '../env.js';
import { ErrorBody, TenantParams, Uuid, errors } from '../schemas.js';
import { body, conflict, json, notFound, pathId, type App, type Db } from './common.js';

// Medewerkers: naam, mobiel, e-mail en foto. De planning gebruikt ze. Met een wachtwoord erbij krijgt een medewerker
// ook een inlogaccount (en wordt lid van het bedrijf); zonder wachtwoord is het alleen iemand die je kunt inplannen.

const ROLES = ['admin', 'medewerker', 'boekhouder'] as const;

const Employee = z
  .object({
    id: Uuid,
    name: z.string(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    avatar_url: z.string().nullable(),
    user_id: Uuid.nullable().openapi({ description: 'Gebruiker met account, als deze medewerker kan inloggen' }),
    archived_at: z.string().nullable(),
  })
  .openapi('Employee');

const NewEmployee = z
  .object({
    name: z.string().trim().min(1, 'Naam is verplicht').max(120),
    phone: z.string().trim().max(40).optional(),
    email: z.email('Ongeldig e-mailadres').optional(),
    password: z.string().min(8, 'Een wachtwoord heeft minimaal 8 tekens').max(72).optional().openapi({ description: 'Met wachtwoord (en e-mail) krijgt de medewerker een inlogaccount' }),
    role: z.enum(ROLES).optional().openapi({ description: 'Rol van het account; standaard medewerker' }),
  })
  .openapi('NewEmployee');
const EmployeeUpdate = z
  .object({
    name: z.string().trim().min(1, 'Naam is verplicht').max(120).optional(),
    phone: z.string().trim().max(40).nullable().optional(),
    email: z.email('Ongeldig e-mailadres').nullable().optional(),
    archived: z.boolean().optional().openapi({ description: 'true = archiveren, false = weer actief maken' }),
    password: z.string().min(8, 'Een wachtwoord heeft minimaal 8 tekens').max(72).optional().openapi({ description: 'Nieuw wachtwoord, of een account aanmaken als er nog geen is' }),
    role: z.enum(ROLES).optional().openapi({ description: 'Rol bij het aanmaken van een account' }),
  })
  .openapi('EmployeeUpdate');

const Params = TenantParams.extend({ employeeId: pathId('employeeId') });
const COLUMNS = 'id, name, phone, email, avatar_path, user_id, archived_at';
const AVATAR_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

type Row = Omit<z.infer<typeof Employee>, 'avatar_url'> & { avatar_path: string | null };
export const toEmployee = (db: Db, { avatar_path, ...e }: Row): z.infer<typeof Employee> => ({
  ...e,
  avatar_url: avatar_path ? db.storage.from('avatars').getPublicUrl(avatar_path).data.publicUrl : null,
});

// Accounts aanmaken kan alleen met de secret key van Supabase; die staat alleen op de server.
function adminClient() {
  if (!env.supabaseSecretKey) {
    throw new HTTPException(503, { message: 'Inlogaccounts aanmaken is niet ingesteld: zet SUPABASE_SECRET_KEY in api/.env en herstart de API.' });
  }
  return createClient(env.supabaseUrl, env.supabaseSecretKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

// De admin-client omzeilt de beveiliging van de database, dus controleer hier zelf wie het vraagt.
async function requireAdmin(db: Db, tenantId: string, userId: string) {
  const { data, error } = await db.from('memberships').select('role').eq('tenant_id', tenantId).eq('user_id', userId).maybeSingle();
  if (error) dbError(error);
  if (!data || !['owner', 'admin'].includes(data.role as string)) {
    throw new HTTPException(403, { message: 'Alleen een eigenaar of beheerder kan inlogaccounts beheren' });
  }
}

// Maakt het inlogaccount, koppelt het aan de medewerker en maakt de gebruiker lid van het bedrijf.
async function createAccount(db: Db, tenantId: string, employeeId: string, email: string, password: string, role: (typeof ROLES)[number]) {
  const admin = adminClient();
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) {
    const exists = /already|registered|exists/i.test(created.error?.message ?? '');
    throw new HTTPException(exists ? 409 : 400, { message: exists ? 'Dit e-mailadres heeft al een account.' : (created.error?.message ?? 'Account aanmaken mislukt') });
  }
  const userId = created.data.user.id;
  const rollback = () => admin.auth.admin.deleteUser(userId);

  // Eerst de medewerker koppelen, zodat het aanmaken van het lidmaatschap geen tweede medewerker maakt.
  const link = await db.from('employees').update({ user_id: userId }).eq('tenant_id', tenantId).eq('id', employeeId);
  if (link.error) {
    await rollback();
    dbError(link.error);
  }
  const member = await admin.from('memberships').insert({ user_id: userId, tenant_id: tenantId, role });
  if (member.error) {
    await admin.from('employees').update({ user_id: null }).eq('tenant_id', tenantId).eq('id', employeeId);
    await rollback();
    dbError(member.error);
  }
  return userId;
}

export function registerEmployees(app: App) {
  app.openapi(
    createRoute({
      method: 'get',
      path: '/tenants/{tenantId}/employees',
      security: [{ bearer: [] }],
      request: { params: TenantParams, query: z.object({ archived: z.enum(['true', 'false']).optional().openapi({ description: 'true = ook gearchiveerde medewerkers' }) }) },
      responses: { 200: json(z.array(Employee), 'Medewerkers'), ...errors },
    }),
    async (c) => {
      const { tenantId } = c.req.valid('param');
      let query = c.var.db.from('employees').select(COLUMNS).eq('tenant_id', tenantId);
      if (c.req.valid('query').archived !== 'true') query = query.is('archived_at', null);
      const { data, error } = await query.order('name');
      if (error) dbError(error);
      return c.json((data as unknown as Row[]).map((e) => toEmployee(c.var.db, e)), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/tenants/{tenantId}/employees',
      summary: 'Medewerker toevoegen, eventueel met inlogaccount (eigenaar of beheerder)',
      security: [{ bearer: [] }],
      request: { params: TenantParams, body: body(NewEmployee) },
      responses: { 201: json(Employee, 'Aangemaakt'), ...errors, ...conflict, 503: json(ErrorBody, 'Accounts aanmaken is niet ingesteld') },
    }),
    async (c) => {
      const { tenantId } = c.req.valid('param');
      const { password, role, ...fields } = c.req.valid('json');
      if (password) {
        await requireAdmin(c.var.db, tenantId, c.var.userId);
        if (!fields.email) throw new HTTPException(400, { message: 'Vul een e-mailadres in; daarmee logt de medewerker in.' });
        adminClient();
      }
      const { data, error } = await c.var.db.from('employees').insert({ ...fields, tenant_id: tenantId }).select(COLUMNS).single();
      if (error) dbError(error);
      let row = data as unknown as Row;
      if (password) {
        try {
          const user_id = await createAccount(c.var.db, tenantId, row.id, fields.email!, password, role ?? 'medewerker');
          row = { ...row, user_id };
        } catch (e) {
          await adminClient().from('employees').delete().eq('tenant_id', tenantId).eq('id', row.id);
          throw e;
        }
      }
      return c.json(toEmployee(c.var.db, row), 201);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/tenants/{tenantId}/employees/{employeeId}',
      security: [{ bearer: [] }],
      request: { params: Params },
      responses: { 200: json(Employee, 'Medewerker'), ...errors, ...notFound },
    }),
    async (c) => {
      const { tenantId, employeeId } = c.req.valid('param');
      const { data, error } = await c.var.db.from('employees').select(COLUMNS).eq('tenant_id', tenantId).eq('id', employeeId).single();
      if (error) dbError(error);
      return c.json(toEmployee(c.var.db, data as unknown as Row), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/tenants/{tenantId}/employees/{employeeId}',
      summary: 'Medewerker wijzigen, archiveren, of een wachtwoord/account instellen',
      security: [{ bearer: [] }],
      request: { params: Params, body: body(EmployeeUpdate) },
      responses: { 200: json(Employee, 'Bijgewerkt'), ...errors, ...notFound, ...conflict, 503: json(ErrorBody, 'Accounts aanmaken is niet ingesteld') },
    }),
    async (c) => {
      const { tenantId, employeeId } = c.req.valid('param');
      const { archived, password, role, ...fields } = c.req.valid('json');
      const update = archived === undefined ? fields : { ...fields, archived_at: archived ? new Date().toISOString() : null };

      const before = await c.var.db.from('employees').select(COLUMNS).eq('tenant_id', tenantId).eq('id', employeeId).single();
      if (before.error) dbError(before.error);
      const current = before.data as unknown as Row;
      const emailChanged = !!fields.email && !!current.user_id && fields.email !== current.email;
      if (password || emailChanged) {
        await requireAdmin(c.var.db, tenantId, c.var.userId);
        adminClient();
      }

      let row = current;
      if (Object.keys(update).length) {
        const { data, error } = await c.var.db.from('employees').update(update).eq('tenant_id', tenantId).eq('id', employeeId).select(COLUMNS).single();
        if (error) dbError(error);
        row = data as unknown as Row;
      }

      // Hoort bij een account? Dan volgt het inlogadres het e-mailadres en kan het wachtwoord veranderen.
      if (row.user_id && (password || emailChanged)) {
        const result = await adminClient().auth.admin.updateUserById(row.user_id, {
          ...(password ? { password } : {}),
          ...(emailChanged ? { email: fields.email!, email_confirm: true } : {}),
        });
        if (result.error) throw new HTTPException(400, { message: result.error.message });
      } else if (password) {
        if (!row.email) throw new HTTPException(400, { message: 'Vul een e-mailadres in; daarmee logt de medewerker in.' });
        const user_id = await createAccount(c.var.db, tenantId, employeeId, row.email, password, role ?? 'medewerker');
        row = { ...row, user_id };
      }
      return c.json(toEmployee(c.var.db, row), 200);
    },
  );

  // Foto als multipart-upload (veld "file"); alleen owner/admin, max 2 MB.
  app.openapi(
    createRoute({
      method: 'post',
      path: '/tenants/{tenantId}/employees/{employeeId}/avatar',
      summary: 'Foto uploaden',
      security: [{ bearer: [] }],
      request: {
        params: Params,
        body: { content: { 'multipart/form-data': { schema: z.object({ file: z.any().openapi({ type: 'string', format: 'binary' }) }) } } },
      },
      responses: {
        200: json(Employee, 'Foto opgeslagen'),
        ...errors,
        ...notFound,
        400: json(ErrorBody, 'Geen of ongeldig bestand'),
      },
    }),
    async (c) => {
      const { tenantId, employeeId } = c.req.valid('param');
      const form = await c.req.parseBody();
      const file = form.file;
      if (!(file instanceof File)) throw new HTTPException(400, { message: 'Stuur de foto mee in het veld "file"' });
      const ext = AVATAR_TYPES[file.type];
      if (!ext) throw new HTTPException(400, { message: 'De foto moet PNG, JPG of WebP zijn' });
      if (file.size > MAX_AVATAR_BYTES) throw new HTTPException(400, { message: 'De foto mag maximaal 2 MB zijn' });

      // Nieuwe bestandsnaam per upload, zodat caches nooit een oude foto tonen.
      const path = `${tenantId}/${employeeId}-${Date.now()}.${ext}`;
      const upload = await c.var.db.storage.from('avatars').upload(path, file, { contentType: file.type });
      if (upload.error) {
        const forbidden = 'statusCode' in upload.error && upload.error.statusCode === '403';
        throw new HTTPException(forbidden ? 403 : 400, { message: forbidden ? 'Alleen de eigenaar of een beheerder kan foto’s wijzigen' : upload.error.message });
      }
      const { data, error } = await c.var.db
        .from('employees')
        .update({ avatar_path: path })
        .eq('tenant_id', tenantId)
        .eq('id', employeeId)
        .select(COLUMNS)
        .single();
      if (error) dbError(error);
      return c.json(toEmployee(c.var.db, data as unknown as Row), 200);
    },
  );
}
