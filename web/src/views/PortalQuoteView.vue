<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Check, CircleAlert, Printer, ThumbsUp } from 'lucide-vue-next';
import { api, type Address, type Line, type TenantFull, type Totals } from '../lib/api';
import { date, euro } from '../lib/format';
import PrintDocument from '../components/PrintDocument.vue';
import AppLogo from '../components/AppLogo.vue';

// Openbare pagina voor de ontvanger van een offerte (/o/<token>): bekijken en akkoord geven, zonder account.
const props = defineProps<{ token: string }>();

type Portal = Totals & {
  status: string;
  can_accept: boolean;
  expired: boolean;
  quote: { number: string | null; title: string | null; notes: string | null; valid_until: string | null } | null;
  lines: (Line & { is_note?: boolean })[];
  tenant: Record<string, unknown> | null;
  customer: { name?: string; address?: Address | null; vat_number?: string | null } | null;
};

const data = ref<Portal | null>(null);
const loading = ref(true);
const error = ref('');
const dialog = ref<HTMLDialogElement | null>(null);
const name = ref('');
const accepting = ref(false);
const acceptError = ref('');

async function load() {
  try {
    data.value = await api<Portal>(`/public/quotes/${props.token}`);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}
onMounted(load);

const tenant = computed(() => data.value?.tenant as unknown as TenantFull | null);
const shown = computed(() => data.value && data.value.status !== 'concept');

async function accept() {
  accepting.value = true;
  acceptError.value = '';
  try {
    await api(`/public/quotes/${props.token}/accept`, { method: 'POST', json: { name: name.value.trim() } });
    dialog.value?.close();
    await load();
  } catch (e) {
    acceptError.value = (e as Error).message;
  } finally {
    accepting.value = false;
  }
}
const print = () => window.print();
</script>

<template>
  <main class="mx-auto flex min-h-dvh max-w-3xl flex-col px-4 pt-6 pb-32 sm:px-6 sm:pt-10">
    <div v-if="loading" class="grid flex-1 place-items-center"><span class="loading loading-spinner loading-lg" /></div>

    <div v-else-if="error" class="grid flex-1 place-items-center text-center">
      <div class="max-w-sm">
        <AppLogo class="mx-auto mb-4 size-12" />
        <p class="font-semibold">Deze link werkt niet (meer)</p>
        <p class="text-base-content/70 mt-1 text-sm">{{ error }} Vraag het bedrijf om een nieuwe link.</p>
      </div>
    </div>

    <div v-else-if="data && !shown" class="grid flex-1 place-items-center text-center">
      <div class="max-w-sm">
        <p class="font-semibold">Deze offerte wordt aangepast</p>
        <p class="text-base-content/70 mt-1 text-sm">Het bedrijf werkt de offerte bij. Je krijgt bericht zodra de nieuwe versie klaar is; deze link blijft dan werken.</p>
      </div>
    </div>

    <template v-else-if="data && data.quote">
      <p v-if="data.status === 'geaccepteerd'" class="alert alert-success alert-soft no-print mb-4" role="status"><Check class="size-5" /> Akkoord gegeven. Het bedrijf neemt contact met je op over de planning.</p>
      <p v-else-if="data.status === 'afgewezen'" class="alert alert-warning alert-soft no-print mb-4"><CircleAlert class="size-5" /> Deze offerte is afgewezen.</p>
      <p v-else-if="data.expired" class="alert alert-warning alert-soft no-print mb-4"><CircleAlert class="size-5" /> Deze offerte is verlopen. Neem contact op met het bedrijf als je hem alsnog wilt accepteren.</p>

      <PrintDocument
        kind="Offerte"
        :number="data.quote.number"
        :tenant="tenant"
        :customer="data.customer"
        :lines="data.lines"
        :totals="data"
        :title="data.quote.title"
        :notes="data.quote.notes"
        :meta="[{ label: 'Geldig tot', value: date(data.quote.valid_until) }]"
      />

      <div class="no-print bg-base-200/95 border-base-300 fixed inset-x-0 bottom-0 border-t px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
        <div class="mx-auto flex max-w-3xl gap-2">
          <button class="btn btn-ghost btn-square" aria-label="Afdrukken of opslaan als PDF" @click="print"><Printer class="size-5" /></button>
          <button v-if="data.can_accept" class="btn btn-primary flex-1" @click="dialog?.showModal()"><ThumbsUp class="size-5" /> Akkoord</button>
        </div>
      </div>

      <dialog ref="dialog" class="modal modal-bottom sm:modal-middle">
        <div class="modal-box">
          <h2 class="mb-1 text-lg font-bold">Akkoord geven</h2>
          <p class="text-base-content/70 mb-4 text-sm">
            Je gaat akkoord met offerte {{ data.quote.number }} van {{ tenant?.name }} voor {{ euro(data.total_incl) }} incl. btw. Vul je naam in als ondertekening.
          </p>
          <label class="floating-label">
            <span>Je naam</span>
            <input v-model="name" class="input w-full" autocomplete="name" placeholder="Je naam" />
          </label>
          <p v-if="acceptError" class="text-error mt-3 text-sm" role="alert">{{ acceptError }}</p>
          <div class="modal-action">
            <form method="dialog"><button class="btn btn-ghost">Annuleer</button></form>
            <button class="btn btn-primary flex-1" :disabled="accepting || name.trim().length < 2" @click="accept">
              <span v-if="accepting" class="loading loading-spinner" /><ThumbsUp v-else class="size-4" /> Ik ga akkoord
            </button>
          </div>
        </div>
        <form method="dialog" class="modal-backdrop"><button>Sluiten</button></form>
      </dialog>
    </template>
  </main>
</template>
