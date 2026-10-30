<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Check, Search, Truck, X } from 'lucide-vue-next';
import type { Supplier } from '../lib/api';
import { tapi } from '../lib/tenant';
import { addressLine } from '../lib/format';

// Leverancier kiezen, of ter plekke een nieuwe aanmaken (alleen naam en telefoon).
const model = defineModel<Supplier | null>({ required: true });
const suppliers = ref<Supplier[]>([]);
const search = ref('');
const adding = ref(false);
const busy = ref(false);
const error = ref('');
const draft = ref({ name: '', phone: '' });

onMounted(async () => {
  try {
    suppliers.value = await tapi<Supplier[]>('/suppliers');
  } catch (e) {
    error.value = (e as Error).message;
  }
});

const filtered = computed(() => {
  const q = search.value.trim().toLowerCase();
  return q ? suppliers.value.filter((s) => [s.name, s.contact_name, s.email].some((v) => v?.toLowerCase().includes(q))) : suppliers.value;
});

async function create() {
  busy.value = true;
  error.value = '';
  try {
    const s = await tapi<Supplier>('/suppliers', {
      method: 'POST',
      json: { name: draft.value.name.trim(), phone: draft.value.phone.trim() || undefined },
    });
    suppliers.value.push(s);
    model.value = s;
    adding.value = false;
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div>
    <div v-if="model" class="bg-base-100 rounded-box flex items-center gap-3 p-4 shadow-sm">
      <div class="min-w-0 flex-1">
        <p class="truncate font-semibold">{{ model.name }}</p>
        <p class="text-base-content/60 truncate text-sm">{{ model.contact_name || addressLine(model.address) || model.phone || 'Geen contactgegevens' }}</p>
      </div>
      <button type="button" class="btn btn-ghost btn-sm" @click="model = null">Wijzig</button>
    </div>

    <div v-else-if="adding" class="bg-base-100 rounded-box flex flex-col gap-3 p-4 shadow-sm">
      <label class="floating-label">
        <span>Naam leverancier *</span>
        <input v-model="draft.name" class="input w-full" placeholder="Naam leverancier *" autofocus />
      </label>
      <label class="floating-label">
        <span>Telefoon</span>
        <input v-model="draft.phone" type="tel" class="input w-full" placeholder="Telefoon" />
      </label>
      <div class="flex gap-2">
        <button type="button" class="btn btn-ghost" @click="adding = false"><X class="size-4" /> Annuleer</button>
        <button type="button" class="btn btn-primary flex-1" :disabled="!draft.name.trim() || busy" @click="create">
          <span v-if="busy" class="loading loading-spinner" /><Check v-else class="size-4" /> Leverancier toevoegen
        </button>
      </div>
    </div>

    <div v-else class="bg-base-100 rounded-box shadow-sm">
      <div class="flex gap-2 p-3">
        <label class="input w-full">
          <Search class="size-4 opacity-50" />
          <input v-model="search" type="search" placeholder="Zoek leverancier" />
        </label>
        <button type="button" class="btn btn-soft btn-primary" @click="adding = true; draft.name = search">
          <Truck class="size-4" /> Nieuw
        </button>
      </div>
      <ul class="menu max-h-72 w-full flex-nowrap overflow-y-auto p-2 pt-0">
        <li v-for="s in filtered" :key="s.id">
          <button type="button" class="py-3" @click="model = s">
            <span class="min-w-0 flex-1 truncate text-left">{{ s.name }}</span>
            <span class="text-base-content/50 truncate text-xs">{{ s.address?.city }}</span>
          </button>
        </li>
        <li v-if="!filtered.length" class="p-1">
          <button v-if="search.trim()" type="button" class="btn btn-soft btn-primary h-auto w-full justify-start py-3 text-left" @click="adding = true; draft.name = search.trim()">
            <Truck class="size-4 shrink-0" /> <span class="min-w-0 truncate">“{{ search.trim() }}” toevoegen als nieuwe leverancier</span>
          </button>
          <span v-else class="text-base-content/60 block p-2 text-sm">Geen leveranciers gevonden.</span>
        </li>
      </ul>
    </div>
    <p v-if="error" class="text-error mt-2 text-sm">{{ error }}</p>
  </div>
</template>
