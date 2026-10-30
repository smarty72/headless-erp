import { createRoute, z } from '@hono/zod-openapi';
import { HTTPException } from 'hono/http-exception';
import { dbError } from '../errors.js';
import { env } from '../env.js';
import { renderPdf, type PdfDocInput } from '../pdf.js';
import { ErrorBody, TenantParams, errors } from '../schemas.js';
import { body, conflict, json, notFound, pathId, type App, type Db } from './common.js';
import { loadInvoice } from './invoices.js';
import { createPortalLink } from './portal.js';
import { loadQuote } from './quotes.js';

// Offertes en facturen mailen met een eigen tekst per organisatie (sjablonen), PDF als bijlage, via Brevo.
// De afzender is één geverifieerd adres van Vakwerk; de naam is die van de organisatie en antwoorden gaan naar haar.

const KINDS = ['offerte', 'factuur'] as const;
type Kind = (typeof KINDS)[number];

export const DEFAULT_TEMPLATES: Record<Kind, { subject: string; body: string }> = {
  offerte: {
    subject: 'Offerte {{nummer}} van {{bedrijf}}',
    body:
      'Beste {{klant}},\n\nHierbij ontvang je onze offerte {{nummer}} ({{bedrag}} incl. btw). De offerte is geldig tot {{geldig_tot}}.\n\n' +
      'Bekijk de offerte online en geef direct akkoord:\n{{link}}\n\n' +
      'Heb je vragen, of wil je iets aangepast hebben? Reageer gerust op deze e-mail.\n\nMet vriendelijke groet,\n{{bedrijf}}',
  },
  factuur: {
    subject: 'Factuur {{nummer}} van {{bedrijf}}',
    body:
      'Beste {{klant}},\n\nHierbij ontvang je factuur {{nummer}} voor {{bedrag}} incl. btw. Wil je het bedrag voor {{vervaldatum}} overmaken?\n\n' +
      'Heb je vragen over de factuur? Reageer gerust op deze e-mail.\n\nMet vriendelijke groet,\n{{bedrijf}}',
  },
};
export const TEMPLATE_VARIABLES = ['klant', 'bedrijf', 'nummer', 'bedrag', 'titel', 'geldig_tot', 'vervaldatum', 'link'] as const;

const money = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
const day = new Intl.DateTimeFormat('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });
const longDate = (s: string | null) => (s ? day.format(new Date(`${s}T12:00:00`)) : '');

const fill = (template: string, vars: Record<string, string>) => template.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, key: string) => vars[key] ?? m);
const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const mailConfigured = () => !!(env.brevoApiKey && env.mailFromEmail);

const Template = z.object({ subject: z.string(), body: z.string(), is_default: z.boolean() }).openapi('EmailTemplate');
const Templates = z.object({ offerte: Template, factuur: Template, variables: z.array(z.string()) }).openapi('EmailTemplates');
const Draft = z
  .object({
    to: z.string(),
    subject: z.string(),
    body: z.string(),
    filename: z.string(),
    sent: z.array(z.object({ to_email: z.string(), status: z.enum(['verzonden', 'mislukt']), error: z.string().nullable(), created_at: z.string() })),
  })
  .openapi('EmailDraft');
const Send = z
  .object({ to: z.email('Ongeldig e-mailadres'), subject: z.string().trim().min(1, 'Onderwerp is verplicht'), body: z.string().trim().min(1, 'Tekst is verplicht') })
  .openapi('EmailSend');

async function templateFor(db: Db, tenantId: string, kind: Kind) {
  const { data, error } = await db.from('email_templates').select('subject, body').eq('tenant_id', tenantId).eq('kind', kind).maybeSingle();
  if (error) dbError(error);
  return data ? { ...(data as { subject: string; body: string }), is_default: false } : { ...DEFAULT_TEMPLATES[kind], is_default: true };
}

type Loaded = { quoteId: string | null; validUntil: string | null; pdf: PdfDocInput; vars: Record<string, string>; customerEmail: string | null; tenantEmail: string | null; tenantName: string; filename: string };

// Haalt alles op wat nodig is voor de mail van één offerte of factuur.
async function loadDocument(db: Db, tenantId: string, kind: Kind, id: string): Promise<Loaded> {
  const tenantRes = await db.from('tenants').select('name, address, phone, email, kvk_number, vat_number, iban').eq('id', tenantId).single();
  if (tenantRes.error) dbError(tenantRes.error);
  const tenant = tenantRes.data as PdfDocInput['tenant'];

  let doc: PdfDocInput;
  let customerId: string;
  let validUntil: string | null = null;
  const vars: Record<string, string> = { bedrijf: tenant.name, klant: '', nummer: '', bedrag: '', titel: '', geldig_tot: '', vervaldatum: '' };
  if (kind === 'offerte') {
    const q = await loadQuote(db, tenantId, id);
    if (q.status === 'concept' || !q.number) throw new HTTPException(409, { message: 'Verstuur de offerte eerst; een concept kun je niet mailen.' });
    customerId = q.customer.id;
    validUntil = q.valid_until;
    doc = {
      kind: 'Offerte', number: q.number, title: q.title, notes: q.notes, tenant, customer: { name: q.customer.name, address: null, vat_number: null },
      meta: [{ label: 'Geldig tot', value: longDate(q.valid_until) }], lines: q.lines, totals: q,
    };
    Object.assign(vars, { nummer: q.number, bedrag: money.format(q.total_incl), titel: q.title ?? '', geldig_tot: longDate(q.valid_until) });
  } else {
    const inv = await loadInvoice(db, tenantId, id);
    if (inv.status === 'concept' || !inv.number) throw new HTTPException(409, { message: 'Maak de factuur eerst definitief; een concept kun je niet mailen.' });
    customerId = inv.customer.id;
    doc = {
      kind: 'Factuur', number: inv.number, title: inv.project?.title ?? inv.order?.title ?? null, tenant, customer: { name: inv.customer.name, address: null, vat_number: null },
      meta: [{ label: 'Factuurdatum', value: longDate(inv.issued_on) }, { label: 'Vervaldatum', value: longDate(inv.due_on) }],
      lines: inv.lines, totals: inv,
    };
    Object.assign(vars, { nummer: inv.number, bedrag: money.format(inv.open_amount > 0 ? inv.open_amount : inv.total_incl), titel: inv.project?.title ?? inv.order?.title ?? '', vervaldatum: longDate(inv.due_on) });
  }

  const customerRes = await db.from('customers').select('name, email, address, vat_number').eq('tenant_id', tenantId).eq('id', customerId).single();
  if (customerRes.error) dbError(customerRes.error);
  const customer = customerRes.data as { name: string; email: string | null; address: PdfDocInput['customer']['address']; vat_number: string | null };
  doc.customer = { name: customer.name, address: customer.address, vat_number: customer.vat_number };
  vars.klant = customer.name;
  return { quoteId: kind === 'offerte' ? id : null, validUntil, pdf: doc, vars, customerEmail: customer.email, tenantEmail: tenant.email, tenantName: tenant.name, filename: `${doc.kind} ${doc.number}.pdf` };
}

async function sendViaBrevo(input: { fromName: string; replyTo: string; to: string; toName: string; subject: string; text: string; filename: string; pdf: Buffer }) {
  let response: Response;
  try {
    response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': env.brevoApiKey ?? '', 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        sender: { email: env.mailFromEmail, name: input.fromName.slice(0, 70) },
        replyTo: { email: input.replyTo, name: input.fromName.slice(0, 70) },
        to: [{ email: input.to, name: input.toName.slice(0, 70) }],
        subject: input.subject,
        textContent: input.text,
        htmlContent: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5">${escapeHtml(input.text).replace(/\n/g, '<br>')}</div>`,
        attachment: [{ name: input.filename, content: input.pdf.toString('base64') }],
      }),
    });
  } catch {
    throw new Error('Brevo is tijdelijk niet bereikbaar.');
  }
  const result = (await response.json().catch(() => null)) as { messageId?: string; message?: string } | null;
  if (!response.ok) {
    console.error('Brevo request failed', { status: response.status, message: result?.message });
    throw new Error(response.status === 401 ? 'Brevo heeft de API-sleutel geweigerd.' : `Brevo kon de mail niet versturen${result?.message ? `: ${result.message}` : ` (${response.status})`}.`);
  }
  return result?.messageId ?? null;
}

export function registerEmail(app: App) {
  app.openapi(
    createRoute({
      method: 'get',
      path: '/tenants/{tenantId}/email/templates',
      summary: 'E-mailsjablonen (standaardtekst als er niets is opgeslagen)',
      security: [{ bearer: [] }],
      request: { params: TenantParams },
      responses: { 200: json(Templates, 'Sjablonen'), ...errors },
    }),
    async (c) => {
      const { tenantId } = c.req.valid('param');
      const [offerte, factuur] = await Promise.all([templateFor(c.var.db, tenantId, 'offerte'), templateFor(c.var.db, tenantId, 'factuur')]);
      return c.json({ offerte, factuur, variables: [...TEMPLATE_VARIABLES] }, 200);
    },
  );

  const KindParams = TenantParams.extend({ kind: z.enum(KINDS).openapi({ param: { name: 'kind', in: 'path' } }) });
  app.openapi(
    createRoute({
      method: 'put',
      path: '/tenants/{tenantId}/email/templates/{kind}',
      summary: 'Sjabloon opslaan (eigenaar of beheerder)',
      security: [{ bearer: [] }],
      request: {
        params: KindParams,
        body: body(z.object({ subject: z.string().trim().min(1, 'Onderwerp is verplicht'), body: z.string().trim().min(1, 'Tekst is verplicht') })),
      },
      responses: { 200: json(Template, 'Opgeslagen'), ...errors },
    }),
    async (c) => {
      const { tenantId, kind } = c.req.valid('param');
      const { subject, body: text } = c.req.valid('json');
      const { error } = await c.var.db.from('email_templates').upsert({ tenant_id: tenantId, kind, subject, body: text }, { onConflict: 'tenant_id,kind' });
      if (error) dbError(error);
      return c.json({ subject, body: text, is_default: false }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/tenants/{tenantId}/email/templates/{kind}',
      summary: 'Terug naar de standaardtekst',
      security: [{ bearer: [] }],
      request: { params: KindParams },
      responses: { 200: json(Template, 'Standaardtekst'), ...errors },
    }),
    async (c) => {
      const { tenantId, kind } = c.req.valid('param');
      const { error } = await c.var.db.from('email_templates').delete().eq('tenant_id', tenantId).eq('kind', kind);
      if (error) dbError(error);
      return c.json({ ...DEFAULT_TEMPLATES[kind], is_default: true }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/tenants/{tenantId}/email/status',
      summary: 'Is mailen ingesteld op de server?',
      security: [{ bearer: [] }],
      request: { params: TenantParams },
      responses: { 200: json(z.object({ enabled: z.boolean() }), 'Status'), ...errors },
    }),
    (c) => c.json({ enabled: mailConfigured() }, 200),
  );

  const DocParams = TenantParams.extend({ docId: pathId('docId') });
  for (const [kind, segment, entity] of [['offerte', 'quotes', 'quote'], ['factuur', 'invoices', 'invoice']] as const) {
    // Concept-mail: sjabloon met de gegevens van dit document ingevuld.
    app.openapi(
      createRoute({
        method: 'get',
        path: `/tenants/{tenantId}/${segment}/{docId}/email`,
        summary: `Concept-mail voor deze ${kind}`,
        security: [{ bearer: [] }],
        request: { params: DocParams },
        responses: { 200: json(Draft, 'Concept-mail'), ...errors, ...notFound, ...conflict },
      }),
      async (c) => {
        const { tenantId, docId } = c.req.valid('param');
        const doc = await loadDocument(c.var.db, tenantId, kind, docId);
        const template = await templateFor(c.var.db, tenantId, kind);
        const log = await c.var.db
          .from('email_log').select('to_email, status, error, created_at').eq('tenant_id', tenantId).eq('entity', entity).eq('entity_id', docId)
          .order('created_at', { ascending: false }).limit(5);
        if (log.error) dbError(log.error);
        return c.json({
          to: doc.customerEmail ?? '', subject: fill(template.subject, doc.vars), body: fill(template.body, doc.vars), filename: doc.filename,
          sent: log.data as z.infer<typeof Draft>['sent'],
        }, 200);
      },
    );

    app.openapi(
      createRoute({
        method: 'post',
        path: `/tenants/{tenantId}/${segment}/{docId}/email`,
        summary: `${kind === 'offerte' ? 'Offerte' : 'Factuur'} mailen met PDF-bijlage`,
        security: [{ bearer: [] }],
        request: { params: DocParams, body: body(Send) },
        responses: {
          200: json(z.object({ ok: z.literal(true) }), 'Verstuurd'), ...errors, ...notFound, ...conflict,
          502: json(ErrorBody, 'De mailprovider weigerde de mail'),
        },
      }),
      async (c) => {
        const { tenantId, docId } = c.req.valid('param');
        const input = c.req.valid('json');
        if (!mailConfigured()) throw new HTTPException(503, { message: 'Mailen is niet ingesteld: zet BREVO_API_KEY en MAIL_FROM_EMAIL in api/.env.' });
        const doc = await loadDocument(c.var.db, tenantId, kind, docId);
        if (!doc.tenantEmail) {
          throw new HTTPException(409, { message: 'Vul eerst het e-mailadres van je bedrijf in bij Bedrijfsgegevens; antwoorden van de klant komen daar binnen.' });
        }

        // {{link}} wordt hier vervangen door een nieuwe persoonlijke link naar de offerte (klantportaal).
        const linkTag = /\{\{\s*link\s*\}\}/g;
        const link = linkTag.test(input.body) && doc.quoteId ? await createPortalLink(c.var.db, tenantId, doc.quoteId, doc.validUntil) : '';
        const text = input.body.replace(linkTag, link);

        let messageId: string | null = null;
        let failure: string | null = null;
        try {
          messageId = await sendViaBrevo({
            fromName: doc.tenantName, replyTo: doc.tenantEmail, to: input.to, toName: doc.vars.klant ?? '', subject: input.subject, text,
            filename: doc.filename, pdf: await renderPdf(doc.pdf),
          });
        } catch (e) {
          failure = (e as Error).message;
        }
        const logged = await c.var.db.from('email_log').insert({
          tenant_id: tenantId, entity, entity_id: docId, to_email: input.to, subject: input.subject,
          status: failure ? 'mislukt' : 'verzonden', provider_message_id: messageId, error: failure,
        });
        if (logged.error) console.error('E-maillogboek schrijven mislukt', logged.error);
        if (failure) throw new HTTPException(502, { message: failure });
        return c.json({ ok: true as const }, 200);
      },
    );
  }
}
