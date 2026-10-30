<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Archive, ClipboardList, FilePlus, FileText, Mail, MapPin, Navigation, Pencil, Phone, Receipt, Search } from 'lucide-vue-next';
import type { CustomerDetail } from '../lib/api';
import { tapi } from '../lib/tenant';
import { addressLine, date, euro, invoiceStatus, jobStatus, quoteStatus } from '../lib/format';
import { state } from '../lib/session';
import Avatar from '../components/Avatar.vue';
import PageHeader from '../components/PageHeader.vue';
import StatusBadge from '../components/StatusBadge.vue';
import ErrorAlert from '../components/ErrorAlert.vue';

const props = defineProps<{ id: string }>();
const router = useRouter();
const customer = ref<CustomerDetail | null>(null);
const error = ref('');

onMounted(async () => {
  try {
    customer.value = await tapi<CustomerDetail>(`/customers/${props.id}`);
    // Open op de eerste tab waar iets in staat.
    if (!rows.value[tab.value].length) tab.value = tabs.value.find((t) => rows.value[t.key].length)?.key ?? tab.value;
  } catch (e) {
    error.value = (e as Error).message;
  }
});

const mapsUrl = (q: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;

async function archive() {
  if (!confirm('Klant archiveren? Offertes en facturen blijven bewaard.')) return;
  try {
    await tapi(`/customers/${props.id}`, { method: 'DELETE' });
    await router.replace('/klanten');
  } catch (e) {
    error.value = (e as Error).message;
  }
}

// Documenten van de klant: één tabel met tabs per soort, zoeken en statusfilter.
type Kind = 'invoice' | 'quote' | 'job';
type Row = { id: string; to: string; label: string; sub: string; status: string; amount: number | null };

const invoicing = computed(() => state.settings.facturatie.invoicing);
const tab = ref<Kind>(invoicing.value ? 'invoice' : 'quote');
const search = ref('');
const status = ref('');
watch(tab, () => (status.value = ''));

const rows = computed<Record<Kind, Row[]>>(() => {
  const c = customer.value;
  if (!c) return { invoice: [], quote: [], job: [] };
  return {
    invoice: c.invoices.map((f) => ({ id: f.id, to: `/facturen/${f.id}`, label: f.number ? `Factuur ${f.number}` : 'Conceptfactuur', sub: date(f.created_at), status: f.status, amount: f.total_incl })),
    quote: c.quotes.map((q) => ({ id: q.id, to: `/offertes/${q.id}`, label: q.title || (q.number ? `Offerte ${q.number}` : 'Offerte'), sub: [q.number, date(q.created_at)].filter(Boolean).join(' · '), status: q.status, amount: null })),
    job: c.projects.map((p) => ({ id: p.id, to: `/projecten/${p.id}`, label: p.title, sub: date(p.created_at), status: p.status, amount: null })),
  };
});

const tabs = computed(() =>
  [
    { key: 'invoice' as const, label: 'Facturen', single: 'Factuur', icon: Receipt, show: invoicing.value },
    { key: 'quote' as const, label: 'Offertes', single: 'Offerte', icon: FileText },
    { key: 'job' as const, label: 'Projecten', single: 'Project', icon: ClipboardList },
  ].filter((t) => t.show ?? true),
);

const statusOptions = computed(() => Object.entries({ invoice: invoiceStatus, quote: quoteStatus, job: jobStatus }[tab.value]).map(([key, b]) => ({ key, label: b.label })));

const visible = computed(() => {
  const q = search.value.trim().toLowerCase();
  return rows.value[tab.value].filter(
    (r) => (!status.value || r.status === status.value) && (!q || [r.label, r.sub, r.amount != null ? euro(r.amount) : ''].some((v) => v.toLowerCase().includes(q))),
  );
});

const sum = (list: CustomerDetail['invoices']) => list.reduce((s, f) => s + (f.total_incl ?? 0), 0);
const kpis = computed(() => {
  const c = customer.value;
  if (!c) return [];
  if (invoicing.value) {
    return [
      { value: String(c.invoices.length), label: 'Facturen totaal', tone: 'neutral' },
      { value: euro(sum(c.invoices.filter((f) => f.status === 'betaald'))), label: 'Betaald', tone: 'success' },
      { value: euro(sum(c.invoices.filter((f) => f.status === 'definitief' || f.status === 'vervallen'))), label: 'Openstaand', tone: 'warning' },
    ];
  }
  return [
    { value: String(c.quotes.length), label: 'Offertes totaal', tone: 'neutral' },
    { value: String(c.quotes.filter((q) => q.status === 'geaccepteerd').length), label: 'Akkoord', tone: 'success' },
    { value: String(c.projects.filter((p) => !['gefactureerd', 'geannuleerd'].includes(p.status)).length), label: 'Lopende projecten', tone: 'warning' },
  ];
});
</script>

<template>
  <main class="mx-auto flex min-h-dvh max-w-5xl flex-col px-4 pt-4 sm:px-6 sm:pt-6">
    <PageHeader title="Klantgegevens" back="/klanten">
      <RouterLink :to="`/offertes/nieuw?klant=${id}`" class="btn btn-primary btn-sm sm:btn-md hidden sm:inline-flex"><FilePlus class="size-[18px]" /> Nieuwe offerte</RouterLink>
    </PageHeader>
    <ErrorAlert :message="error" />

    <div v-if="!customer && !error" class="flex justify-center py-20"><span class="loading loading-spinner loading-lg" /></div>

    <div v-if="customer" class="grid items-start gap-8 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-0">
      <!-- Profiel -->
      <aside class="lg:sticky lg:top-6 lg:border-r lg:border-[var(--line)] lg:pr-8">
        <div class="profile-cover">
          <Avatar :name="customer.name" size="lg" class="profile-avatar bg-base-100!" />
        </div>

        <h2 class="mt-14 text-xl font-bold tracking-tight">{{ customer.name }}</h2>
        <p class="text-primary mt-0.5 text-sm font-medium">{{ customer.kind === 'zakelijk' ? 'Zakelijke klant' : 'Particuliere klant' }}</p>

        <dl class="text-base-content/75 mt-3 space-y-1 text-sm">
          <div v-if="customer.email" class="flex gap-1.5"><dt class="text-base-content/50">E-mail:</dt><dd class="min-w-0 truncate"><a :href="`mailto:${customer.email}`" class="hover:text-primary">{{ customer.email }}</a></dd></div>
          <div v-if="customer.phone" class="flex gap-1.5"><dt class="text-base-content/50">Telefoon:</dt><dd><a :href="`tel:${customer.phone}`" class="hover:text-primary">{{ customer.phone }}</a></dd></div>
          <div v-if="customer.vat_number" class="flex gap-1.5"><dt class="text-base-content/50">Btw:</dt><dd>{{ customer.vat_number }}</dd></div>
          <p v-if="!customer.phone && !customer.email" class="text-base-content/45">Geen contactgegevens</p>
        </dl>

        <div class="mt-5 flex gap-2">
          <RouterLink :to="`/offertes/nieuw?klant=${id}`" class="btn btn-primary flex-1 sm:hidden"><FilePlus class="size-[18px]" /> Offerte</RouterLink>
          <a v-if="customer.phone" :href="`tel:${customer.phone}`" class="btn bg-base-100 flex-1 border-[var(--line-strong)]"><Phone class="size-[18px]" /> Bellen</a>
          <a v-if="customer.email" :href="`mailto:${customer.email}`" class="btn bg-base-100 flex-1 border-[var(--line-strong)]"><Mail class="size-[18px]" /> Mailen</a>
          <RouterLink :to="`/klanten/${id}/bewerken`" class="btn bg-base-100 btn-square border-[var(--line-strong)]" aria-label="Klant bewerken" title="Bewerken"><Pencil class="size-[18px]" /></RouterLink>
        </div>

        <hr class="my-6 border-[var(--line)]" />

        <h3 class="text-sm font-semibold">Adres</h3>
        <template v-if="customer.address && addressLine(customer.address)">
          <p class="text-base-content/70 mt-1.5 text-sm">{{ addressLine(customer.address) }}</p>
          <a :href="mapsUrl(addressLine(customer.address))" target="_blank" rel="noopener" class="map-preview mt-3">
            <MapPin class="text-primary absolute top-[38%] left-[58%] size-7 -translate-x-1/2 -translate-y-full drop-shadow" fill="currentColor" stroke="white" />
            <span class="map-button"><Navigation class="size-4" /> Route plannen</span>
          </a>
        </template>
        <p v-else class="text-base-content/45 mt-1.5 text-sm">Geen adres bekend.</p>

        <button class="btn btn-ghost btn-sm text-base-content/50 hover:text-error mt-6 -ml-3" @click="archive"><Archive class="size-4" /> Klant archiveren</button>
      </aside>

      <!-- Documenten -->
      <section class="min-w-0 lg:pl-8">
        <div class="mb-4 flex gap-1 overflow-x-auto [scrollbar-width:none] rounded-xl bg-[color-mix(in_oklch,var(--color-base-content)_6%,transparent)] p-1">
          <button
            v-for="t in tabs"
            :key="t.key"
            type="button"
            class="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg px-2.5 text-sm font-semibold whitespace-nowrap transition"
            :class="tab === t.key ? 'bg-base-100 shadow-sm' : 'text-base-content/55 hover:text-base-content'"
            @click="tab = t.key"
          >
            <component :is="t.icon" class="hidden size-4 sm:block" />
            {{ t.label }}
            <span class="text-base-content/45 text-xs tabular-nums">{{ rows[t.key].length }}</span>
          </button>
        </div>

        <div class="mb-4 grid gap-2 sm:grid-cols-[minmax(0,1fr)_12rem]">
          <label class="input w-full">
            <Search class="size-[18px] opacity-45" />
            <input v-model="search" type="search" placeholder="Zoek op nummer, omschrijving of bedrag" />
          </label>
          <select v-model="status" class="select w-full" aria-label="Status">
            <option value="">Alle statussen</option>
            <option v-for="o in statusOptions" :key="o.key" :value="o.key">{{ o.label }}</option>
          </select>
        </div>

        <div class="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3">
          <div v-for="k in kpis" :key="k.label" class="stat-tile" :class="[`is-${k.tone}`, { 'hidden sm:block': k.tone === 'neutral' }]">
            <p class="stat-tile-value truncate">{{ k.value }}</p>
            <p class="mt-1 truncate text-xs sm:text-sm">{{ k.label }}</p>
          </div>
        </div>

        <div class="doc-table">
          <div class="doc-row doc-head">
            <span>{{ tabs.find((t) => t.key === tab)?.single }}</span>
            <span>Status</span>
            <span class="text-right">Bedrag</span>
            <span class="text-right">Beheer</span>
          </div>
          <RouterLink v-for="r in visible" :key="r.id" :to="r.to" class="doc-row">
            <span class="flex min-w-0 items-center gap-3">
              <span class="doc-icon"><component :is="tabs.find((t) => t.key === tab)?.icon" class="size-[18px]" :stroke-width="1.8" /></span>
              <span class="min-w-0">
                <span class="block truncate font-semibold">{{ r.label }}</span>
                <span class="text-base-content/50 block truncate text-xs">{{ r.sub }}</span>
              </span>
            </span>
            <span class="doc-status"><StatusBadge :type="tab" :status="r.status" /></span>
            <span class="doc-amount">{{ r.amount != null ? euro(r.amount) : '—' }}</span>
            <span class="doc-manage"><span class="btn btn-ghost btn-sm btn-square" aria-hidden="true"><Pencil class="size-4" /></span></span>
          </RouterLink>
          <p v-if="!visible.length" class="text-base-content/50 px-4 py-10 text-center text-sm">
            {{ rows[tab].length ? 'Niets gevonden met deze filters.' : `Nog geen ${tabs.find((t) => t.key === tab)?.label.toLowerCase()} voor deze klant.` }}
          </p>
        </div>
      </section>
    </div>
  </main>
</template>
