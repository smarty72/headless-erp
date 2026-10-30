<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { Check, RotateCcw } from 'lucide-vue-next';
import { tapi } from '../lib/tenant';
import { state } from '../lib/session';
import PageHeader from '../components/PageHeader.vue';
import ErrorAlert from '../components/ErrorAlert.vue';

// Teksten van de mails waarmee je offertes en facturen verstuurt. {{…}} wordt per document ingevuld.
type Kind = 'offerte' | 'factuur';
type Template = { subject: string; body: string; is_default: boolean };
const kinds: { kind: Kind; title: string }[] = [
  { kind: 'offerte', title: 'Offerte' },
  { kind: 'factuur', title: 'Factuur' },
];
const forms = reactive<Record<Kind, Template>>({
  offerte: { subject: '', body: '', is_default: true },
  factuur: { subject: '', body: '', is_default: true },
});
const variables = ref<string[]>([]);
// De accolades staan hier en niet in de template: Vue leest {{ }} daar als een expressie.
const tag = (name: string) => '{{' + name + '}}';
const busy = ref<string>('');
const saved = ref<Kind | ''>('');
const error = ref('');

const canEdit = computed(() => {
  const role = state.tenants?.find((t) => t.id === state.tenant?.id)?.role;
  return role === 'owner' || role === 'admin';
});

onMounted(async () => {
  try {
    const t = await tapi<Record<Kind, Template> & { variables: string[] }>('/email/templates');
    forms.offerte = t.offerte;
    forms.factuur = t.factuur;
    variables.value = t.variables;
  } catch (e) {
    error.value = (e as Error).message;
  }
});

async function run(kind: Kind, action: 'save' | 'reset') {
  busy.value = `${action}:${kind}`;
  saved.value = '';
  error.value = '';
  try {
    forms[kind] = await tapi<Template>(`/email/templates/${kind}`, {
      method: action === 'save' ? 'PUT' : 'DELETE',
      ...(action === 'save' ? { json: { subject: forms[kind].subject, body: forms[kind].body } } : {}),
    });
    saved.value = kind;
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = '';
  }
}
</script>

<template>
  <main class="mx-auto flex min-h-dvh max-w-xl flex-col px-4 pt-4 pb-10 sm:px-6 sm:pt-8">
    <PageHeader title="E-mailsjablonen" subtitle="Teksten voor het mailen van offertes en facturen" back="/instellingen" />
    <ErrorAlert :message="error" />
    <p v-if="!canEdit" class="alert alert-info alert-soft mb-4">Alleen een eigenaar of beheerder kan sjablonen wijzigen.</p>

    <section class="bg-base-100 rounded-box mb-4 p-4 shadow-sm">
      <p class="text-base-content/60 mb-2 text-xs">Gebruik deze velden; ze worden per document ingevuld:</p>
      <p class="flex flex-wrap gap-1.5"><code v-for="v in variables" :key="v" class="bg-base-200 rounded px-1.5 py-0.5 text-xs">{{ tag(v) }}</code></p>
    </section>

    <form v-for="k in kinds" :key="k.kind" class="bg-base-100 rounded-box mb-4 flex flex-col gap-3 p-4 shadow-sm" @submit.prevent="run(k.kind, 'save')">
      <h2 class="text-base-content/60 text-xs font-semibold tracking-wide uppercase">{{ k.title }}</h2>
      <fieldset class="flex flex-col gap-3" :disabled="!canEdit">
        <label class="floating-label">
          <span>Onderwerp</span>
          <input v-model="forms[k.kind].subject" class="input w-full" placeholder="Onderwerp" required />
        </label>
        <label class="floating-label">
          <span>Tekst</span>
          <textarea v-model="forms[k.kind].body" class="textarea min-h-44 w-full" rows="8" placeholder="Tekst" required />
        </label>
      </fieldset>
      <div class="flex items-center gap-2">
        <button class="btn btn-primary btn-sm" :disabled="!canEdit || !!busy">
          <span v-if="busy === `save:${k.kind}`" class="loading loading-spinner" /><Check v-else class="size-4" /> Opslaan
        </button>
        <button v-if="!forms[k.kind].is_default" type="button" class="btn btn-ghost btn-sm" :disabled="!canEdit || !!busy" @click="run(k.kind, 'reset')">
          <RotateCcw class="size-4" /> Standaardtekst
        </button>
        <span v-if="saved === k.kind" class="text-success text-sm" role="status">Opgeslagen.</span>
        <span v-else-if="forms[k.kind].is_default" class="text-base-content/50 text-xs">Standaardtekst</span>
      </div>
    </form>
  </main>
</template>
