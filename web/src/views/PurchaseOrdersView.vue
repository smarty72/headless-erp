<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ChevronRight, ShoppingCart, Truck } from 'lucide-vue-next';
import type { PurchaseOrderSummary, PurchaseStatus } from '../lib/api';
import { tapi } from '../lib/tenant';
import { date, euro } from '../lib/format';
import PageHeader from '../components/PageHeader.vue';
import StatusBadge from '../components/StatusBadge.vue';
import ErrorAlert from '../components/ErrorAlert.vue';
import EmptyState from '../components/EmptyState.vue';
import Fab from '../components/Fab.vue';

const orders = ref<PurchaseOrderSummary[]>([]);
const filter = ref<'onderweg' | PurchaseStatus | 'alles'>('onderweg');
const loading = ref(true);
const error = ref('');

onMounted(async () => {
  try {
    orders.value = await tapi<PurchaseOrderSummary[]>('/purchase-orders');
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
});

const filters = [
  { key: 'onderweg', label: 'Onderweg' },
  { key: 'concept', label: 'Concept' },
  { key: 'ontvangen', label: 'Ontvangen' },
  { key: 'alles', label: 'Alles' },
] as const;
const filtered = computed(() =>
  orders.value.filter((o) =>
    filter.value === 'alles' ? true : filter.value === 'onderweg' ? o.status === 'besteld' || o.status === 'deels_ontvangen' : o.status === filter.value,
  ),
);
</script>

<template>
  <main class="mx-auto flex min-h-dvh max-w-3xl flex-col px-4 pt-4 pb-28 sm:px-6 sm:pt-8">
    <PageHeader title="Inkoop" subtitle="Bestellen en ontvangen">
      <RouterLink to="/leveranciers" class="btn btn-ghost btn-sm"><Truck class="size-4" /> Leveranciers</RouterLink>
    </PageHeader>
    <div class="mb-4 flex gap-2 overflow-x-auto">
      <button v-for="f in filters" :key="f.key" class="btn btn-sm rounded-full" :class="filter === f.key ? 'btn-neutral' : 'btn-ghost bg-base-100'" @click="filter = f.key">{{ f.label }}</button>
    </div>
    <ErrorAlert :message="error" />
    <div v-if="loading" class="flex justify-center py-16"><span class="loading loading-spinner loading-lg" /></div>

    <ul v-else-if="filtered.length" class="bg-base-100 rounded-box divide-base-200 divide-y shadow-sm">
      <li v-for="o in filtered" :key="o.id">
        <RouterLink :to="`/inkoop/${o.id}`" class="flex items-center gap-3 p-4">
          <span class="min-w-0 flex-1">
            <span class="block truncate font-medium">{{ o.supplier.name }}<span v-if="o.reference" class="text-base-content/60 font-normal"> · {{ o.reference }}</span></span>
            <span class="text-base-content/60 text-sm">
              {{ [o.number, date(o.created_at)].filter(Boolean).join(' · ') }}<template v-if="o.expected_on && o.status !== 'ontvangen'"> · verwacht {{ date(o.expected_on) }}</template>
            </span>
          </span>
          <span class="flex flex-col items-end gap-1">
            <span class="font-semibold tabular-nums">{{ euro(o.total_incl) }}</span>
            <StatusBadge type="purchase" :status="o.status" />
          </span>
          <ChevronRight class="size-4 opacity-40" />
        </RouterLink>
      </li>
    </ul>
    <EmptyState v-else :icon="ShoppingCart" title="Geen inkooporders" text="Bestel materiaal bij je leverancier en boek de levering in. Artikelen met voorraadbeheer gaan dan automatisch omhoog." />

    <Fab to="/inkoop/nieuw" label="Inkooporder" />
  </main>
</template>
