<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ChevronRight, Mail, Phone, UserCog } from 'lucide-vue-next';
import type { Employee } from '../lib/api';
import { tapi } from '../lib/tenant';
import Avatar from '../components/Avatar.vue';
import PageHeader from '../components/PageHeader.vue';
import ErrorAlert from '../components/ErrorAlert.vue';
import EmptyState from '../components/EmptyState.vue';
import Fab from '../components/Fab.vue';

const employees = ref<Employee[]>([]);
const showArchived = ref(false);
const loading = ref(true);
const error = ref('');

async function load() {
  loading.value = true;
  try {
    employees.value = await tapi<Employee[]>(`/employees${showArchived.value ? '?archived=true' : ''}`);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}
onMounted(load);

const active = computed(() => employees.value.filter((e) => !e.archived_at));
const archived = computed(() => employees.value.filter((e) => e.archived_at));
</script>

<template>
  <main class="mx-auto flex min-h-dvh max-w-3xl flex-col px-4 pt-4 pb-28 sm:px-6 sm:pt-8">
    <PageHeader title="Medewerkers" :subtitle="`${active.length} medewerkers`" />
    <ErrorAlert :message="error" />
    <div v-if="loading" class="flex justify-center py-16"><span class="loading loading-spinner loading-lg" /></div>

    <template v-else>
      <ul v-if="active.length" class="bg-base-100 rounded-box divide-base-200 divide-y shadow-sm">
        <li v-for="e in active" :key="e.id">
          <RouterLink :to="`/medewerkers/${e.id}`" class="flex items-center gap-3 p-4">
            <Avatar :name="e.name" :src="e.avatar_url" />
            <span class="min-w-0 flex-1">
              <span class="block truncate font-medium">{{ e.name }}<span v-if="e.user_id" class="badge badge-soft badge-sm ml-2 align-middle">account</span></span>
              <span class="text-base-content/60 flex flex-wrap gap-x-3 text-sm">
                <span v-if="e.phone" class="flex items-center gap-1"><Phone class="size-3.5" /> {{ e.phone }}</span>
                <span v-if="e.email" class="flex min-w-0 items-center gap-1"><Mail class="size-3.5 shrink-0" /> <span class="truncate">{{ e.email }}</span></span>
                <span v-if="!e.phone && !e.email">Geen contactgegevens</span>
              </span>
            </span>
            <ChevronRight class="size-4 opacity-40" />
          </RouterLink>
        </li>
      </ul>
      <EmptyState v-else :icon="UserCog" title="Nog geen medewerkers" text="Voeg medewerkers toe om werk aan hen in te plannen." />

      <label class="mt-4 flex items-center gap-2 self-start text-sm">
        <input v-model="showArchived" type="checkbox" class="checkbox checkbox-sm" @change="load" />
        Gearchiveerde medewerkers tonen
      </label>
      <ul v-if="showArchived && archived.length" class="bg-base-100 rounded-box divide-base-200 mt-2 divide-y opacity-70 shadow-sm">
        <li v-for="e in archived" :key="e.id">
          <RouterLink :to="`/medewerkers/${e.id}`" class="flex items-center gap-3 p-3">
            <Avatar :name="e.name" :src="e.avatar_url" size="sm" />
            <span class="min-w-0 flex-1 truncate">{{ e.name }}</span>
            <span class="badge badge-ghost badge-sm">gearchiveerd</span>
          </RouterLink>
        </li>
      </ul>
    </template>

    <Fab to="/medewerkers/nieuw" label="Medewerker" />
  </main>
</template>
