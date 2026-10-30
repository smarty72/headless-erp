<script setup lang="ts">
import { ref } from 'vue';
import { Check, Mail, Send, X } from 'lucide-vue-next';
import { tapi } from '../lib/tenant';
import { date } from '../lib/format';

// Offerte of factuur mailen: toont het sjabloon ingevuld, jij past het zo nodig aan, de PDF gaat als bijlage mee.
const props = defineProps<{ kind: 'offerte' | 'factuur'; docId: string }>();
const emit = defineEmits<{ sent: [] }>();

type Draft = {
  to: string; subject: string; body: string; filename: string;
  sent: { to_email: string; status: 'verzonden' | 'mislukt'; error: string | null; created_at: string }[];
};
// Staat hier en niet in de template: Vue leest {{ }} daar als expressie.
const linkTag = '{{' + 'link' + '}}';
const dialog = ref<HTMLDialogElement | null>(null);
const draft = ref<Draft | null>(null);
const form = ref({ to: '', subject: '', body: '' });
const loading = ref(false);
const sending = ref(false);
const done = ref(false);
const error = ref('');

const path = () => `/${props.kind === 'offerte' ? 'quotes' : 'invoices'}/${props.docId}/email`;

async function open() {
  error.value = '';
  done.value = false;
  draft.value = null;
  loading.value = true;
  dialog.value?.showModal();
  try {
    const d = await tapi<Draft>(path());
    draft.value = d;
    form.value = { to: d.to, subject: d.subject, body: d.body };
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}
defineExpose({ open });

async function send() {
  sending.value = true;
  error.value = '';
  try {
    await tapi(path(), { method: 'POST', json: { to: form.value.to.trim(), subject: form.value.subject, body: form.value.body } });
    done.value = true;
    emit('sent');
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    sending.value = false;
  }
}
</script>

<template>
  <dialog ref="dialog" class="modal modal-bottom sm:modal-middle">
    <div class="modal-box flex max-h-[90dvh] flex-col gap-3">
      <h2 class="flex items-center gap-2 text-lg font-bold"><Mail class="size-5" /> {{ kind === 'offerte' ? 'Offerte' : 'Factuur' }} mailen</h2>

      <div v-if="loading" class="py-8 text-center"><span class="loading loading-spinner" /></div>

      <template v-else-if="done">
        <p class="alert alert-success alert-soft" role="status"><Check class="size-5" /> Verstuurd naar {{ form.to }}. Antwoorden komen binnen op het e-mailadres van je bedrijf.</p>
        <form method="dialog" class="modal-action mt-0"><button class="btn btn-primary">Sluiten</button></form>
      </template>

      <template v-else-if="draft">
        <label class="floating-label">
          <span>Aan</span>
          <input v-model="form.to" type="email" inputmode="email" class="input w-full" placeholder="Aan" />
        </label>
        <label class="floating-label">
          <span>Onderwerp</span>
          <input v-model="form.subject" class="input w-full" placeholder="Onderwerp" />
        </label>
        <label class="floating-label">
          <span>Tekst</span>
          <textarea v-model="form.body" class="textarea min-h-48 w-full" rows="9" placeholder="Tekst" />
        </label>
        <p class="text-base-content/60 text-sm">Bijlage: {{ draft.filename }}</p>
        <p v-if="kind === 'offerte' && form.body.includes(linkTag)" class="text-base-content/60 text-sm">
          <code>{{ linkTag }}</code> wordt bij het versturen vervangen door een persoonlijke link waarmee de klant de offerte bekijkt en akkoord geeft.
        </p>
        <p v-if="!draft.to" class="text-warning text-sm">Deze klant heeft nog geen e-mailadres; vul het hierboven in.</p>
        <ul v-if="draft.sent.length" class="text-base-content/60 text-xs">
          <li v-for="(s, i) in draft.sent" :key="i">
            {{ s.status === 'verzonden' ? 'Eerder verstuurd' : 'Mislukt' }} naar {{ s.to_email }} · {{ date(s.created_at.slice(0, 10)) }}<template v-if="s.error"> ({{ s.error }})</template>
          </li>
        </ul>
        <p v-if="error" class="text-error text-sm" role="alert">{{ error }}</p>
        <div class="modal-action mt-0 gap-2">
          <form method="dialog"><button class="btn btn-ghost"><X class="size-4" /> Annuleer</button></form>
          <button class="btn btn-primary flex-1" :disabled="sending || !form.to.trim() || !form.subject.trim() || !form.body.trim()" @click="send">
            <span v-if="sending" class="loading loading-spinner" /><Send v-else class="size-4" /> Versturen
          </button>
        </div>
      </template>

      <template v-else>
        <p v-if="error" class="alert alert-error alert-soft" role="alert">{{ error }}</p>
        <form method="dialog" class="modal-action mt-0"><button class="btn">Sluiten</button></form>
      </template>
    </div>
    <form method="dialog" class="modal-backdrop"><button>Sluiten</button></form>
  </dialog>
</template>
