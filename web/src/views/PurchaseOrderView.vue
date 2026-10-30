<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Check, PackageCheck, PackagePlus, Printer, Send, Trash2, XCircle } from 'lucide-vue-next';
import type { Item, Line, PurchaseLine, PurchaseOrder, Supplier } from '../lib/api';
import { tapi } from '../lib/tenant';
import { amount, date, euro, lineTotals, today } from '../lib/format';
import PageHeader from '../components/PageHeader.vue';
import StatusBadge from '../components/StatusBadge.vue';
import ErrorAlert from '../components/ErrorAlert.vue';
import SupplierPicker from '../components/SupplierPicker.vue';
import LinesEditor from '../components/LinesEditor.vue';
import TotalsBlock from '../components/TotalsBlock.vue';

// Eén scherm voor nieuw, bewerken (concept) en bekijken/ontvangen (besteld en verder).
const props = defineProps<{ id?: string }>();
const route = useRoute();
const router = useRouter();
const order = ref<PurchaseOrder | null>(null);
const supplier = ref<Supplier | null>(null);
const form = reactive({ reference: '', notes: '', expected_on: '', lines: [] as Line[] });
const busy = ref('');
const error = ref('');
const notice = ref('');

// Hoeveel je nu ontvangt, per regel (id -> aantal).
const receiving = reactive<Record<string, number | null>>({});
const receivedOn = ref(today());
const receiptNote = ref('');

const editable = computed(() => !props.id || order.value?.status === 'concept');
const canReceive = computed(() => order.value?.status === 'besteld' || order.value?.status === 'deels_ontvangen');

function fill(o: PurchaseOrder) {
  order.value = o;
  Object.assign(form, {
    reference: o.reference ?? '',
    notes: o.notes ?? '',
    expected_on: o.expected_on ?? '',
    lines: o.lines.map((l) => ({ ...l })),
  });
  for (const l of o.lines) receiving[l.id] = Math.max(0, l.quantity - l.received_quantity) || null;
}

async function load() {
  try {
    if (props.id) {
      const o = await tapi<PurchaseOrder>(`/purchase-orders/${props.id}`);
      fill(o);
      supplier.value = await tapi<Supplier>(`/suppliers/${o.supplier.id}`);
    } else if (route.query.leverancier) {
      supplier.value = await tapi<Supplier>(`/suppliers/${route.query.leverancier}`);
    }
  } catch (e) {
    error.value = (e as Error).message;
  }
}
onMounted(load);
// Na opslaan van een nieuwe order blijft dit scherm staan (nieuw -> /inkoop/:id).
watch(() => props.id, load);

const body = () => ({
  supplier_id: supplier.value?.id,
  reference: form.reference.trim() || null,
  notes: form.notes.trim() || null,
  expected_on: form.expected_on || null,
  lines: (form.lines as PurchaseLine[]).map(({ id: _id, received_quantity: _r, ...l }) => ({ ...l, quantity: Number(l.quantity), unit_price: Number(l.unit_price) })),
});

async function run(name: string, fn: () => Promise<void>) {
  busy.value = name;
  error.value = '';
  notice.value = '';
  try {
    await fn();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = '';
  }
}

const save = () =>
  run('save', async () => {
    if (props.id) fill(await tapi<PurchaseOrder>(`/purchase-orders/${props.id}`, { method: 'PATCH', json: body() }));
    else {
      const { reference, notes, expected_on, ...rest } = body();
      const o = await tapi<PurchaseOrder>('/purchase-orders', {
        method: 'POST',
        json: { ...rest, reference: reference ?? undefined, notes: notes ?? undefined, expected_on: expected_on ?? undefined },
      });
      await router.replace(`/inkoop/${o.id}`);
    }
  });

const place = () =>
  run('place', async () => {
    let id = props.id;
    if (id) await tapi(`/purchase-orders/${id}`, { method: 'PATCH', json: body() });
    else {
      const { reference, notes, expected_on, ...rest } = body();
      id = (await tapi<PurchaseOrder>('/purchase-orders', {
        method: 'POST',
        json: { ...rest, reference: reference ?? undefined, notes: notes ?? undefined, expected_on: expected_on ?? undefined },
      })).id;
    }
    const placed = await tapi<PurchaseOrder>(`/purchase-orders/${id}/place`, { method: 'POST' });
    if (props.id) fill(placed);
    else await router.replace(`/inkoop/${placed.id}`);
  });

const receive = () =>
  run('receive', async () => {
    const lines = Object.entries(receiving)
      .filter(([, q]) => Number(q) > 0)
      .map(([line_id, quantity]) => ({ line_id, quantity: Number(quantity) }));
    const updated = await tapi<PurchaseOrder>(`/purchase-orders/${props.id}/receive`, {
      method: 'POST',
      json: { lines, received_on: receivedOn.value || undefined, note: receiptNote.value.trim() || undefined },
    });
    receiptNote.value = '';
    fill(updated);
    notice.value = updated.status === 'ontvangen' ? 'Alles is ontvangen.' : 'Ontvangst geboekt.';
  });

const close = () =>
  run('close', async () => {
    if (!confirm('Afsluiten? Wat nog niet is geleverd, komt niet meer.')) return;
    fill(await tapi<PurchaseOrder>(`/purchase-orders/${props.id}/close`, { method: 'POST' }));
  });

const cancel = () =>
  run('cancel', async () => {
    if (!confirm('Inkooporder annuleren?')) return;
    fill(await tapi<PurchaseOrder>(`/purchase-orders/${props.id}/cancel`, { method: 'POST' }));
  });

const remove = () =>
  run('remove', async () => {
    if (!confirm('Concept-inkooporder verwijderen?')) return;
    await tapi(`/purchase-orders/${props.id}`, { method: 'DELETE' });
    await router.replace('/inkoop');
  });

// Artikelen van deze leverancier die onder de minimumvoorraad zitten als regels toevoegen.
async function addLowStock() {
  await run('low', async () => {
    const low = (await tapi<Item[]>('/items?low_stock=true')).filter((i) => i.supplier_id === supplier.value?.id);
    const fresh = low.filter((i) => !form.lines.some((l) => l.item_id === i.id));
    for (const i of fresh) {
      form.lines.push({
        item_id: i.id,
        description: [i.brand, i.name].filter(Boolean).join(' '),
        quantity: Math.max(1, Math.ceil((i.min_stock ?? 0) - i.stock_quantity)),
        unit: i.unit,
        unit_price: i.purchase_price ?? 0,
        vat_rate: i.vat_rate as Line['vat_rate'],
      });
    }
    notice.value = fresh.length
      ? `${fresh.length} artikel${fresh.length === 1 ? '' : 'en'} onder de minimumvoorraad toegevoegd.`
      : 'Geen artikelen van deze leverancier onder de minimumvoorraad.';
  });
}

function fillAll() {
  for (const l of order.value?.lines ?? []) receiving[l.id] = Math.max(0, l.quantity - l.received_quantity) || null;
}

const lineName = (lineId: string) => order.value?.lines.find((l) => l.id === lineId)?.description ?? '';
const shownTotals = computed(() => (editable.value || !order.value ? lineTotals(form.lines) : order.value));
const canSave = computed(() => !!supplier.value && form.lines.every((l) => l.description.trim() && Number(l.quantity) > 0 && Number(l.unit_price) >= 0));
const print = () => window.print();
const toReceive = computed(() => Object.values(receiving).some((q) => Number(q) > 0));
</script>

<template>
  <main class="mx-auto flex min-h-dvh max-w-3xl flex-col px-4 pt-4 pb-32 sm:px-6 sm:pt-8">
    <PageHeader :title="order?.number ?? (id ? 'Concept-inkooporder' : 'Nieuwe inkooporder')" :subtitle="order ? `Inkoop bij ${order.supplier.name}` : undefined" back="/inkoop">
      <StatusBadge v-if="order" type="purchase" :status="order.status" />
    </PageHeader>
    <ErrorAlert :message="error" />
    <p v-if="notice" class="alert alert-success alert-soft mb-4" role="status">{{ notice }}</p>

    <!-- Bewerken -->
    <div v-if="editable" class="flex flex-col gap-5">
      <section>
        <h2 class="text-base-content/70 mb-2 text-sm font-semibold">Leverancier</h2>
        <SupplierPicker v-model="supplier" />
      </section>
      <section>
        <div class="mb-2 flex items-center justify-between">
          <h2 class="text-base-content/70 text-sm font-semibold">Regels (inkoopprijs excl. btw)</h2>
          <button v-if="supplier" type="button" class="btn btn-ghost btn-xs" :disabled="!!busy" @click="addLowStock">
            <PackagePlus class="size-3" /> Onder minimum bijvullen
          </button>
        </div>
        <LinesEditor v-model="form.lines" purchase />
      </section>
      <div class="grid gap-4 sm:grid-cols-2">
        <label class="floating-label">
          <span>Referentie</span>
          <input v-model="form.reference" class="input w-full" placeholder="Referentie, bijv. opdracht of bonnummer" />
        </label>
        <label class="floating-label">
          <span>Verwachte levering</span>
          <input v-model="form.expected_on" type="date" class="input w-full" />
        </label>
      </div>
      <label class="floating-label">
        <span>Opmerking voor de leverancier</span>
        <textarea v-model="form.notes" class="textarea w-full" rows="3" placeholder="Opmerking, bijv. leveradres of tijdstip" />
      </label>
    </div>

    <!-- Bekijken en ontvangen -->
    <template v-else-if="order">
      <dl class="bg-base-100 rounded-box mb-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 p-4 text-sm shadow-sm">
        <dt class="text-base-content/60">Leverancier</dt>
        <dd><RouterLink :to="`/leveranciers/${order.supplier.id}`" class="link">{{ order.supplier.name }}</RouterLink></dd>
        <dt class="text-base-content/60">Besteld op</dt><dd>{{ date(order.ordered_at) || '—' }}</dd>
        <template v-if="order.expected_on"><dt class="text-base-content/60">Verwacht</dt><dd>{{ date(order.expected_on) }}</dd></template>
        <template v-if="order.reference"><dt class="text-base-content/60">Referentie</dt><dd>{{ order.reference }}</dd></template>
        <template v-if="order.notes"><dt class="text-base-content/60">Opmerking</dt><dd class="whitespace-pre-line">{{ order.notes }}</dd></template>
        <template v-if="supplier?.email"><dt class="text-base-content/60">E-mail</dt><dd class="break-all">{{ supplier.email }}</dd></template>
      </dl>

      <section class="mb-4">
        <div class="mb-2 flex items-center justify-between">
          <h2 class="text-base-content/70 text-sm font-semibold">{{ canReceive ? 'Wat heb je ontvangen?' : 'Regels' }}</h2>
          <button v-if="canReceive" type="button" class="btn btn-ghost btn-xs" @click="fillAll">Alles wat nog komt</button>
        </div>
        <ul class="bg-base-100 rounded-box divide-base-200 divide-y shadow-sm">
          <li v-for="l in order.lines" :key="l.id" class="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
            <span class="min-w-0 flex-1">
              <span class="block truncate font-medium">{{ l.description }}</span>
              <span class="text-base-content/60 text-sm">
                {{ amount(l.quantity) }} {{ l.unit }} · {{ euro(l.unit_price) }} · ontvangen {{ amount(l.received_quantity) }} van {{ amount(l.quantity) }}
              </span>
            </span>
            <label v-if="canReceive && l.received_quantity < l.quantity" class="input w-28">
              <input v-model.number="receiving[l.id]" type="number" inputmode="decimal" step="any" min="0" :max="l.quantity - l.received_quantity" aria-label="Nu ontvangen" placeholder="0" />
              <span class="opacity-50">{{ l.unit }}</span>
            </label>
            <span v-else-if="l.received_quantity >= l.quantity" class="badge badge-success badge-soft badge-sm">Compleet</span>
          </li>
        </ul>
      </section>

      <div v-if="canReceive" class="bg-base-100 rounded-box mb-4 grid gap-3 p-4 shadow-sm sm:grid-cols-2">
        <label class="floating-label">
          <span>Ontvangen op</span>
          <input v-model="receivedOn" type="date" class="input w-full" />
        </label>
        <label class="floating-label">
          <span>Opmerking (bijv. pakbon)</span>
          <input v-model="receiptNote" class="input w-full" placeholder="Opmerking (bijv. pakbon)" />
        </label>
        <p class="text-base-content/60 text-sm sm:col-span-2">Artikelen met voorraadbeheer worden automatisch op voorraad bijgeboekt, met deze inkoopprijs.</p>
      </div>

      <TotalsBlock :totals="shownTotals" class="mb-4" />

      <section v-if="order.receipts.length" class="mb-4">
        <h2 class="text-base-content/70 mb-2 text-sm font-semibold">Ontvangsten</h2>
        <ul class="bg-base-100 rounded-box divide-base-200 divide-y shadow-sm">
          <li v-for="r in [...order.receipts].reverse()" :key="r.id" class="flex items-center justify-between gap-3 p-3 text-sm">
            <span class="min-w-0">
              <span class="block truncate">{{ lineName(r.order_line_id) }}</span>
              <span class="text-base-content/60">{{ date(r.received_on) }}<template v-if="r.note"> · {{ r.note }}</template></span>
            </span>
            <span class="text-success font-semibold tabular-nums">+{{ amount(r.quantity) }}</span>
          </li>
        </ul>
      </section>
    </template>

    <!-- Acties onderin -->
    <div class="no-print action-bar">
      <div class="mx-auto flex max-w-3xl flex-wrap gap-2">
        <template v-if="!id">
          <button class="btn" :disabled="!canSave || !!busy" @click="save">
            <span v-if="busy === 'save'" class="loading loading-spinner" /> Opslaan als concept
          </button>
          <button class="btn btn-primary flex-1" :disabled="!canSave || !form.lines.length || !!busy" @click="place">
            <span v-if="busy === 'place'" class="loading loading-spinner" /><Send v-else class="size-5" /> Bestellen
          </button>
        </template>
        <template v-else-if="order?.status === 'concept'">
          <button class="btn" :disabled="!canSave || !!busy" @click="save">
            <span v-if="busy === 'save'" class="loading loading-spinner" /><Check v-else class="size-5" /> Opslaan
          </button>
          <button class="btn btn-primary flex-1" :disabled="!canSave || !form.lines.length || !!busy" @click="place">
            <span v-if="busy === 'place'" class="loading loading-spinner" /><Send v-else class="size-5" /> Bestellen
          </button>
        </template>
        <template v-else-if="canReceive">
          <button class="btn btn-ghost btn-square" aria-label="Afdrukken" @click="print"><Printer class="size-5" /></button>
          <button class="btn btn-primary flex-1" :disabled="!toReceive || !!busy" @click="receive">
            <span v-if="busy === 'receive'" class="loading loading-spinner" /><PackageCheck v-else class="size-5" /> Ontvangst boeken
          </button>
        </template>
        <template v-else-if="order">
          <button class="btn flex-1" @click="print"><Printer class="size-5" /> Afdrukken of PDF</button>
        </template>
      </div>
      <div v-if="order?.status === 'concept'" class="mx-auto mt-1 flex max-w-3xl justify-between">
        <button class="btn btn-ghost btn-xs text-error" @click="remove"><Trash2 class="size-3" /> Verwijderen</button>
      </div>
      <div v-else-if="order?.status === 'besteld'" class="mx-auto mt-1 flex max-w-3xl justify-between">
        <button class="btn btn-ghost btn-xs text-error" :disabled="!!busy" @click="cancel"><XCircle class="size-3" /> Inkooporder annuleren</button>
      </div>
      <div v-else-if="order?.status === 'deels_ontvangen'" class="mx-auto mt-1 flex max-w-3xl justify-between">
        <button class="btn btn-ghost btn-xs" :disabled="!!busy" @click="close">De rest komt niet meer: afsluiten</button>
      </div>
    </div>
  </main>
</template>
