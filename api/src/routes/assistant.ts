import { createRoute, z } from '@hono/zod-openapi';
import { HTTPException } from 'hono/http-exception';
import { dbError } from '../errors.js';
import { env } from '../env.js';
import { TenantParams, errors } from '../schemas.js';
import { Address, body, json, type App } from './common.js';
import { loadSettings } from './settings.js';

const Coordinates = z.object({ latitude: z.number(), longitude: z.number() }).nullable();
const GeocodeRequest = z.object({
  address: Address.refine((value) => !!(value.street || value.postal_code), 'Een straat of postcode is nodig voor een nauwkeurige locatie'),
});
const geocodeCache = new Map<string, z.infer<typeof Coordinates>>();
let geocodeQueue = Promise.resolve();
let nextGeocodeAt = 0;

async function lookupAddress(address: z.infer<typeof Address>): Promise<z.infer<typeof Coordinates>> {
  const key = [address.street, address.postal_code, address.city].filter(Boolean).join(', ').toLowerCase();
  if (geocodeCache.has(key)) return geocodeCache.get(key) ?? null;

  const lookup = geocodeQueue.then(async () => {
    const wait = Math.max(0, nextGeocodeAt - Date.now());
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    nextGeocodeAt = Date.now() + 1100;

    const query = new URLSearchParams({
      format: 'jsonv2',
      limit: '1',
      country: 'Nederland',
      ...(address.street ? { street: address.street } : {}),
      ...(address.postal_code ? { postalcode: address.postal_code } : {}),
      ...(address.city ? { city: address.city } : {}),
    });
    const response = await fetch(`https://nominatim.openstreetmap.org/search?${query}`, {
      headers: { 'User-Agent': 'HeadlessERP/0.1 (customer proximity prompts)' },
    });
    if (!response.ok) throw new HTTPException(502, { message: 'OpenStreetMap kon het adres niet opzoeken.' });
    const results = (await response.json()) as { lat: string; lon: string }[];
    const first = results[0];
    const coordinates = first ? { latitude: Number(first.lat), longitude: Number(first.lon) } : null;
    geocodeCache.set(key, coordinates);
    return coordinates;
  });
  geocodeQueue = lookup.then(() => undefined, () => undefined);
  return lookup;
}

const Plan = z.object({
  action: z.enum(['create_customer', 'create_job', 'create_quote', 'create_item', 'create_supplier', 'create_purchase_order', 'start_timer', 'unknown']),
  question: z.string().nullable(),
  customer_id: z.string().uuid().nullable(),
  customer_name: z.string().nullable(),
  supplier_id: z.string().uuid().nullable(),
  supplier_name: z.string().nullable(),
  supplier: z.object({
    name: z.string().nullable(),
    contact_name: z.string().nullable(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    street: z.string().nullable(),
    postal_code: z.string().nullable(),
    city: z.string().nullable(),
    payment_days: z.number().nullable(),
  }),
  customer: z.object({
    kind: z.enum(['particulier', 'zakelijk']),
    name: z.string().nullable(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    vat_number: z.string().nullable(),
    street: z.string().nullable(),
    postal_code: z.string().nullable(),
    city: z.string().nullable(),
  }),
  item: z.object({
    kind: z.enum(['materiaal', 'arbeid', 'overig']),
    name: z.string().nullable(),
    brand: z.string().nullable(),
    sku: z.string().nullable(),
    unit: z.string().nullable(),
    purchase_price: z.number().nullable(),
    sale_price: z.number().nullable(),
    vat_rate: z.union([z.literal(0), z.literal(9), z.literal(21)]),
    track_stock: z.boolean(),
    min_stock: z.number().nullable(),
  }),
  job_id: z.string().uuid().nullable(),
  job_name: z.string().nullable(),
  job_title: z.string().nullable(),
  starts_on: z.iso.date().nullable(),
  quote_title: z.string().nullable(),
  quote_notes: z.string().nullable(),
  lines: z.array(
    z.object({
      item_id: z.string().uuid().nullable(),
      description: z.string(),
      quantity: z.number().positive(),
      unit: z.string(),
      unit_price: z.number(),
      vat_rate: z.union([z.literal(0), z.literal(9), z.literal(21)]),
    }),
  ),
});

// Anthropic staat maximaal 16 nullable/union-parameters per schema toe. Tekstvelden zijn daarom gewone
// strings waarbij '' "onbekend" betekent (zie normalizeModelPlan); alleen getallen mogen null zijn.
// customer_name en job_name vragen we het model niet: die vullen we server-side vanuit de database.
const text = { type: 'string' } as const;
const nullableNumber = { type: ['number', 'null'] } as const;
const vatEnum = { type: 'integer', enum: [0, 9, 21] } as const;

const PlanSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['action', 'question', 'customer_id', 'supplier_id', 'customer', 'supplier', 'item', 'job_id', 'job_title', 'starts_on', 'quote_title', 'quote_notes', 'lines'],
  properties: {
    action: { type: 'string', enum: ['create_customer', 'create_job', 'create_quote', 'create_item', 'create_supplier', 'create_purchase_order', 'start_timer', 'unknown'] },
    question: text,
    customer_id: text,
    supplier_id: text,
    supplier: {
      type: 'object',
      additionalProperties: false,
      required: ['name', 'contact_name', 'email', 'phone', 'street', 'postal_code', 'city', 'payment_days'],
      properties: { name: text, contact_name: text, email: text, phone: text, street: text, postal_code: text, city: text, payment_days: nullableNumber },
    },
    customer: {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'name', 'email', 'phone', 'vat_number', 'street', 'postal_code', 'city'],
      properties: {
        kind: { type: 'string', enum: ['particulier', 'zakelijk'] },
        name: text,
        email: text,
        phone: text,
        vat_number: text,
        street: text,
        postal_code: text,
        city: text,
      },
    },
    item: {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'name', 'brand', 'sku', 'unit', 'purchase_price', 'sale_price', 'vat_rate', 'track_stock', 'min_stock'],
      properties: {
        kind: { type: 'string', enum: ['materiaal', 'arbeid', 'overig'] },
        name: text,
        brand: text,
        sku: text,
        unit: text,
        purchase_price: nullableNumber,
        sale_price: nullableNumber,
        vat_rate: vatEnum,
        track_stock: { type: 'boolean' },
        min_stock: nullableNumber,
      },
    },
    job_id: text,
    job_title: text,
    starts_on: text,
    quote_title: text,
    quote_notes: text,
    lines: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['item_id', 'description', 'quantity', 'unit', 'unit_price', 'vat_rate'],
        properties: {
          item_id: text,
          description: text,
          quantity: { type: 'number' },
          unit: text,
          unit_price: { type: 'number' },
          vat_rate: vatEnum,
        },
      },
    },
  },
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const blank = (value: unknown) => (value === '' ? null : value);
const uuidOrNull = (value: unknown) => (typeof value === 'string' && UUID.test(value) ? value : null);

// Het model geeft '' voor onbekende tekstvelden; het ERP rekent met null. Een ID of datum die niet klopt
// behandelen we als onbekend, zodat één slordig veld niet het hele voorstel onbruikbaar maakt.
function normalizeModelPlan(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null) return raw;
  const plan = { ...(raw as Record<string, unknown>) };
  for (const key of ['question', 'job_title', 'quote_title', 'quote_notes']) plan[key] = blank(plan[key]);
  for (const key of ['customer_id', 'supplier_id', 'job_id']) plan[key] = uuidOrNull(plan[key]);
  plan.starts_on = typeof plan.starts_on === 'string' && ISO_DATE.test(plan.starts_on) && !Number.isNaN(Date.parse(plan.starts_on)) ? plan.starts_on : null;
  for (const key of ['customer', 'supplier', 'item']) {
    plan[key] = Object.fromEntries(Object.entries((plan[key] as object | undefined) ?? {}).map(([field, value]) => [field, field === 'kind' ? value : blank(value)]));
  }
  plan.lines = ((plan.lines as Record<string, unknown>[] | undefined) ?? [])
    .filter((line) => Number(line.quantity) > 0)
    .map((line) => ({ ...line, item_id: uuidOrNull(line.item_id) }));
  return plan;
}

const Params = TenantParams;
const Turn = z.object({ role: z.enum(['user', 'assistant']), text: z.string().trim().min(1).max(2000) });
// Het gesprek tot nu toe plus het voorstel dat al klaarstond, zodat elke beurt het voorstel aanvult of corrigeert.
const Request = z.object({
  messages: z.array(Turn).min(1).max(30).refine((turns) => turns.at(-1)?.role === 'user', 'De laatste beurt moet van de gebruiker zijn'),
  previous_plan: z.record(z.string(), z.unknown()).nullable().optional(),
});

export function registerAssistant(app: App) {
  app.openapi(
    createRoute({
      method: 'post',
      path: '/tenants/{tenantId}/assistant/geocode',
      summary: 'Zoek een klantadres op voor nabijheidsmeldingen',
      security: [{ bearer: [] }],
      request: { params: Params, body: body(GeocodeRequest) },
      responses: { 200: json(Coordinates, 'Coördinaten of null als het adres niet is gevonden'), ...errors },
    }),
    async (c) => {
      const { tenantId } = c.req.valid('param');
      const { data, error } = await c.var.db
        .from('memberships')
        .select('tenant_id')
        .eq('tenant_id', tenantId)
        .eq('user_id', c.var.userId)
        .maybeSingle();
      if (error) dbError(error);
      if (!data) throw new HTTPException(403, { message: 'Geen toegang tot dit bedrijf.' });
      return c.json(await lookupAddress(c.req.valid('json').address), 200);
    },
  );

  // Audio-antwoord (mp3), dus geen JSON-route; requireUser dekt dit pad via /tenants/*.
  // Welke stemmen er te kiezen zijn: de stemmen van het ElevenLabs-account, met de standaardstem uit .env bovenaan.
  app.get('/tenants/:tenantId/assistant/speech', async (c) => {
    if (!env.elevenLabsApiKey) return c.json({ enabled: false, default_voice_id: null, voices: [] });
    let voices: { id: string; name: string; description: string | null }[] = [];
    try {
      const response = await fetch('https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': env.elevenLabsApiKey } });
      if (response.ok) {
        const payload = (await response.json()) as {
          voices?: { voice_id: string; name: string; labels?: Record<string, string>; verified_languages?: { language: string }[] }[];
        };
        voices = (payload.voices ?? []).map((voice) => ({
          id: voice.voice_id,
          name: voice.name,
          description: [voice.labels?.gender, voice.labels?.accent, voice.labels?.descriptive].filter(Boolean).join(', ') || null,
          dutch: voice.verified_languages?.some((l) => l.language === 'nl') ?? false,
        })).sort((a, b) => Number(b.dutch) - Number(a.dutch)).map(({ dutch: _dutch, ...voice }) => voice);
      } else {
        console.error('ElevenLabs voices failed', { status: response.status });
      }
    } catch {
      console.error('ElevenLabs voices unreachable');
    }
    return c.json({ enabled: true, default_voice_id: env.elevenLabsVoiceId, voices });
  });
  app.post('/tenants/:tenantId/assistant/speak', async (c) => {
    if (!env.elevenLabsApiKey) throw new HTTPException(503, { message: 'ElevenLabs is niet ingesteld.' });
    const tenantId = c.req.param('tenantId');
    const parsed = z.object({
      text: z.string().trim().min(1).max(600),
      voice_id: z.string().regex(/^[A-Za-z0-9]{10,40}$/).optional(),
    }).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) throw new HTTPException(400, { message: 'Geen geldige tekst om voor te lezen.' });

    const { data, error } = await c.var.db
      .from('memberships')
      .select('tenant_id')
      .eq('tenant_id', tenantId)
      .eq('user_id', c.var.userId)
      .maybeSingle();
    if (error) dbError(error);
    if (!data) throw new HTTPException(403, { message: 'Geen toegang tot dit bedrijf.' });

    let response: Response;
    try {
      response = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(parsed.data.voice_id ?? env.elevenLabsVoiceId)}?output_format=mp3_44100_64`,
        {
          method: 'POST',
          headers: { 'xi-api-key': env.elevenLabsApiKey, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
          body: JSON.stringify({ text: parsed.data.text, model_id: env.elevenLabsModel, language_code: 'nl' }),
        },
      );
    } catch {
      throw new HTTPException(502, { message: 'ElevenLabs is tijdelijk niet bereikbaar.' });
    }
    if (!response.ok) {
      console.error('ElevenLabs speech failed', { status: response.status, detail: (await response.text().catch(() => '')).slice(0, 240) });
      throw new HTTPException(502, { message: `ElevenLabs gaf een fout (${response.status}).` });
    }
    return c.body(await response.arrayBuffer(), 200, { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store' });
  });

  app.openapi(
    createRoute({
      method: 'post',
      path: '/tenants/{tenantId}/assistant/plan',
      summary: 'Maak een bevestigingsvoorstel van een gesproken opdracht',
      security: [{ bearer: [] }],
      request: { params: Params, body: body(Request) },
      responses: { 200: json(Plan, 'Voorstel; er worden geen wijzigingen opgeslagen'), ...errors },
    }),
    async (c) => {
      if (!env.anthropicApiKey) throw new HTTPException(503, { message: 'Spraakassistent niet ingesteld: configureer ANTHROPIC_API_KEY in api/.env.' });

      const { tenantId } = c.req.valid('param');
      const { messages: turns, previous_plan: previousPlan } = c.req.valid('json');
      const db = c.var.db;
      // Het begroetingsbericht van de assistant staat vooraan; het gesprek moet met de gebruiker beginnen.
      const firstUser = turns.findIndex((turn) => turn.role === 'user');
      const history = turns.slice(firstUser).map((turn) => ({ role: turn.role, content: turn.text }));
      const settings = await loadSettings(db, tenantId);
      const [customers, jobs, items, suppliers] = await Promise.all([
        db.from('customers').select('id, name').eq('tenant_id', tenantId).is('archived_at', null).order('name').limit(100),
        db.from('projects').select('id, title, customer_id, customer:customers(name)').eq('tenant_id', tenantId)
          .in('status', ['gepland', 'bezig', 'opgeleverd']).order('created_at', { ascending: false }).limit(100),
        db.from('items').select('id, name, brand, unit, sale_price, purchase_price, vat_rate, supplier_id').eq('tenant_id', tenantId)
          .is('archived_at', null).order('name').limit(100),
        db.from('suppliers').select('id, name').eq('tenant_id', tenantId).is('archived_at', null).order('name').limit(100),
      ]);
      for (const result of [customers, jobs, items, suppliers]) if (result.error) dbError(result.error);

      const context = {
        customers: customers.data,
        open_jobs: jobs.data,
        catalog: items.data,
        suppliers: suppliers.data,
      };
      let response: Response;
      try {
        response = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'x-api-key': env.anthropicApiKey,
            'anthropic-version': '2023-06-01',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: env.anthropicModel,
            max_tokens: 4000,
            system:
              'Je voert een gesproken gesprek in het Nederlands met een ondernemer en zet wat die zegt om in een ERP-voorstel. Je voert nooit zelf acties uit. ' +
              'Elke beurt geef je het volledige bijgewerkte voorstel terug: behoud wat eerder is genoemd tenzij de gebruiker het corrigeert, vul aan met wat nu is gezegd, ' +
              'en begin opnieuw als de gebruiker duidelijk iets anders wil. Een korte reactie als "de eerste" of "morgen" is een antwoord op jouw laatste vraag. ' +
              'question wordt hardop uitgesproken: kort, informeel, één vraag tegelijk, zonder ID\'s of opsommingstekens. ' +
              'De opdracht komt uit spraakherkenning en bevat vaak fouten, vooral bij namen (bijv. "Bronkers" of "Brongers" voor "Brongers", of een achternaam in twee woorden gesplitst). ' +
              'Koppel namen op klank en ruime spelling aan de klant, opdracht of het artikel uit de context; kies de dichtstbijzijnde fonetische overeenkomst, ook bij kleine spellingsverschillen. ' +
              'Vraag alleen om verduidelijking als meerdere kandidaten even goed passen of niets in de buurt komt. ' +
              'Kies uitsluitend een actie uit het schema. Gebruik alleen exacte IDs uit de context. ' +
              'Kies voor offertes alleen regels uit de catalogus; verzin geen prijs. Als er geen passend artikel is, vraag om toelichting. ' +
              'Vraag naar ontbrekende verplichte gegevens met question en maak geen aannames over klant, opdracht of prijs. ' +
              'Voor create_job zijn klant en titel vereist; voor create_quote klant en minimaal één passende regel; voor start_timer een bestaande open opdracht; ' +
              'voor create_customer is een naam vereist; voor create_item (nieuw artikel in de catalogus) zijn naam en verkoopprijs exclusief btw vereist. ' +
              'Bij create_item: kind is materiaal, arbeid of overig; eenheid standaard "uur" voor arbeid en "stuk" voor materiaal; btw standaard 21; ' +
              'purchase_price (inkoopprijs) alleen als de gebruiker die noemt; track_stock alleen true voor materiaal als de gebruiker voorraad wil bijhouden. ' +
              'Ontbreekt een artikel voor een offerte of inkooporder, stel dan create_item voor met het artikel; de app maakt het aan en gaat daarna met de offerte of inkooporder verder. ' +
              'Laat nooit stilzwijgend iets weg wat de gebruiker noemt: elk genoemd artikel, elke dienst en elke kostenpost komt op een regel, of je stelt create_item voor als het niet in de catalogus staat. ' +
              'Een vage hoeveelheid ("een paar", "wat") is geen reden om het weg te laten: vraag dan met question naar het aantal. ' +
              'Zegt de gebruiker dat er iets ontbreekt of niet te zien is ("ik zie geen boompjes"), dan is dat een correctie: voeg het alsnog toe, of stel create_item voor, en geef nooit hetzelfde voorstel terug. ' +
              'Staat in het gesprek dat een artikel zojuist is aangemaakt, dan staat het nu in de catalogus: voeg het toe aan de regels van current_plan (de lopende offerte of inkooporder, die je ongewijzigd overneemt) met het aantal dat de gebruiker eerder noemde, en vraag alleen naar het aantal als dat nog niet bekend is. ' +
              'Zet in question alleen een vraag als er informatie ontbreekt. Vraag nooit om bevestiging of toestemming ("zal ik dat doen?"): de app vraagt dat zelf zodra het voorstel compleet is. ' +
              'Voor create_supplier (nieuwe leverancier) is een naam vereist; vul contactgegevens in als de gebruiker ze noemt. ' +
              'Voor create_purchase_order (inkooporder aan een leverancier) zijn een bestaande leverancier uit de context en minimaal één artikel uit de catalogus met aantal vereist; ' +
              'noemt de gebruiker geen leverancier maar heeft het artikel een supplier_id in de catalogus, gebruik dan die leverancier. ' +
              'De inkoopprijs komt uit de catalogus (purchase_price); noemt de gebruiker een andere prijs, zet die in unit_price van de regel. Een opmerking voor de leverancier zet je in quote_notes. ' +
              'Een inkooporder wordt alleen als concept aangemaakt; bestellen doet de gebruiker zelf. ' +
              'Noemt de gebruiker bij create_item een leverancier, zet dan de leverancier uit de context in supplier_id. ' +
              (settings.inkoop.suppliers ? '' : 'Leveranciers en inkooporders staan uit voor deze organisatie: gebruik create_supplier en create_purchase_order niet en zeg dat het uit staat. ') +
              (settings.verkoop.time_tracking ? '' : 'Uren registreren staat uit voor deze organisatie: gebruik start_timer niet en zeg dat het uit staat. ') +
              'Gebruik een lege string voor onbekende tekstvelden en null voor onbekende getallen. Datum is ISO yyyy-mm-dd.',
            messages: [
              {
                role: 'user',
                content: JSON.stringify({
                  today: new Date().toISOString().slice(0, 10),
                  context,
                  current_plan: previousPlan ?? null,
                  conversation_note: 'De volgende berichten zijn het gesprek tot nu toe; de laatste is wat de gebruiker zojuist zei.',
                }),
              },
              ...history,
            ],
            output_config: {
              format: {
                type: 'json_schema',
                schema: PlanSchema,
              },
            },
          }),
        });
      } catch {
        throw new HTTPException(502, { message: 'Anthropic is tijdelijk niet bereikbaar.' });
      }

      if (!response.ok) {
        const failure = (await response.json().catch(() => null)) as {
          error?: { message?: string; type?: string };
        } | null;
        const code = failure?.error?.type;
        const detail = failure?.error?.message?.replace(/\s+/g, ' ').slice(0, 240);
        console.error('Anthropic plan request failed', { status: response.status, code, detail });

        if (response.status === 401) {
          throw new HTTPException(502, { message: 'Anthropic heeft de API-sleutel geweigerd. Controleer ANTHROPIC_API_KEY in api/.env en herstart de API.' });
        }
        if (code === 'rate_limit_error' || response.status === 429) {
          throw new HTTPException(502, { message: 'Anthropic heeft de snelheidslimiet bereikt. Probeer het later opnieuw of controleer de limieten van je Anthropic-account.' });
        }
        if (code === 'overloaded_error' || response.status === 529) {
          throw new HTTPException(502, { message: 'Anthropic is tijdelijk overbelast. Probeer het over een paar minuten opnieuw.' });
        }
        if (response.status === 404) {
          throw new HTTPException(502, { message: `Het ingestelde Anthropic-model (${env.anthropicModel}) is niet beschikbaar. Controleer ANTHROPIC_MODEL in api/.env.` });
        }
        throw new HTTPException(502, {
          message: `Anthropic heeft het voorstel afgewezen (${response.status}${code ? `, ${code}` : ''})${detail ? `: ${detail}` : '.'}`,
        });
      }
      const payload = (await response.json()) as {
        content?: { type: string; text?: string }[];
        stop_reason?: string;
      };
      const content = payload.content?.find((block) => block.type === 'text')?.text;
      if (!content) {
        console.error('Assistent: geen tekst in antwoord', { stop_reason: payload.stop_reason });
        throw new HTTPException(502, { message: 'De spraakassistent gaf geen voorstel terug.' });
      }
      if (payload.stop_reason === 'max_tokens') {
        console.error('Assistent: antwoord afgekapt (max_tokens)');
        throw new HTTPException(502, { message: 'Het voorstel werd afgekapt. Probeer het met minder tegelijk.' });
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(content);
      } catch {
        console.error('Assistent: antwoord is geen JSON', { stop_reason: payload.stop_reason, content: content.slice(0, 300) });
        throw new HTTPException(502, { message: 'De spraakassistent gaf een ongeldig voorstel terug.' });
      }
      let plan: z.infer<typeof Plan>;
      try {
        plan = Plan.parse({ ...(normalizeModelPlan(parsed) as object), customer_name: null, supplier_name: null, job_name: null });
      } catch (e) {
        console.error('Assistent: voorstel voldoet niet aan het schema', e instanceof z.ZodError ? e.issues : e);
        throw new HTTPException(502, { message: 'De spraakassistent gaf een ongeldig voorstel terug.' });
      }
      const customerIds = new Set((customers.data ?? []).map((customer) => customer.id));
      const jobIds = new Set((jobs.data ?? []).map((job) => job.id));
      const catalog = new Map((items.data ?? []).map((item) => [item.id, item]));
      if (plan.customer_id && !customerIds.has(plan.customer_id)) plan.customer_id = null;
      if (plan.job_id && !jobIds.has(plan.job_id)) plan.job_id = null;
      const supplierIds = new Set((suppliers.data ?? []).map((supplier) => supplier.id));
      if (plan.supplier_id && !supplierIds.has(plan.supplier_id)) plan.supplier_id = null;
      plan.supplier_name = (suppliers.data ?? []).find((supplier) => supplier.id === plan.supplier_id)?.name ?? null;
      plan.customer_name = (customers.data ?? []).find((customer) => customer.id === plan.customer_id)?.name ?? null;
      const selectedJob = (jobs.data ?? []).find((job) => job.id === plan.job_id);
      plan.job_name = selectedJob?.title ?? null;
      // De vraag van het model telt alleen als er echt iets ontbreekt; dat bepaalt de server hieronder.
      const modelQuestion = plan.question;
      plan.question = null;
      if (plan.lines.some((line) => !line.item_id || !catalog.has(line.item_id))) {
        plan.question ??= 'Ik kan niet alle offerteregels aan een bestaand artikel koppelen. Noem de artikelen uit je catalogus.';
      }
      for (const line of plan.lines) {
        const item = line.item_id ? catalog.get(line.item_id) : undefined;
        if (!item) {
          line.item_id = null;
          continue;
        }
        line.description = [item.brand, item.name].filter(Boolean).join(' ');
        line.unit = item.unit;
        line.unit_price = plan.action === 'create_purchase_order'
          ? Number(item.purchase_price ?? (line.unit_price > 0 ? line.unit_price : 0))
          : Number(item.sale_price);
        const vatRate = z.union([z.literal(0), z.literal(9), z.literal(21)]).safeParse(Number(item.vat_rate));
        if (!vatRate.success) throw new HTTPException(500, { message: 'Artikel heeft een ongeldig btw-tarief.' });
        line.vat_rate = vatRate.data;
      }

      if (plan.action === 'create_item') {
        plan.item.unit ??= plan.item.kind === 'arbeid' ? 'uur' : 'stuk';
        if (plan.item.kind !== 'materiaal') plan.item.track_stock = false;
        if (!plan.item.name) plan.question ??= 'Hoe heet het artikel?';
        else if (plan.item.sale_price === null) plan.question ??= 'Wat is de verkoopprijs, exclusief btw?';
      } else if (plan.action === 'create_supplier') {
        if (!plan.supplier.name) plan.question ??= 'Hoe heet de leverancier?';
      } else if (plan.action === 'create_purchase_order') {
        const unpriced = plan.lines.find((line) => line.item_id && line.unit_price <= 0);
        if (!plan.supplier_id) plan.question ??= 'Bij welke leverancier wil je bestellen?';
        else if (!plan.lines.length) plan.question ??= 'Wat wil je bestellen, en hoeveel?';
        else if (unpriced) plan.question ??= `Wat is de inkoopprijs van ${unpriced.description}?`;
      } else if (plan.action === 'create_customer' && !plan.customer.name) {
        plan.question ??= 'Wat is de naam van de klant?';
      } else if (plan.action === 'create_job' && (!plan.customer_id || !plan.job_title)) {
        plan.question ??= !plan.customer_id ? 'Voor welke bestaande klant is de opdracht?' : 'Wat is de opdracht?';
      } else if (plan.action === 'create_quote' && (!plan.customer_id || !plan.lines.length)) {
        plan.question ??= !plan.customer_id ? 'Voor welke bestaande klant is de offerte?' : 'Welke catalogusartikelen horen op de offerte?';
      } else if (plan.action === 'start_timer' && !plan.job_id) {
        plan.question ??= 'Welke bestaande opdracht wil je starten?';
      }
      // Ontbreekt er iets, gebruik dan bij voorkeur de (specifiekere) vraag van het model. Is het voorstel compleet,
      // dan blijft er geen vraag over en vraagt de app zelf om bevestiging.
      if (plan.action === 'unknown') plan.question = modelQuestion;
      else if (plan.question) plan.question = modelQuestion ?? plan.question;
      // Uitgezette onderdelen voert de assistent nooit uit, ook niet als het model er toch voor kiest.
      const disabled = (plan.action === 'create_supplier' || plan.action === 'create_purchase_order') && !settings.inkoop.suppliers
        ? 'Leveranciers en inkoop staan uit. Je kunt ze aanzetten onder Instellingen.'
        : plan.action === 'start_timer' && !settings.verkoop.time_tracking
          ? 'Uren registreren staat uit. Je kunt het aanzetten onder Instellingen.'
          : null;
      if (disabled) {
        plan.action = 'unknown';
        plan.question = disabled;
      }
      return c.json(plan, 200);
    },
  );
}
