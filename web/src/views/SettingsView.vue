<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { Check, ChevronRight } from 'lucide-vue-next';
import { api, type Billing, type TenantSettings } from '../lib/api';
import { loadSettings, state } from '../lib/session';
import PageHeader from '../components/PageHeader.vue';
import ErrorAlert from '../components/ErrorAlert.vue';

// Opties per organisatie, onderverdeeld in type. Alleen eigenaar en beheerder mogen wijzigen.
const form = reactive({ invoicing: true, payment_days: 14, default_billing: 'offerte' as Billing, quote_valid_days: 14, nearby_customers: false, planning: true, hours_per_day: 8, time_tracking: true, suppliers: true, mollie_enabled: false, mollie_api_key: '' });
const keyHint = ref<string | null>(null);
const saving = ref(false);
const saved = ref(false);
const error = ref('');

const canEdit = computed(() => {
  const role = state.tenants?.find((t) => t.id === state.tenant?.id)?.role;
  return role === 'owner' || role === 'admin';
});

function apply(s: TenantSettings) {
  form.time_tracking = s.verkoop.time_tracking;
  form.nearby_customers = s.verkoop.nearby_customers;
  form.quote_valid_days = s.verkoop.quote_valid_days;
  form.suppliers = s.inkoop.suppliers;
  form.planning = s.planning.enabled;
  form.hours_per_day = s.planning.hours_per_day;
  form.invoicing = s.facturatie.invoicing;
  form.payment_days = s.facturatie.payment_days;
  form.default_billing = s.facturatie.default_billing;
  form.mollie_enabled = s.facturatie.mollie_enabled;
  form.mollie_api_key = '';
  keyHint.value = s.facturatie.mollie_key_hint;
}

onMounted(async () => {
  try {
    await loadSettings();
    apply(state.settings);
  } catch (e) {
    error.value = (e as Error).message;
  }
});

async function save() {
  saving.value = true;
  saved.value = false;
  error.value = '';
  try {
    const s = await api<TenantSettings>(`/tenants/${state.tenant!.id}/settings`, {
      method: 'PUT',
      json: {
        verkoop: { time_tracking: form.time_tracking, nearby_customers: form.nearby_customers && form.time_tracking, quote_valid_days: Math.round(Number(form.quote_valid_days)) || 14 },
        inkoop: { suppliers: form.suppliers },
        planning: { enabled: form.planning, hours_per_day: Number(form.hours_per_day) || 8 },
        facturatie: { invoicing: form.invoicing, default_billing: form.default_billing, payment_days: Math.round(Number(form.payment_days)) || 14, mollie_enabled: form.mollie_enabled, mollie_api_key: form.mollie_api_key.trim() || undefined },
      },
    });
    state.settings = s;
    apply(s);
    saved.value = true;
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <main class="mx-auto flex min-h-dvh max-w-xl flex-col px-4 pt-4 pb-10 sm:px-6 sm:pt-8">
    <PageHeader title="Instellingen" subtitle="Kies wat je organisatie gebruikt" />
    <ErrorAlert :message="error" />
    <p v-if="!canEdit" class="alert alert-info alert-soft mb-4">Alleen een eigenaar of beheerder kan instellingen wijzigen.</p>

    <form class="flex flex-col gap-4" @submit.prevent="save">
      <fieldset class="bg-base-100 rounded-box divide-base-200 divide-y px-4 py-2 shadow-sm" :disabled="!canEdit">
        <legend class="sr-only">Verkoop</legend>
        <h2 class="text-base-content/60 pt-2 pb-1 text-xs font-semibold tracking-wide uppercase" aria-hidden="true">Verkoop</h2>
        <label class="flex items-center justify-between gap-3 py-2.5">
          <span class="min-w-0">
            <span class="block text-sm font-medium">Uren registreren</span>
            <span class="text-base-content/60 block text-xs">Timer, “Aan het werk” en uren op opdrachten</span>
          </span>
          <input v-model="form.time_tracking" type="checkbox" class="toggle toggle-primary toggle-sm" />
        </label>
        <label v-if="form.time_tracking" class="flex items-center justify-between gap-3 py-2.5">
          <span class="min-w-0">
            <span class="block text-sm font-medium">Klant in de buurt melden</span>
            <span class="text-base-content/60 block text-xs">Stelt voor om uren te starten als je bij een klant bent. Je browser vraagt eenmalig toestemming voor je locatie.</span>
          </span>
          <input v-model="form.nearby_customers" type="checkbox" class="toggle toggle-primary toggle-sm" />
        </label>
        <label class="flex items-center justify-between gap-3 py-2.5">
          <span class="min-w-0">
            <span class="block text-sm font-medium">Geldig tot</span>
            <span class="text-base-content/60 block text-xs">Een offerte is zoveel dagen geldig</span>
          </span>
          <span class="flex items-center gap-2 text-sm">
            <input v-model.number="form.quote_valid_days" type="number" inputmode="numeric" min="1" max="365" step="1" class="input input-sm w-16 text-right" aria-label="Aantal dagen" required />
            dagen
          </span>
        </label>
      </fieldset>

      <fieldset class="bg-base-100 rounded-box divide-base-200 divide-y px-4 py-2 shadow-sm" :disabled="!canEdit">
        <legend class="sr-only">Planning</legend>
        <h2 class="text-base-content/60 pt-2 pb-1 text-xs font-semibold tracking-wide uppercase" aria-hidden="true">Planning</h2>
        <label class="flex items-center justify-between gap-3 py-2.5">
          <span class="min-w-0">
            <span class="block text-sm font-medium">Planning gebruiken</span>
            <span class="text-base-content/60 block text-xs">Tijdlijn waarop je opdrachten en uren per medewerker inplant</span>
          </span>
          <input v-model="form.planning" type="checkbox" class="toggle toggle-primary toggle-sm" />
        </label>
        <label v-if="form.planning" class="flex items-center justify-between gap-3 py-2.5">
          <span class="min-w-0">
            <span class="block text-sm font-medium">Uren per werkdag</span>
            <span class="text-base-content/60 block text-xs">Standaard aantal uren van een nieuw blok</span>
          </span>
          <span class="flex items-center gap-2 text-sm">
            <input v-model.number="form.hours_per_day" type="number" inputmode="decimal" min="1" max="24" step="0.5" class="input input-sm w-16 text-right" aria-label="Uren per dag" required />
            uur
          </span>
        </label>
      </fieldset>

      <fieldset class="bg-base-100 rounded-box divide-base-200 divide-y px-4 py-2 shadow-sm" :disabled="!canEdit">
        <legend class="sr-only">Inkoop</legend>
        <h2 class="text-base-content/60 pt-2 pb-1 text-xs font-semibold tracking-wide uppercase" aria-hidden="true">Inkoop</h2>
        <label class="flex items-center justify-between gap-3 py-2.5">
          <span class="min-w-0">
            <span class="block text-sm font-medium">Leveranciers</span>
            <span class="text-base-content/60 block text-xs">Leveranciers, inkooporders en ontvangst met voorraadboeking</span>
          </span>
          <input v-model="form.suppliers" type="checkbox" class="toggle toggle-primary toggle-sm" />
        </label>
      </fieldset>

      <fieldset class="bg-base-100 rounded-box divide-base-200 divide-y px-4 py-2 shadow-sm" :disabled="!canEdit">
        <legend class="sr-only">Facturatie</legend>
        <h2 class="text-base-content/60 pt-2 pb-1 text-xs font-semibold tracking-wide uppercase" aria-hidden="true">Facturatie</h2>
        <label class="flex items-center justify-between gap-3 py-2.5">
          <span class="min-w-0">
            <span class="block text-sm font-medium">Factureren</span>
            <span class="text-base-content/60 block text-xs">Facturen maken en betalingen bijhouden</span>
          </span>
          <input v-model="form.invoicing" type="checkbox" class="toggle toggle-primary toggle-sm" />
        </label>
        <template v-if="form.invoicing">
          <div class="py-2.5">
            <span class="block text-sm font-medium">Opdrachten factureren op basis van</span>
            <span class="text-base-content/60 mb-2 block text-xs">Standaard voor nieuwe opdrachten; per opdracht aan te passen</span>
            <div class="join w-full">
              <input v-model="form.default_billing" type="radio" value="offerte" name="billing" class="join-item btn btn-sm flex-1" aria-label="Offerte" />
              <input v-model="form.default_billing" type="radio" value="nacalculatie" name="billing" class="join-item btn btn-sm flex-1" aria-label="Nacalculatie" />
            </div>
          </div>
          <label class="flex items-center justify-between gap-3 py-2.5">
            <span class="min-w-0">
              <span class="block text-sm font-medium">Betaaltermijn</span>
              <span class="text-base-content/60 block text-xs">Facturen moeten binnen zoveel dagen betaald zijn</span>
            </span>
            <span class="flex items-center gap-2 text-sm">
              <input v-model.number="form.payment_days" type="number" inputmode="numeric" min="0" max="120" step="1" class="input input-sm w-16 text-right" aria-label="Aantal dagen" required />
              dagen
            </span>
          </label>
          <label class="flex items-center justify-between gap-3 py-2.5">
            <span class="min-w-0">
              <span class="block text-sm font-medium">Mollie</span>
              <span class="text-base-content/60 block text-xs">Facturen betalen met een QR-code (iDEAL)</span>
            </span>
            <input v-model="form.mollie_enabled" type="checkbox" class="toggle toggle-primary toggle-sm" />
          </label>
          <div v-if="form.mollie_enabled" class="py-2.5">
            <label class="block">
              <span class="mb-1 block text-xs font-medium">API-sleutel</span>
              <input
                v-model="form.mollie_api_key"
                type="password"
                autocomplete="off"
                class="input input-sm w-full font-mono"
                :placeholder="keyHint ? `Opgeslagen: ${keyHint} (leeg laten om te behouden)` : 'test_… of live_…'"
              />
            </label>
            <p class="text-base-content/60 mt-1 text-xs">Mollie-dashboard → Ontwikkelaars → API-sleutels. Begin met een <code>test_</code>-sleutel; na opslaan wordt hij niet meer getoond.</p>
          </div>
        </template>
      </fieldset>

      <RouterLink to="/instellingen/email" class="bg-base-100 rounded-box flex items-center justify-between gap-3 px-4 py-3 shadow-sm">
        <span class="min-w-0">
          <span class="block text-sm font-medium">E-mailsjablonen</span>
          <span class="text-base-content/60 block text-xs">Teksten voor het mailen van offertes en facturen</span>
        </span>
        <ChevronRight class="size-4 opacity-50" />
      </RouterLink>

      <button class="btn btn-primary w-full" :disabled="saving || !canEdit">
        <span v-if="saving" class="loading loading-spinner" /><Check v-else class="size-5" /> Opslaan
      </button>
      <p v-if="saved" class="text-success text-center text-sm" role="status">Opgeslagen.</p>
    </form>
  </main>
</template>
