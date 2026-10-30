import { supabase } from './supabase';

// Productiebuild: de API draait op hetzelfde adres onder /api (zie api/src/index.ts).
const baseUrl = (import.meta.env.VITE_API_URL as string | undefined) ?? (import.meta.env.PROD ? '/api' : 'http://localhost:3000');

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

type Options = { method?: string; json?: unknown; form?: FormData; blob?: boolean };

export async function api<T>(path: string, { method = 'GET', json, form, blob }: Options = {}): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const headers: Record<string, string> = {};
  if (data.session) headers.Authorization = `Bearer ${data.session.access_token}`;
  if (json !== undefined) headers['Content-Type'] = 'application/json';

  let res: Response;
  try {
    res = await fetch(baseUrl + path, { method, headers, body: form ?? (json !== undefined ? JSON.stringify(json) : undefined) });
  } catch {
    throw new ApiError(0, 'Geen verbinding met de server. Draait de API?');
  }
  if (blob && res.ok) return (await res.blob()) as T;
  const body = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, (body as { error?: string } | null)?.error ?? `Fout ${res.status}`);
  return body as T;
}

export type Industry = {
  key: string;
  label: string;
  icon: string;
  suggested_hourly_rate: number;
  default_labour_vat_rate: number;
};

export type Address = { street?: string; postal_code?: string; city?: string };

export type TenantSummary = { id: string; name: string; industry: string; role: string };

export type TenantDetails = {
  id: string;
  name: string;
  industry: string;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  address: Address | null;
  kvk_number: string | null;
  vat_number: string | null;
  iban: string | null;
  settings: Record<string, unknown>;
  logo_url: string | null;
};

export type TenantFull = TenantDetails;

// Instellingen per organisatie (Instellingen-scherm).
export type TenantSettings = {
  verkoop: { time_tracking: boolean; nearby_customers: boolean; quote_valid_days: number };
  inkoop: { suppliers: boolean };
  planning: { enabled: boolean; hours_per_day: number };
  facturatie: { invoicing: boolean; payment_days: number; default_billing: Billing; mollie_enabled: boolean; mollie_key_hint: string | null };
};

export type Ref = { id: string; name: string };
export type VatRate = 0 | 9 | 21;

export type Customer = {
  id: string;
  kind: 'particulier' | 'zakelijk';
  name: string;
  email: string | null;
  phone: string | null;
  vat_number: string | null;
  address: Address | null;
};
export type CustomerDetail = Customer & {
  quotes: { id: string; number: string | null; title: string | null; status: QuoteStatus; created_at: string }[];
  projects: { id: string; title: string; status: JobStatus; created_at: string }[];
  invoices: { id: string; number: string | null; status: InvoiceStatus; total_incl: number | null; created_at: string }[];
};

export type ItemKind = 'arbeid' | 'materiaal' | 'overig';
export type Item = {
  id: string;
  kind: ItemKind;
  name: string;
  brand: string | null;
  sku: string | null;
  unit: string;
  purchase_price: number | null;
  sale_price: number;
  vat_rate: number;
  track_stock: boolean;
  stock_quantity: number;
  min_stock: number | null;
  supplier_id: string | null;
  supplier_sku: string | null;
  supplier: Ref | null;
};

export type Supplier = {
  id: string;
  name: string;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  address: Address | null;
  vat_number: string | null;
  customer_number: string | null;
  payment_days: number | null;
  notes: string | null;
};
export type PurchaseStatus = 'concept' | 'besteld' | 'deels_ontvangen' | 'ontvangen' | 'geannuleerd';
export type SupplierDetail = Supplier & {
  purchase_orders: { id: string; number: string | null; status: PurchaseStatus; expected_on: string | null; created_at: string }[];
  items: { id: string; name: string; brand: string | null }[];
};
export type PurchaseLine = Line & { received_quantity?: number };
export type PurchaseOrderSummary = {
  id: string;
  number: string | null;
  status: PurchaseStatus;
  reference: string | null;
  expected_on: string | null;
  ordered_at: string | null;
  created_at: string;
  supplier: Ref;
  total_incl: number;
};
export type PurchaseReceipt = {
  id: number;
  order_line_id: string;
  quantity: number;
  received_on: string;
  note: string | null;
  created_at: string;
};
export type PurchaseOrder = Omit<PurchaseOrderSummary, 'total_incl'> &
  Totals & { notes: string | null; lines: (PurchaseLine & { id: string; received_quantity: number })[]; receipts: PurchaseReceipt[] };
export type StockMovement = {
  id: number;
  quantity: number;
  reason: 'beginvoorraad' | 'inkoop' | 'verbruik' | 'correctie' | 'retour';
  job_id: string | null;
  note: string | null;
  created_at: string;
};

export type Line = {
  id?: string;
  // Opmerking: vrije tekst zonder aantal, prijs en btw (alleen in offertes).
  is_note?: boolean;
  item_id?: string | null;
  description: string;
  quantity: number;
  unit: string;
  unit_price: number;
  vat_rate: VatRate;
};
export type Totals = {
  total_excl: number;
  total_vat: number;
  total_incl: number;
  vat_breakdown: { rate: number; excl: number; vat: number }[];
};

export type QuoteStatus = 'concept' | 'verzonden' | 'geaccepteerd' | 'afgewezen' | 'verlopen';
export type QuoteSummary = {
  id: string;
  number: string | null;
  title: string | null;
  status: QuoteStatus;
  valid_until: string | null;
  created_at: string;
  customer: Ref;
  total_incl: number;
};
export type Quote = Omit<QuoteSummary, 'total_incl'> &
  Totals & { notes: string | null; lines: Line[]; project_id: string | null };

export type JobStatus = 'gepland' | 'bezig' | 'opgeleverd' | 'gefactureerd' | 'geannuleerd';
export type JobSummary = {
  id: string;
  title: string;
  status: JobStatus;
  starts_on: string | null;
  ends_on: string | null;
  created_at: string;
  customer: Ref;
  order_id: string | null;
};
export type TimeEntry = {
  id: string;
  work_date: string;
  hours: number | null;
  started_at: string | null;
  billable: boolean;
  note: string | null;
  project_task_id: string | null;
  invoiced: boolean;
};
export type MaterialUsage = {
  id: string;
  item_id: string | null;
  description: string;
  quantity: number;
  unit: string;
  unit_price: number | null;
  billable: boolean;
  order_line_id: string | null;
  invoiced: boolean;
};
export type PlanningBlock = {
  id: string;
  project_id: string;
  project_task_id: string | null;
  assignee_id: string | null;
  starts_on: string;
  ends_on: string;
  hours: number;
  note: string | null;
};
export type PlanningJob = {
  id: string;
  title: string;
  status: string;
  starts_on: string | null;
  ends_on: string | null;
  customer: Ref;
  tasks: { id: string; kind: ItemKind; description: string; unit: string; budget_quantity: number; done: boolean }[];
};
export type Employee = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  avatar_url: string | null;
  user_id: string | null;
  archived_at?: string | null;
};
export type Planning = {
  members: Omit<Employee, 'archived_at'>[];
  projects: PlanningJob[];
  blocks: PlanningBlock[];
};
export type Billing = 'offerte' | 'nacalculatie';
export type JobLine = {
  id: string;
  order_line_id: string;
  item_id: string | null;
  kind: ItemKind;
  description: string;
  budget_quantity: number;
  unit: string;
  unit_price: number;
  vat_rate: number;
  position: number;
  done: boolean;
  actual_quantity: number;
};
export type Job = JobSummary & {
  billing: Billing;
  tasks: JobLine[];
  site_address: Address | null;
  customer: Ref & { phone: string | null; address: Address | null };
  order: { id: string; number: string | null; title: string | null } | null;
  time_entries: TimeEntry[];
  materials: MaterialUsage[];
  invoices: { id: string; number: string | null; status: InvoiceStatus; total_incl: number | null }[];
  total_hours: number;
  uninvoiced_billable_hours: number;
};

export type RunningTimer = {
  id: string;
  started_at: string;
  note: string | null;
  project: { id: string; title: string; customer: Ref };
};
export type Overview = {
  timer: RunningTimer | null;
  open_projects: number;
  open_quotes: number;
  unpaid_invoices: number;
  unpaid_amount: number;
  hours_this_week: number;
};

export type InvoiceStatus = 'concept' | 'definitief' | 'betaald' | 'vervallen';
export type InvoiceSummary = {
  id: string;
  number: string | null;
  kind: 'factuur' | 'credit';
  status: InvoiceStatus;
  issued_on: string | null;
  due_on: string | null;
  created_at: string;
  customer: Ref;
  total_incl: number;
  open_amount: number;
};
export type Invoice = Omit<InvoiceSummary, 'total_incl'> &
  Totals & {
    order: { id: string; number: string | null; title: string | null } | null;
    project: { id: string; title: string } | null;
    customer_snapshot: { name?: string; address?: Address; vat_number?: string; email?: string } | null;
    lines: Line[];
    payments: { id: string; amount: number; paid_on: string; method: string | null }[];
    paid_amount: number;
  };
