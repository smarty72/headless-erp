<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { Archive, ArchiveRestore, Camera, Check } from 'lucide-vue-next';
import { api, type Employee } from '../lib/api';
import { tapi } from '../lib/tenant';
import { loadMe, state } from '../lib/session';
import Avatar from '../components/Avatar.vue';
import PageHeader from '../components/PageHeader.vue';
import ErrorAlert from '../components/ErrorAlert.vue';

// Nieuwe medewerker, of een bestaande bewerken (/medewerkers/:id). Wijzigen mag de eigenaar of een beheerder.
const props = defineProps<{ id?: string }>();
const router = useRouter();
const employee = ref<Employee | null>(null);
const form = reactive({ name: '', phone: '', email: '', password: '', role: 'medewerker' });
const photo = ref<File | null>(null);
const preview = ref<string | null>(null);
const saving = ref(false);
const error = ref('');

const canEdit = computed(() => {
  const role = state.tenants?.find((t) => t.id === state.tenant?.id)?.role;
  return role === 'owner' || role === 'admin';
});

onMounted(async () => {
  if (!props.id) return;
  try {
    employee.value = await tapi<Employee>(`/employees/${props.id}`);
    Object.assign(form, { name: employee.value.name, phone: employee.value.phone ?? '', email: employee.value.email ?? '' });
  } catch (e) {
    error.value = (e as Error).message;
  }
});

function pick(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;
  photo.value = file;
  if (preview.value) URL.revokeObjectURL(preview.value);
  preview.value = URL.createObjectURL(file);
}

async function uploadPhoto(id: string) {
  if (!photo.value) return;
  const data = new FormData();
  data.append('file', photo.value);
  employee.value = await api<Employee>(`/tenants/${state.tenant!.id}/employees/${id}/avatar`, { method: 'POST', form: data });
  photo.value = null;
}

async function save() {
  saving.value = true;
  error.value = '';
  const blank = (s: string) => s.trim() || null;
  try {
    if (props.id) {
      employee.value = await tapi<Employee>(`/employees/${props.id}`, {
        method: 'PATCH',
        json: { name: form.name.trim(), phone: blank(form.phone), email: blank(form.email), ...(form.password ? { password: form.password, role: form.role } : {}) },
      });
      form.password = '';
      await uploadPhoto(props.id);
    } else {
      const created = await tapi<Employee>('/employees', {
        method: 'POST',
        json: {
          name: form.name.trim(), phone: blank(form.phone) ?? undefined, email: blank(form.email) ?? undefined,
          ...(form.password ? { password: form.password, role: form.role } : {}),
        },
      });
      await uploadPhoto(created.id);
    }
    await loadMe(); // naam of foto in het menu kan veranderd zijn
    await router.replace('/medewerkers');
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    saving.value = false;
  }
}

async function toggleArchive() {
  if (!employee.value) return;
  const archived = !employee.value.archived_at;
  if (archived && !confirm(`${employee.value.name} archiveren? Bestaande planning blijft staan.`)) return;
  try {
    employee.value = await tapi<Employee>(`/employees/${employee.value.id}`, { method: 'PATCH', json: { archived } });
  } catch (e) {
    error.value = (e as Error).message;
  }
}
</script>

<template>
  <main class="mx-auto flex min-h-dvh max-w-xl flex-col px-4 pt-4 pb-10 sm:px-6 sm:pt-8">
    <PageHeader :title="id ? form.name || 'Medewerker' : 'Nieuwe medewerker'" back="/medewerkers" />
    <ErrorAlert :message="error" />
    <p v-if="!canEdit" class="alert alert-info alert-soft mb-4">Alleen een eigenaar of beheerder kan medewerkers wijzigen.</p>
    <p v-if="employee?.archived_at" class="alert alert-warning alert-soft mb-4">Gearchiveerd: deze medewerker staat niet meer op de planning.</p>

    <form class="flex flex-col gap-4" @submit.prevent="save">
      <fieldset class="flex flex-col gap-4" :disabled="!canEdit">
        <label class="mx-auto flex cursor-pointer flex-col items-center gap-2">
          <Avatar :name="form.name || '?'" :src="preview ?? employee?.avatar_url" size="lg" />
          <span class="btn btn-soft btn-sm"><Camera class="size-4" /> {{ employee?.avatar_url || preview ? 'Andere foto' : 'Foto toevoegen' }}</span>
          <input type="file" accept="image/png,image/jpeg,image/webp" class="hidden" @change="pick" />
        </label>
        <label class="floating-label">
          <span>Naam *</span>
          <input v-model="form.name" class="input w-full" placeholder="Naam *" required autocomplete="off" />
        </label>
        <label class="floating-label">
          <span>Mobiel</span>
          <input v-model="form.phone" type="tel" inputmode="tel" class="input w-full" placeholder="Mobiel" autocomplete="off" />
        </label>
        <label class="floating-label">
          <span>E-mail</span>
          <input v-model="form.email" type="email" inputmode="email" class="input w-full" placeholder="E-mail" autocomplete="off" />
        </label>
        <div class="bg-base-100 rounded-box flex flex-col gap-3 p-4 shadow-sm">
          <p class="text-sm font-medium">{{ employee?.user_id ? 'Inloggen' : 'Laten inloggen (optioneel)' }}</p>
          <p class="text-base-content/60 text-xs">
            <template v-if="employee?.user_id">Deze medewerker logt in met het e-mailadres hierboven. Vul een nieuw wachtwoord in om het te wijzigen.</template>
            <template v-else>Met e-mail en wachtwoord kan deze medewerker ook inloggen. Laat leeg als diegene alleen op de planning staat.</template>
          </p>
          <label class="floating-label">
            <span>{{ employee?.user_id ? 'Nieuw wachtwoord' : 'Wachtwoord' }}</span>
            <input v-model="form.password" type="password" autocomplete="new-password" minlength="8" class="input w-full" :placeholder="employee?.user_id ? 'Nieuw wachtwoord' : 'Wachtwoord (minimaal 8 tekens)'" />
          </label>
          <label v-if="!employee?.user_id && form.password" class="floating-label">
            <span>Rol</span>
            <select v-model="form.role" class="select w-full">
              <option value="medewerker">Medewerker</option>
              <option value="admin">Beheerder</option>
              <option value="boekhouder">Boekhouder (alleen lezen)</option>
            </select>
          </label>
          <p v-if="form.password && !form.email.trim()" class="text-warning text-xs">Vul ook een e-mailadres in; daarmee logt de medewerker in.</p>
        </div>
      </fieldset>

      <button class="btn btn-primary" :disabled="saving || !canEdit || !form.name.trim() || (!!form.password && (form.password.length < 8 || !form.email.trim()))">
        <span v-if="saving" class="loading loading-spinner" /><Check v-else class="size-5" /> Opslaan
      </button>
      <button v-if="id && canEdit && employee" type="button" class="btn btn-ghost" :class="{ 'text-error': !employee.archived_at }" @click="toggleArchive">
        <ArchiveRestore v-if="employee.archived_at" class="size-4" /><Archive v-else class="size-4" />
        {{ employee.archived_at ? 'Weer activeren' : 'Archiveren' }}
      </button>
    </form>
  </main>
</template>
