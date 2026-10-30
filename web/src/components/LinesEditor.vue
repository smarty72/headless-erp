<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { Check, MessageSquareText, PackagePlus, Plus, Search, Trash2, X } from 'lucide-vue-next';
import type { Item, ItemKind, Line } from '../lib/api';
import { tapi } from '../lib/tenant';
import { euro, lineTotals } from '../lib/format';
import TotalsBlock from './TotalsBlock.vue';

// Regels van een offerte, factuur of (met `purchase`) inkooporder. Op mobiel als kaartjes, op pc als tabelrij.
// Regels voeg je toe met één zoekveld; met `notes` (offerte) kan de tekst ook als opmerking zonder aantal en prijs.
const props = defineProps<{ purchase?: boolean; notes?: boolean }>();
const lines = defineModel<Line[]>({ required: true });

const items = ref<Item[]>([]);
const loadError = ref('');
const query = ref('');
const creating = ref(false);
const busy = ref(false);
const createError = ref('');

onMounted(async () => {
  try {
    items.value = await tapi<Item[]>('/items');
  } catch (e) {
    loadError.value = (e as Error).message;
  }
});

const kindLabel: Record<ItemKind, string> = { arbeid: 'Arbeid', materiaal: 'Materiaal', overig: 'Overig' };
const results = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return [];
  return items.value.filter((i) => [i.name, i.brand, i.sku].some((v) => v?.toLowerCase().includes(q))).slice(0, 8);
});

function fromItem(item: Item) {
  lines.value.push({
    item_id: item.id,
    description: [item.brand, item.name].filter(Boolean).join(' '),
    quantity: 1,
    unit: item.unit,
    unit_price: (props.purchase ? item.purchase_price : item.sale_price) ?? 0,
    vat_rate: item.vat_rate as Line['vat_rate'],
  });
  query.value = '';
}
function addText() {
  const text = query.value.trim();
  if (!text) return;
  lines.value.push(
    props.notes
      ? { is_note: true, description: text, quantity: 0, unit: '', unit_price: 0, vat_rate: 21 }
      : { description: text, quantity: 1, unit: 'stuk', unit_price: 0, vat_rate: 21 },
  );
  query.value = '';
}

// Nieuw product aanmaken zonder de offerte te verlaten.
const draft = reactive({ kind: 'materiaal' as ItemKind, name: '', unit: 'stuk', price: null as number | null, vat_rate: 21 as 0 | 9 | 21 });
const units = computed(() => (draft.kind === 'arbeid' ? ['uur', 'dag', 'm2'] : draft.kind === 'materiaal' ? ['stuk', 'liter', 'm2', 'm1', 'kg', 'zak'] : ['keer', 'stuk', 'post']));
function setKind(k: ItemKind) {
  draft.kind = k;
  if (!units.value.includes(draft.unit)) draft.unit = units.value[0] ?? 'stuk';
}
function startCreate() {
  draft.name = query.value.trim();
  draft.price = null;
  createError.value = '';
  creating.value = true;
}
async function create() {
  busy.value = true;
  createError.value = '';
  try {
    const price = draft.price ?? 0;
    const item = await tapi<Item>('/items', {
      method: 'POST',
      json: {
        kind: draft.kind, name: draft.name.trim(), unit: draft.unit.trim(), vat_rate: draft.vat_rate, track_stock: false,
        sale_price: props.purchase ? 0 : price,
        purchase_price: props.purchase ? price : undefined,
      },
    });
    items.value.push(item);
    fromItem(item);
    creating.value = false;
  } catch (e) {
    createError.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

const totals = computed(() => lineTotals(lines.value));
</script>

<template>
  <div class="flex flex-col gap-3">
    <template v-for="(l, i) in lines" :key="l.id ?? i">
      <div v-if="l.is_note" class="bg-base-100 rounded-box flex items-start gap-2 p-3 shadow-sm">
        <MessageSquareText class="text-base-content/50 mt-3 size-4 shrink-0" />
        <textarea v-model="l.description" class="textarea w-full" rows="2" placeholder="Opmerking" aria-label="Opmerking" />
        <button type="button" class="btn btn-ghost btn-sm btn-square mt-1" aria-label="Opmerking verwijderen" @click="lines.splice(i, 1)">
          <Trash2 class="size-4" />
        </button>
      </div>
      <div v-else class="bg-base-100 rounded-box grid grid-cols-6 gap-2 p-3 shadow-sm sm:grid-cols-[1fr_5rem_5rem_7rem_5.5rem_auto] sm:items-center">
        <input v-model="l.description" class="input col-span-6 w-full sm:col-span-1" placeholder="Omschrijving" aria-label="Omschrijving" />
        <input v-model.number="l.quantity" type="number" inputmode="decimal" step="any" min="0" class="input col-span-2 w-full sm:col-span-1" aria-label="Aantal" />
        <input v-model="l.unit" class="input col-span-2 w-full sm:col-span-1" aria-label="Eenheid" />
        <label class="input col-span-2 w-full sm:col-span-1">
          <span class="opacity-50">€</span>
          <input v-model.number="l.unit_price" type="number" inputmode="decimal" step="0.01" aria-label="Prijs per eenheid" />
        </label>
        <select v-model.number="l.vat_rate" class="select col-span-3 w-full sm:col-span-1" aria-label="Btw">
          <option :value="21">21%</option>
          <option :value="9">9%</option>
          <option :value="0">0%</option>
        </select>
        <div class="col-span-3 flex items-center justify-end gap-1 sm:col-span-1">
          <span class="text-sm tabular-nums">{{ euro((Number(l.quantity) || 0) * (Number(l.unit_price) || 0)) }}</span>
          <button type="button" class="btn btn-ghost btn-sm btn-square" aria-label="Regel verwijderen" @click="lines.splice(i, 1)">
            <Trash2 class="size-4" />
          </button>
        </div>
      </div>
    </template>

    <div v-if="creating" class="bg-base-100 rounded-box flex flex-col gap-3 p-4 shadow-sm">
      <h3 class="font-semibold">Nieuw product</h3>
      <div class="join w-full">
        <button v-for="k in (['arbeid', 'materiaal', 'overig'] as ItemKind[])" :key="k" type="button" class="join-item btn flex-1" :class="{ 'btn-primary': draft.kind === k }" @click="setKind(k)">{{ kindLabel[k] }}</button>
      </div>
      <label class="floating-label">
        <span>Naam *</span>
        <input v-model="draft.name" class="input w-full" placeholder="Naam *" />
      </label>
      <div class="grid grid-cols-2 gap-3">
        <label class="floating-label">
          <span>{{ purchase ? 'Inkoopprijs excl. btw' : 'Prijs excl. btw' }} *</span>
          <label class="input w-full">
            <span class="opacity-50">€</span>
            <input v-model.number="draft.price" type="number" inputmode="decimal" step="0.01" min="0" placeholder="0,00" />
          </label>
        </label>
        <label class="floating-label">
          <span>Per</span>
          <input v-model="draft.unit" list="lines-units" class="input w-full" placeholder="Eenheid" />
          <datalist id="lines-units"><option v-for="u in units" :key="u" :value="u" /></datalist>
        </label>
      </div>
      <div class="join w-full">
        <input v-for="r in [21, 9, 0]" :key="r" v-model.number="draft.vat_rate" :value="r" type="radio" name="lines-vat" class="join-item btn flex-1" :aria-label="`${r}% btw`" />
      </div>
      <p v-if="createError" class="text-error text-sm">{{ createError }}</p>
      <div class="flex gap-2">
        <button type="button" class="btn btn-ghost" @click="creating = false"><X class="size-4" /> Annuleer</button>
        <button type="button" class="btn btn-primary flex-1" :disabled="busy || !draft.name.trim() || !draft.unit.trim() || draft.price === null" @click="create">
          <span v-if="busy" class="loading loading-spinner" /><Check v-else class="size-4" /> Aanmaken en toevoegen
        </button>
      </div>
    </div>

    <div v-else class="relative">
      <label class="input w-full">
        <Search class="size-5 opacity-50" />
        <input
          v-model="query"
          type="search"
          autocomplete="off"
          placeholder="Regel toevoegen"
          aria-label="Regel toevoegen"
          @keydown.enter.prevent="results[0] ? fromItem(results[0]) : undefined"
        />
      </label>
      <ul v-if="query.trim()" class="menu bg-base-100 rounded-box absolute z-20 mt-1 max-h-80 w-full flex-nowrap overflow-y-auto p-2 shadow-lg">
        <li v-for="i in results" :key="i.id">
          <button type="button" class="py-3" @click="fromItem(i)">
            <span class="min-w-0 flex-1 text-left">
              <span class="block truncate font-medium">{{ [i.brand, i.name].filter(Boolean).join(' ') }}</span>
              <span class="text-base-content/50 text-xs">{{ kindLabel[i.kind] }}<template v-if="i.track_stock"> · voorraad {{ i.stock_quantity }}</template></span>
            </span>
            <span class="text-sm whitespace-nowrap">{{ euro(purchase ? i.purchase_price : i.sale_price) }} / {{ i.unit }}</span>
          </button>
        </li>
        <template v-if="!results.length">
          <li class="text-base-content/60 px-3 py-2 text-sm">Geen product gevonden voor “{{ query.trim() }}”.</li>
          <li>
            <button type="button" class="py-3" @click="startCreate"><PackagePlus class="size-4" /> Nieuw product aanmaken</button>
          </li>
          <li>
            <button type="button" class="py-3" @click="addText">
              <MessageSquareText v-if="notes" class="size-4" /><Plus v-else class="size-4" />
              {{ notes ? 'Als opmerking toevoegen' : 'Als vrije regel toevoegen' }}
            </button>
          </li>
        </template>
      </ul>
      <p v-if="loadError" class="text-error mt-2 text-sm">{{ loadError }}</p>
    </div>

    <TotalsBlock v-if="lines.length" :totals="totals" class="mt-2" />
  </div>
</template>
