import { reactive } from 'vue';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { api, type Employee, type TenantDetails, type TenantSettings, type TenantSummary } from './api';

const STORAGE_KEY = 'vakwerk.tenant';

function readStoredTenant(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function defaultSettings(): TenantSettings {
  return { verkoop: { time_tracking: true, nearby_customers: false, quote_valid_days: 14 }, inkoop: { suppliers: true },
    planning: { enabled: true, hours_per_day: 8 }, facturatie: { invoicing: true, payment_days: 14, default_billing: 'offerte', mollie_enabled: false, mollie_key_hint: null } };
}

export const state = reactive({
  ready: false,
  session: null as Session | null,
  tenants: null as TenantSummary[] | null,
  tenant: null as TenantDetails | null,
  // De medewerker die bij de ingelogde gebruiker hoort (naam en foto in het menu).
  me: null as Employee | null,
  // Standaard staat alles aan, behalve Mollie; tot de instellingen binnen zijn verbergen we dus niets.
  settings: defaultSettings(),
});

let initPromise: Promise<void> | null = null;

export function initSession(): Promise<void> {
  initPromise ??= (async () => {
    const { data } = await supabase.auth.getSession();
    state.session = data.session;
    supabase.auth.onAuthStateChange((_event, session) => {
      state.session = session;
      if (!session) {
        state.tenants = null;
        state.tenant = null;
        state.me = null;
      }
    });
    state.ready = true;
  })();
  return initPromise;
}

export async function loadTenants(force = false): Promise<TenantSummary[]> {
  if (!state.tenants || force) state.tenants = await api<TenantSummary[]>('/me/tenants');
  return state.tenants;
}

// Het actieve bedrijf: het laatst gekozen, anders het eerste.
export async function loadCurrentTenant(): Promise<TenantDetails | null> {
  const tenants = await loadTenants();
  const stored = readStoredTenant();
  const pick = tenants.find((t) => t.id === stored) ?? tenants[0];
  if (!pick) return null;
  if (state.tenant?.id !== pick.id) {
    state.tenant = await api<TenantDetails>(`/tenants/${pick.id}`);
    await Promise.all([loadSettings(), loadMe()]);
  }
  return state.tenant;
}

export async function loadMe(): Promise<Employee | null> {
  state.me = null;
  if (!state.tenant || !state.session) return null;
  try {
    const employees = await api<Employee[]>(`/tenants/${state.tenant.id}/employees`);
    state.me = employees.find((e) => e.user_id === state.session!.user.id) ?? null;
  } catch (e) {
    console.error('Medewerker van de gebruiker kon niet worden geladen.', e);
  }
  return state.me;
}

export async function loadSettings(): Promise<TenantSettings> {
  if (!state.tenant) return state.settings;
  try {
    state.settings = await api<TenantSettings>(`/tenants/${state.tenant.id}/settings`);
  } catch (e) {
    console.error('Instellingen konden niet worden geladen; standaardwaarden gebruikt.', e);
    state.settings = defaultSettings();
  }
  return state.settings;
}

export function setCurrentTenant(tenant: TenantDetails) {
  const changed = state.tenant?.id !== tenant.id;
  state.tenant = tenant;
  if (changed) {
    void loadSettings();
    void loadMe();
  }
  try {
    localStorage.setItem(STORAGE_KEY, tenant.id);
  } catch {
    /* privémodus: dan kiezen we de volgende keer het eerste bedrijf */
  }
}

export async function signOut() {
  await supabase.auth.signOut();
  state.tenants = null;
  state.tenant = null;
  state.me = null;
}
