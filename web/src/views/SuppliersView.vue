<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ChevronRight, Search, Truck } from 'lucide-vue-next';
import type { Supplier } from '../lib/api';
import { tapi } from '../lib/tenant';
import { addressLine } from '../lib/format';
import PageHeader from '../components/PageHeader.vue';
import ErrorAlert from '../components/ErrorAlert.vue';
import EmptyState from '../components/EmptyState.vue';
import Fab from '../components/Fab.vue';

const suppliers = ref<Supplier[]>([]);
const search = ref('');
const loading = ref(true);
const error = ref('');

onMounted(async () => {
  try {
    suppliers.value = await tapi<Supplier[]>('/suppliers');
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
});

const filtered = computed(() => {
  const q = search.value.trim().toLowerCase();
  return q ? suppliers.value.filter((s) => [s.name, s.contact_name, s.phone, s.email, s.address?.city].some((v) => v?.toLowerCase().includes(q))) : suppliers.value;
});
</script>

<template>
  <main class="mx-auto flex min-h-dvh max-w-3xl flex-col px-4 pt-4 pb-28 sm:px-6 sm:pt-8">
    <PageHeader title="Leveranciers" :subtitle="`${suppliers.length} leveranciers`" back="/inkoop" />
    <label v-if="suppliers.length > 5" class="input mb-4 w-full">
      <Search class="size-5 opacity-50" />
      <input v-model="search" type="search" placeholder="Zoek op naam, contactpersoon of plaats" />
    </label>
    <ErrorAlert :message="error" />
    <div v-if="loading" class="flex justify-center py-16"><span class="loading loading-spinner loading-lg" /></div>

    <ul v-else-if="filtered.length" class="bg-base-100 rounded-box divide-base-200 divide-y shadow-sm">
      <li v-for="s in filtered" :key="s.id">
        <RouterLink :to="`/leveranciers/${s.id}`" class="flex items-center gap-3 p-4">
          <span class="bg-base-200 grid size-10 shrink-0 place-items-center rounded-full font-semibold">{{ s.name[0]?.toUpperCase() }}</span>
          <span class="min-w-0 flex-1">
            <span class="block truncate font-medium">{{ s.name }}</span>
            <span class="text-base-content/60 block truncate text-sm">{{ s.contact_name || addressLine(s.address) || s.phone || s.email || '—' }}</span>
          </span>
          <ChevronRight class="size-4 opacity-40" />
        </RouterLink>
      </li>
    </ul>
    <EmptyState v-else :icon="Truck" :title="search ? 'Niemand gevonden' : 'Nog geen leveranciers'" :text="search ? undefined : 'Leg hier vast waar je inkoopt. Dan bestel je met een paar tikken en boek je de levering op voorraad.'" />

    <Fab to="/leveranciers/nieuw" label="Leverancier" />
  </main>
</template>
