<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ClipboardList, CornerDownLeft, FileText, Receipt, Search, Truck, Users, X } from 'lucide-vue-next';
import type { Customer, InvoiceSummary, JobSummary, QuoteSummary, Supplier } from '../lib/api';
import { tapi } from '../lib/tenant';
import { date, euro } from '../lib/format';
import { state } from '../lib/session';

// Zoeken door de hele administratie: klanten, projecten en leveranciers via de API,
// offertes en facturen in de browser (die lijsten worden één keer per minuut opgehaald).
defineProps<{ variant?: 'light' | 'color' }>();

type Hit = { key: string; to: string; label: string; sub: string; icon: Component; group: string };

const route = useRoute();
const router = useRouter();
const input = ref<HTMLInputElement | null>(null);
const root = ref<HTMLElement | null>(null);
const term = ref('');
const open = ref(false);
const loading = ref(false);
const error = ref('');
const hits = ref<Hit[]>([]);
const active = ref(0);
let timer: ReturnType<typeof setTimeout> | undefined;
let lists: { at: number; tenant: string; quotes: QuoteSummary[]; invoices: InvoiceSummary[] } | null = null;

async function documentLists() {
  const tenant = state.tenant?.id ?? '';
  if (lists && lists.tenant === tenant && Date.now() - lists.at < 60_000) return lists;
  const [quotes, invoices] = await Promise.all([
    tapi<QuoteSummary[]>('/quotes'),
    state.settings.facturatie.invoicing ? tapi<InvoiceSummary[]>('/invoices') : Promise.resolve([]),
  ]);
  lists = { at: Date.now(), tenant, quotes, invoices };
  return lists;
}

async function run(q: string) {
  const encoded = encodeURIComponent(q);
  const needle = q.toLowerCase();
  const has = (...values: (string | null | undefined)[]) => values.some((v) => v?.toLowerCase().includes(needle));
  const [customers, projects, suppliers, docs] = await Promise.all([
    tapi<Customer[]>(`/customers?search=${encoded}`),
    tapi<JobSummary[]>(`/projects?search=${encoded}`),
    state.settings.inkoop.suppliers ? tapi<Supplier[]>(`/suppliers?search=${encoded}`) : Promise.resolve([]),
    documentLists(),
  ]);
  return [
    ...customers.slice(0, 5).map((c) => ({ key: `c${c.id}`, to: `/klanten/${c.id}`, label: c.name, sub: c.address?.city ?? c.email ?? c.phone ?? '', icon: Users, group: 'Klanten' })),
    ...projects.slice(0, 5).map((p) => ({ key: `p${p.id}`, to: `/projecten/${p.id}`, label: p.title, sub: p.customer.name, icon: ClipboardList, group: 'Projecten' })),
    ...docs.quotes
      .filter((x) => has(x.number, x.title, x.customer.name, euro(x.total_incl)))
      .slice(0, 5)
      .map((x) => ({ key: `q${x.id}`, to: `/offertes/${x.id}`, label: x.title || x.number || 'Offerte', sub: [x.number, x.customer.name, euro(x.total_incl)].filter(Boolean).join(' · '), icon: FileText, group: 'Offertes' })),
    ...docs.invoices
      .filter((x) => has(x.number, x.customer.name, euro(x.total_incl)))
      .slice(0, 5)
      .map((x) => ({ key: `i${x.id}`, to: `/facturen/${x.id}`, label: x.number ? `Factuur ${x.number}` : 'Conceptfactuur', sub: [x.customer.name, date(x.issued_on ?? x.created_at), euro(x.total_incl)].filter(Boolean).join(' · '), icon: Receipt, group: 'Facturen' })),
    ...suppliers.slice(0, 5).map((s) => ({ key: `s${s.id}`, to: `/leveranciers/${s.id}`, label: s.name, sub: s.contact_name ?? s.email ?? '', icon: Truck, group: 'Leveranciers' })),
  ];
}

watch(term, (value) => {
  clearTimeout(timer);
  error.value = '';
  active.value = 0;
  const q = value.trim();
  if (!q) {
    hits.value = [];
    loading.value = false;
    return;
  }
  loading.value = true;
  timer = setTimeout(async () => {
    try {
      const result = await run(q);
      if (term.value.trim() === q) hits.value = result;
    } catch (e) {
      error.value = (e as Error).message;
    } finally {
      if (term.value.trim() === q) loading.value = false;
    }
  }, 220);
});

const groups = computed(() => {
  const out: { name: string; items: (Hit & { index: number })[] }[] = [];
  hits.value.forEach((hit, index) => {
    let group = out.find((g) => g.name === hit.group);
    if (!group) out.push((group = { name: hit.group, items: [] }));
    group.items.push({ ...hit, index });
  });
  return out;
});

function go(hit: Hit | undefined) {
  if (!hit) return;
  close();
  term.value = '';
  router.push(hit.to);
}

function close() {
  open.value = false;
  input.value?.blur();
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    active.value = Math.min(active.value + 1, hits.value.length - 1);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    active.value = Math.max(active.value - 1, 0);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    go(hits.value[active.value]);
  } else if (e.key === 'Escape') {
    close();
  }
}

// Ctrl/Cmd+K of "/" focust het zoekveld; klikken buiten het veld sluit de resultaten.
function onGlobalKey(e: KeyboardEvent) {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName);
  if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing)) {
    if (!root.value?.offsetParent) return; // dit exemplaar is verborgen (mobiel vs. desktop)
    e.preventDefault();
    input.value?.focus();
  }
}
function onDocClick(e: MouseEvent) {
  if (!root.value?.contains(e.target as Node)) open.value = false;
}
onMounted(() => {
  window.addEventListener('keydown', onGlobalKey);
  document.addEventListener('click', onDocClick);
});
onBeforeUnmount(() => {
  clearTimeout(timer);
  window.removeEventListener('keydown', onGlobalKey);
  document.removeEventListener('click', onDocClick);
});
watch(() => route.fullPath, () => (open.value = false));

const isMac = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform);
</script>

<template>
  <div ref="root" class="global-search" :class="`is-${variant ?? 'light'}`">
    <label class="global-search-field">
      <Search class="size-[18px] shrink-0 opacity-55" />
      <input
        ref="input"
        v-model="term"
        type="search"
        placeholder="Zoek klanten, projecten, offertes, facturen…"
        aria-label="Zoeken"
        autocomplete="off"
        @focus="open = true"
        @keydown="onKeydown"
      />
      <span v-if="loading" class="loading loading-spinner loading-xs opacity-60" />
      <button v-else-if="term" type="button" class="opacity-50 hover:opacity-90" aria-label="Zoekterm wissen" @click="term = ''; input?.focus()"><X class="size-4" /></button>
      <kbd v-else class="global-search-kbd">{{ isMac ? '⌘' : 'Ctrl' }} K</kbd>
    </label>

    <div v-if="open && term.trim()" class="global-search-panel" role="listbox">
      <p v-if="error" class="text-error px-4 py-3 text-sm">{{ error }}</p>
      <p v-else-if="loading && !hits.length" class="text-base-content/50 px-4 py-6 text-center text-sm">Zoeken…</p>
      <p v-else-if="!hits.length" class="text-base-content/50 px-4 py-6 text-center text-sm">Niets gevonden voor “{{ term.trim() }}”.</p>
      <template v-else>
        <div v-for="g in groups" :key="g.name" class="py-1">
          <p class="eyebrow px-4 pt-2 pb-1">{{ g.name }}</p>
          <button
            v-for="hit in g.items"
            :key="hit.key"
            type="button"
            role="option"
            class="global-search-hit"
            :class="{ 'is-active': hit.index === active }"
            :aria-selected="hit.index === active"
            @mouseenter="active = hit.index"
            @click="go(hit)"
          >
            <span class="doc-icon size-8"><component :is="hit.icon" class="size-4" :stroke-width="1.8" /></span>
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm font-semibold">{{ hit.label }}</span>
              <span v-if="hit.sub" class="text-base-content/50 block truncate text-xs">{{ hit.sub }}</span>
            </span>
            <CornerDownLeft v-if="hit.index === active" class="size-4 shrink-0 opacity-35" />
          </button>
        </div>
      </template>
    </div>
  </div>
</template>
