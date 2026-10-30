<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ChevronRight, CircleCheck, ClipboardPlus, Square } from 'lucide-vue-next';
import type { JobSummary, RunningTimer } from '../lib/api';
import { tapi } from '../lib/tenant';
import { hours, shortDate } from '../lib/format';
import { useElapsed } from '../lib/elapsed';
import PageHeader from '../components/PageHeader.vue';
import StatusBadge from '../components/StatusBadge.vue';
import ErrorAlert from '../components/ErrorAlert.vue';
import EmptyState from '../components/EmptyState.vue';

// Aan het werk: kies eerst een project; de timer start daarna op de projectpagina.
const timer = ref<RunningTimer | null>(null);
const jobs = ref<JobSummary[]>([]);
const loading = ref(true);
const busy = ref('');
const error = ref('');
const booked = ref<{ hours: number; title: string } | null>(null);
const elapsed = useElapsed(() => timer.value?.started_at ?? null);

async function load() {
  const [t, j] = await Promise.all([
    tapi<{ timer: RunningTimer | null }>('/timer'),
    tapi<JobSummary[]>('/projects?status=open'),
  ]);
  timer.value = t.timer;
  jobs.value = j;
}

onMounted(async () => {
  try {
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
});

async function stop() {
  busy.value = 'stop';
  error.value = '';
  try {
    const title = timer.value?.project.title ?? '';
    const entry = await tapi<{ hours: number }>('/timer/stop', { method: 'POST' });
    booked.value = { hours: entry.hours, title };
    timer.value = null;
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = '';
  }
}
</script>

<template>
  <main class="mx-auto flex min-h-dvh max-w-xl flex-col px-4 pt-4 pb-10 sm:px-6 sm:pt-8">
    <PageHeader title="Aan het werk" />
    <ErrorAlert :message="error" />

    <div v-if="loading" class="flex justify-center py-16"><span class="loading loading-spinner loading-lg" /></div>

    <template v-else>
      <section v-if="timer" class="bg-primary text-primary-content rounded-box mb-6 flex flex-col items-center gap-2 p-6 text-center shadow-md">
        <p class="text-sm opacity-80">Bezig op</p>
        <RouterLink :to="`/projecten/${timer.project.id}`" class="text-xl font-bold underline-offset-4 hover:underline">{{ timer.project.title }}</RouterLink>
        <p class="opacity-90">{{ timer.project.customer.name }}</p>
        <p v-if="timer.note" class="text-sm opacity-80">{{ timer.note }}</p>
        <p class="my-3 text-5xl font-semibold tabular-nums">{{ elapsed }}</p>
        <button class="btn w-full max-w-xs border-0 bg-white/95 text-black hover:bg-white" :disabled="busy === 'stop'" @click="stop">
          <span v-if="busy === 'stop'" class="loading loading-spinner" /><Square v-else class="size-5 fill-current" /> Stoppen
        </button>
        <p class="text-xs opacity-70">Afgerond op een kwartier.</p>
      </section>

      <div v-if="booked" role="status" class="alert alert-success alert-soft mb-6">
        <CircleCheck class="size-5" /> {{ hours(booked.hours) }} geboekt op {{ booked.title }}.
      </div>

      <h2 v-if="jobs.some((x) => x.id !== timer?.project.id)" class="text-base-content/70 mb-2 text-sm font-semibold">{{ timer ? 'Andere projecten' : 'Kies een project' }}</h2>
      <div class="flex flex-col gap-3">
        <RouterLink
          v-for="j in jobs.filter((x) => x.id !== timer?.project.id)"
          :key="j.id"
          :to="`/projecten/${j.id}`"
          class="bg-base-100 rounded-box flex items-center gap-3 p-4 text-left shadow-sm"
        >
          <span class="min-w-0 flex-1">
            <span class="block truncate font-semibold">{{ j.title }}</span>
            <span class="text-base-content/60 block truncate text-sm">{{ j.customer.name }}<template v-if="j.starts_on"> · {{ shortDate(j.starts_on) }}</template></span>
          </span>
          <StatusBadge type="job" :status="j.status" />
          <ChevronRight class="size-4 opacity-40" />
        </RouterLink>
      </div>

      <EmptyState v-if="!jobs.length" :icon="ClipboardPlus" title="Nog geen projecten" text="Bevestig een offerte met arbeidsregels om een project te maken en uren te registreren.">
        <RouterLink to="/offertes/nieuw" class="btn btn-primary mt-2">Nieuwe offerte</RouterLink>
      </EmptyState>
      <RouterLink v-else to="/projecten" class="btn btn-ghost mt-4">Alle projecten</RouterLink>
    </template>
  </main>
</template>
