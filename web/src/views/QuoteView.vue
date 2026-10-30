<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Check, ClipboardList, Eye, Mail, PenLine, Printer, Receipt, Send, ThumbsDown, ThumbsUp, Trash2 } from 'lucide-vue-next';
import type { Customer, Line, Quote } from '../lib/api';
import { tapi } from '../lib/tenant';
import { date, inDays, lineTotals } from '../lib/format';
import { loadCurrentTenant, state } from '../lib/session';
import PageHeader from '../components/PageHeader.vue';
import StatusBadge from '../components/StatusBadge.vue';
import ErrorAlert from '../components/ErrorAlert.vue';
import CustomerPicker from '../components/CustomerPicker.vue';
import LinesEditor from '../components/LinesEditor.vue';
import PrintDocument from '../components/PrintDocument.vue';
import EmailDialog from '../components/EmailDialog.vue';

// Eén scherm voor nieuw, bewerken (concept) en bekijken (verstuurd en verder).
const props = defineProps<{ id?: string }>();
const route = useRoute();
const router = useRouter();
const quote = ref<Quote | null>(null);
const customer = ref<Customer | null>(null);
const form = reactive({ title: '', notes: '', valid_until: '', lines: [] as Line[] });
const preview = ref(false);
const busy = ref('');
const error = ref('');

const editable = computed(() => !props.id || quote.value?.status === 'concept');

function fill(q: Quote) {
  quote.value = q;
  Object.assign(form, { title: q.title ?? '', notes: q.notes ?? '', valid_until: q.valid_until ?? '', lines: q.lines.map((l) => ({ ...l })) });
}

async function load() {
  try {
    await loadCurrentTenant();
    if (props.id) {
      const q = await tapi<Quote>(`/quotes/${props.id}`);
      fill(q);
      customer.value = await tapi<Customer>(`/customers/${q.customer.id}`);
    } else {
      // Nieuwe offerte: geldig tot volgens de instelling (Verkoop).
      if (!form.valid_until) form.valid_until = inDays(state.settings.verkoop.quote_valid_days);
      if (typeof route.query.titel === 'string') form.title = route.query.titel;
      if (typeof route.query.kopieer === 'string') {
        const source = await tapi<Quote>(`/quotes/${route.query.kopieer}`);
        customer.value = await tapi<Customer>(`/customers/${source.customer.id}`);
        form.title = source.title ?? '';
        form.notes = source.notes ?? '';
        form.lines = source.lines.map(({ id: _id, ...line }) => ({ ...line }));
      } else if (route.query.klant) {
        customer.value = await tapi<Customer>(`/customers/${route.query.klant}`);
      }
    }
  } catch (e) {
    error.value = (e as Error).message;
  }
}
onMounted(load);
// Na opslaan van een nieuwe offerte blijft dit scherm staan (nieuw -> /offertes/:id).
watch(() => props.id, load);

const body = () => ({
  customer_id: customer.value?.id,
  title: form.title.trim() || null,
  notes: form.notes.trim() || null,
  valid_until: form.valid_until || null,
  lines: form.lines.map(({ id: _id, ...l }) => ({ ...l, quantity: Number(l.quantity), unit_price: Number(l.unit_price) })),
});

async function run(name: string, fn: () => Promise<void>) {
  busy.value = name;
  error.value = '';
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
    if (props.id) fill(await tapi<Quote>(`/quotes/${props.id}`, { method: 'PATCH', json: body() }));
    else {
      const { title, notes, valid_until, ...rest } = body();
      const q = await tapi<Quote>('/quotes', {
        method: 'POST',
        json: { ...rest, title: title ?? undefined, notes: notes ?? undefined, valid_until: valid_until ?? undefined },
      });
      await router.replace(`/offertes/${q.id}`);
    }
  });

const send = () =>
  run('send', async () => {
    await tapi(`/quotes/${props.id}`, { method: 'PATCH', json: body() });
    fill(await tapi<Quote>(`/quotes/${props.id}/send`, { method: 'POST', json: {} }));
    preview.value = false;
  });

const accept = () =>
  run('accept', async () => {
    if (quote.value?.status === 'concept') await tapi(`/quotes/${props.id}`, { method: 'PATCH', json: body() });
    const { project_id } = await tapi<{ project_id: string | null }>(`/quotes/${props.id}/accept`, { method: 'POST', json: {} });
    await router.push(project_id ? `/projecten/${project_id}` : `/offertes/${props.id}`);
  });

const makeInvoice = () =>
  run('invoice', async () => {
    const { invoice_id } = await tapi<{ invoice_id: string }>(`/quotes/${props.id}/invoice`, { method: 'POST' });
    await router.push(`/facturen/${invoice_id}`);
  });

const reopen = () =>
  run('reopen', async () => {
    fill(await tapi<Quote>(`/quotes/${props.id}/reopen`, { method: 'POST' }));
    preview.value = false;
  });

const decline = () =>
  run('decline', async () => {
    fill(await tapi<Quote>(`/quotes/${props.id}/decline`, { method: 'POST' }));
  });

const remove = () =>
  run('remove', async () => {
    if (!confirm('Conceptofferte verwijderen?')) return;
    await tapi(`/quotes/${props.id}`, { method: 'DELETE' });
    await router.replace('/offertes');
  });

const shownTotals = computed(() => (editable.value || !quote.value ? lineTotals(form.lines) : quote.value));
const canSave = computed(() => !!customer.value && form.lines.every((l) => l.description.trim() && (l.is_note || Number(l.quantity) > 0)));
const print = () => window.print();
const mail = ref<InstanceType<typeof EmailDialog> | null>(null);
</script>

<template>
  <main class="mx-auto flex min-h-dvh max-w-3xl flex-col px-4 pt-4 pb-32 sm:px-6 sm:pt-8">
    <PageHeader :title="quote?.number ?? (id ? 'Conceptofferte' : 'Nieuwe offerte')" :subtitle="quote ? `${quote.status === 'geaccepteerd' ? 'Order' : 'Offerte'} voor ${quote.customer.name}` : undefined" back="/offertes">
      <StatusBadge v-if="quote" type="quote" :status="quote.status" />
    </PageHeader>
    <ErrorAlert :message="error" />

    <!-- Bewerken -->
    <div v-if="editable && !preview" class="flex flex-col gap-5">
      <section>
        <h2 class="text-base-content/70 mb-2 text-sm font-semibold">Klant</h2>
        <CustomerPicker v-model="customer" />
      </section>
      <label class="floating-label">
        <span>Omschrijving van het werk</span>
        <input v-model="form.title" class="input w-full" placeholder="Bijv. Buitenschilderwerk kozijnen" />
      </label>
      <section>
        <h2 class="text-base-content/70 mb-2 text-sm font-semibold">Regels</h2>
        <LinesEditor v-model="form.lines" notes />
      </section>
      <label class="floating-label">
        <span>Toelichting voor de klant</span>
        <textarea v-model="form.notes" class="textarea w-full" rows="3" placeholder="Toelichting, bijv. planning of voorwaarden" />
      </label>
      <label class="floating-label">
        <span>Geldig tot</span>
        <input v-model="form.valid_until" type="date" class="input w-full" />
      </label>
    </div>

    <!-- Bekijken / afdrukken -->
    <PrintDocument
      v-else
      kind="Offerte"
      :number="quote?.number ?? null"
      :tenant="state.tenant"
      :customer="customer"
      :lines="editable ? form.lines : quote?.lines ?? []"
      :totals="shownTotals"
      :title="editable ? form.title : quote?.title"
      :notes="editable ? form.notes : quote?.notes"
      :meta="[
        { label: 'Datum', value: date(quote?.created_at) || date(new Date().toISOString()) },
        { label: 'Geldig tot', value: date(editable ? form.valid_until : quote?.valid_until) },
      ]"
    />

    <RouterLink v-if="quote?.project_id" :to="`/projecten/${quote.project_id}`" class="btn btn-soft btn-primary no-print mt-4">
      <ClipboardList class="size-4" /> Naar het project
    </RouterLink>

    <!-- Acties onderin -->
    <div class="no-print action-bar">
      <div class="mx-auto flex max-w-3xl flex-wrap gap-2">
        <template v-if="!id">
          <button class="btn btn-primary flex-1" :disabled="!canSave || !!busy" @click="save">
            <span v-if="busy === 'save'" class="loading loading-spinner" /><Check v-else class="size-5" /> Opslaan
          </button>
        </template>
        <template v-else-if="quote?.status === 'concept'">
          <button class="btn btn-ghost btn-square" :aria-label="preview ? 'Bewerken' : 'Voorbeeld'" @click="preview = !preview">
            <PenLine v-if="preview" class="size-5" /><Eye v-else class="size-5" />
          </button>
          <button class="btn" :disabled="!canSave || !!busy" @click="save">
            <span v-if="busy === 'save'" class="loading loading-spinner" /> Opslaan
          </button>
          <button class="btn btn-primary flex-1" :disabled="!canSave || !form.lines.length || !!busy" @click="send">
            <span v-if="busy === 'send'" class="loading loading-spinner" /><Send v-else class="size-5" /> {{ quote?.number ? 'Opnieuw versturen' : 'Versturen' }}
          </button>
        </template>
        <template v-else-if="quote?.status === 'verzonden'">
          <button class="btn btn-ghost btn-square" aria-label="Afdrukken" @click="print"><Printer class="size-5" /></button>
          <button class="btn btn-ghost btn-square" aria-label="Offerte mailen" title="Mailen" @click="mail?.open()"><Mail class="size-5" /></button>
          <button class="btn btn-ghost btn-square" aria-label="Offerte aanpassen" title="Aanpassen" :disabled="!!busy" @click="reopen">
            <span v-if="busy === 'reopen'" class="loading loading-spinner" /><PenLine v-else class="size-5" />
          </button>
          <button class="btn" :disabled="!!busy" @click="decline"><ThumbsDown class="size-5" /> Afgewezen</button>
          <button class="btn btn-primary flex-1" :disabled="!!busy" @click="accept">
            <span v-if="busy === 'accept'" class="loading loading-spinner" /><ThumbsUp v-else class="size-5" /> Akkoord
          </button>
        </template>
        <template v-else-if="quote?.status === 'geaccepteerd'">
          <button class="btn btn-primary flex-1" :disabled="!!busy" @click="makeInvoice">
            <span v-if="busy === 'invoice'" class="loading loading-spinner" /><Receipt v-else class="size-5" /> Factuur maken
          </button>
          <button class="btn" @click="print"><Printer class="size-5" /> Afdrukken of PDF</button>
        </template>
        <template v-else-if="quote">
          <button class="btn flex-1" @click="print"><Printer class="size-5" /> Afdrukken of PDF</button>
          <button class="btn" aria-label="Offerte mailen" @click="mail?.open()"><Mail class="size-5" /> Mailen</button>
        </template>
      </div>
      <div v-if="quote?.status === 'concept'" class="mx-auto mt-1 flex max-w-3xl justify-between">
        <button v-if="!quote.number" class="btn btn-ghost btn-xs text-error" @click="remove"><Trash2 class="size-3" /> Verwijderen</button>
        <button class="btn btn-ghost btn-xs ml-auto" :disabled="!canSave || !form.lines.length || !!busy" @click="accept">Klant is al akkoord</button>
      </div>
    </div>
    <EmailDialog v-if="id" ref="mail" kind="offerte" :doc-id="id" />
  </main>
</template>
