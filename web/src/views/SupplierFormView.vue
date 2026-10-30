<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Check } from 'lucide-vue-next';
import type { Supplier } from '../lib/api';
import { tapi } from '../lib/tenant';
import PageHeader from '../components/PageHeader.vue';
import ErrorAlert from '../components/ErrorAlert.vue';

// Nieuwe leverancier, of een bestaande bewerken (/leveranciers/:id/bewerken).
const props = defineProps<{ id?: string }>();
const router = useRouter();
const route = useRoute();
const saving = ref(false);
const error = ref('');

const form = reactive({
  name: '',
  contact_name: '',
  phone: '',
  email: '',
  street: '',
  postal_code: '',
  city: '',
  vat_number: '',
  customer_number: '',
  payment_days: null as number | null,
  notes: '',
});

onMounted(async () => {
  if (!props.id) return;
  try {
    const s = await tapi<Supplier>(`/suppliers/${props.id}`);
    Object.assign(form, {
      name: s.name,
      contact_name: s.contact_name ?? '',
      phone: s.phone ?? '',
      email: s.email ?? '',
      street: s.address?.street ?? '',
      postal_code: s.address?.postal_code ?? '',
      city: s.address?.city ?? '',
      vat_number: s.vat_number ?? '',
      customer_number: s.customer_number ?? '',
      payment_days: s.payment_days,
      notes: s.notes ?? '',
    });
  } catch (e) {
    error.value = (e as Error).message;
  }
});

const blank = (s: string) => (s.trim() ? s.trim() : null);

async function save() {
  saving.value = true;
  error.value = '';
  try {
    const address = { street: blank(form.street) ?? undefined, postal_code: blank(form.postal_code) ?? undefined, city: blank(form.city) ?? undefined };
    const body = {
      name: form.name.trim(),
      contact_name: blank(form.contact_name),
      phone: blank(form.phone),
      email: blank(form.email),
      address: Object.values(address).some(Boolean) ? address : null,
      vat_number: blank(form.vat_number),
      customer_number: blank(form.customer_number),
      payment_days: form.payment_days ?? null,
      notes: blank(form.notes),
    };
    const saved = props.id
      ? await tapi<Supplier>(`/suppliers/${props.id}`, { method: 'PATCH', json: body })
      : await tapi<Supplier>('/suppliers', {
          method: 'POST',
          // Bij aanmaken laten we lege velden weg.
          json: Object.fromEntries(Object.entries(body).filter(([, v]) => v !== null)),
        });
    // Terug naar waar je vandaan kwam (bijv. een nieuwe inkooporder), anders naar de leverancier.
    const back = route.query.terug as string | undefined;
    await router.replace(back ? `${back}${back.includes('?') ? '&' : '?'}leverancier=${saved.id}` : `/leveranciers/${saved.id}`);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <main class="mx-auto flex min-h-dvh max-w-xl flex-col px-4 pt-4 pb-10 sm:px-6 sm:pt-8">
    <PageHeader :title="id ? 'Leverancier bewerken' : 'Nieuwe leverancier'" :back="id ? `/leveranciers/${id}` : '/leveranciers'" />

    <form class="flex flex-col gap-4" @submit.prevent="save">
      <label class="floating-label">
        <span>Bedrijfsnaam *</span>
        <input v-model="form.name" class="input w-full" placeholder="Bedrijfsnaam *" required />
      </label>
      <label class="floating-label">
        <span>Contactpersoon</span>
        <input v-model="form.contact_name" class="input w-full" placeholder="Contactpersoon" />
      </label>
      <div class="grid gap-4 sm:grid-cols-2">
        <label class="floating-label">
          <span>Telefoon</span>
          <input v-model="form.phone" type="tel" class="input w-full" placeholder="Telefoon" />
        </label>
        <label class="floating-label">
          <span>E-mail (voor bestellingen)</span>
          <input v-model="form.email" type="email" class="input w-full" placeholder="E-mail (voor bestellingen)" />
        </label>
      </div>
      <label class="floating-label">
        <span>Straat en huisnummer</span>
        <input v-model="form.street" class="input w-full" placeholder="Straat en huisnummer" />
      </label>
      <div class="grid grid-cols-[2fr_3fr] gap-4">
        <label class="floating-label">
          <span>Postcode</span>
          <input v-model="form.postal_code" class="input w-full uppercase" placeholder="Postcode" />
        </label>
        <label class="floating-label">
          <span>Plaats</span>
          <input v-model="form.city" class="input w-full" placeholder="Plaats" />
        </label>
      </div>
      <div class="grid gap-4 sm:grid-cols-2">
        <label class="floating-label">
          <span>Ons klantnummer bij hen</span>
          <input v-model="form.customer_number" class="input w-full" placeholder="Ons klantnummer bij hen" />
        </label>
        <label class="floating-label">
          <span>Betaaltermijn (dagen)</span>
          <input v-model.number="form.payment_days" type="number" inputmode="numeric" min="0" max="365" class="input w-full" placeholder="Betaaltermijn (dagen)" />
        </label>
      </div>
      <label class="floating-label">
        <span>Btw-nummer</span>
        <input v-model="form.vat_number" class="input w-full uppercase" placeholder="Btw-nummer" />
      </label>
      <label class="floating-label">
        <span>Notities</span>
        <textarea v-model="form.notes" class="textarea w-full" rows="3" placeholder="Notities, bijv. bestelwijze of levertijd" />
      </label>

      <ErrorAlert :message="error" />

      <button class="btn btn-primary mt-2 w-full" :disabled="saving || !form.name.trim()">
        <span v-if="saving" class="loading loading-spinner" />
        <Check v-else class="size-5" /> Leverancier opslaan
      </button>
    </form>
  </main>
</template>
