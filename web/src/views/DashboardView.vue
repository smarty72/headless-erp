<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ArrowUpRight, ChevronRight, Clock, ClipboardList, FileText, Play, Receipt, Timer, UserPlus } from 'lucide-vue-next';
import type { JobSummary, Overview } from '../lib/api';
import { tapi } from '../lib/tenant';
import { euro, hours, shortDate } from '../lib/format';
import { useElapsed } from '../lib/elapsed';
import { loadCurrentTenant, state } from '../lib/session';
import StatusBadge from '../components/StatusBadge.vue';

const error = ref('');
const overview = ref<Overview | null>(null);
const jobs = ref<JobSummary[]>([]);

onMounted(async () => {
  try {
    await loadCurrentTenant();
    const [overviewData, jobData] = await Promise.all([
      tapi<Overview>('/overview'),
      tapi<JobSummary[]>('/projects?status=open'),
    ]);
    overview.value = overviewData;
    jobs.value = jobData.slice(0, 6);
  } catch (e) {
    error.value = (e as Error).message;
  }
});

const elapsed = useElapsed(() => overview.value?.timer?.started_at ?? null);

const tenant = computed(() => state.tenant);
const firstName = computed(() => state.me?.name.split(' ')[0]);
const greeting = computed(() => {
  const h = new Date().getHours();
  return h < 12 ? 'Goedemorgen' : h < 18 ? 'Goedemiddag' : 'Goedenavond';
});
const todayLabel = new Intl.DateTimeFormat('nl-NL', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());

const kpis = computed(() => {
  const o = overview.value;
  return [
    { to: '/projecten', label: 'Lopende projecten', value: o ? String(o.open_projects) : '–', icon: ClipboardList, color: 'var(--color-primary)' },
    { to: '/offertes', label: 'Offertes uit', value: o ? String(o.open_quotes) : '–', icon: FileText, color: 'var(--color-info)' },
    {
      to: '/facturen',
      label: o?.unpaid_invoices ? `Openstaand · ${o.unpaid_invoices} facturen` : 'Openstaand',
      value: o ? euro(o.unpaid_amount).replace(/,00$/, '') : '–',
      icon: Receipt,
      color: 'var(--color-warning)',
      show: state.settings.facturatie.invoicing,
    },
    { to: state.settings.verkoop.time_tracking ? '/aan-het-werk' : '/projecten', label: 'Uren deze week', value: o ? hours(o.hours_this_week).replace(' uur', '') : '–', unit: 'uur', icon: Clock, color: 'var(--color-success)' },
  ].filter((k) => k.show ?? true);
});
</script>

<template>
  <main class="mx-auto flex min-h-dvh max-w-5xl flex-col gap-6 px-4 pt-5 sm:px-6 sm:pt-8">
    <!-- Hero -->
    <section class="dash-hero">
      <div class="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <div class="min-w-0">
          <p class="text-sm font-medium text-white/60 first-letter:uppercase">{{ todayLabel }}</p>
          <h1 class="mt-1 text-3xl font-bold tracking-tight sm:text-4xl">
            {{ greeting }}<template v-if="firstName">, {{ firstName }}</template>
          </h1>
          <p class="mt-1.5 truncate text-white/60">{{ tenant?.name ?? '…' }}</p>
        </div>

        <RouterLink v-if="state.settings.verkoop.time_tracking" to="/aan-het-werk" class="hero-timer lg:min-w-80">
          <template v-if="overview?.timer">
            <span class="live-dot" />
            <span class="min-w-0 flex-1">
              <span class="block text-2xl font-semibold tabular-nums">{{ elapsed }}</span>
              <span class="block truncate text-xs text-white/65">{{ overview.timer.project.title }} · {{ overview.timer.project.customer.name }}</span>
            </span>
          </template>
          <template v-else>
            <span class="grid size-11 shrink-0 place-items-center rounded-xl bg-white text-[var(--ink)]"><Play class="size-5 translate-x-px" fill="currentColor" /></span>
            <span class="min-w-0 flex-1">
              <span class="block font-semibold">Aan het werk</span>
              <span class="block text-xs text-white/65">Start je uren op een klus</span>
            </span>
          </template>
          <ChevronRight class="size-5 text-white/50" />
        </RouterLink>
      </div>
    </section>

    <div v-if="error" role="alert" class="alert alert-error alert-soft">{{ error }}</div>

    <!-- Kerncijfers -->
    <section class="grid grid-cols-2 gap-3 sm:gap-4" :class="kpis.length === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'">
      <RouterLink v-for="k in kpis" :key="k.label" :to="k.to" class="kpi">
        <div class="flex items-center justify-between">
          <span class="icon-chip size-9" :style="{ '--chip': k.color }"><component :is="k.icon" class="size-[18px]" :stroke-width="2" /></span>
          <ArrowUpRight class="size-4 opacity-30" />
        </div>
        <div>
          <p class="kpi-value truncate">
            <span v-if="!overview" class="skeleton inline-block h-7 w-14 align-middle" />
            <template v-else>{{ k.value }}<span v-if="k.unit" class="text-base-content/40 ml-1 text-base font-semibold">{{ k.unit }}</span></template>
          </p>
          <p class="text-base-content/55 mt-1.5 truncate text-xs font-medium sm:text-sm">{{ k.label }}</p>
        </div>
      </RouterLink>
    </section>

    <!-- Snelle acties -->
    <section class="grid gap-3 sm:grid-cols-3">
      <RouterLink to="/offertes/nieuw" class="quick-action">
        <span class="icon-chip"><FileText class="size-[18px]" :stroke-width="2" /></span>
        <span class="min-w-0 flex-1">Nieuwe offerte<span class="text-base-content/55 block text-xs font-normal">Of direct een order</span></span>
        <ChevronRight class="size-4 opacity-35" />
      </RouterLink>
      <RouterLink to="/klanten/nieuw" class="quick-action">
        <span class="icon-chip" style="--chip: var(--color-info)"><UserPlus class="size-[18px]" :stroke-width="2" /></span>
        <span class="min-w-0 flex-1">Nieuwe klant<span class="text-base-content/55 block text-xs font-normal">Particulier of zakelijk</span></span>
        <ChevronRight class="size-4 opacity-35" />
      </RouterLink>
      <RouterLink :to="state.settings.verkoop.time_tracking ? '/aan-het-werk' : '/projecten'" class="quick-action">
        <span class="icon-chip" style="--chip: var(--color-success)"><Timer class="size-[18px]" :stroke-width="2" /></span>
        <span class="min-w-0 flex-1">{{ state.settings.verkoop.time_tracking ? 'Uren schrijven' : 'Projecten' }}<span class="text-base-content/55 block text-xs font-normal">{{ state.settings.verkoop.time_tracking ? 'Timer of handmatig' : 'Alle lopende klussen' }}</span></span>
        <ChevronRight class="size-4 opacity-35" />
      </RouterLink>
    </section>

    <!-- Lopende projecten -->
    <section class="panel overflow-hidden">
      <div class="flex items-end justify-between gap-4 px-5 pt-5 pb-4">
        <div>
          <p class="eyebrow">Overzicht</p>
          <h2 class="mt-0.5 text-lg font-bold">Lopende projecten</h2>
        </div>
        <RouterLink to="/projecten" class="btn btn-ghost btn-sm">Alles <ChevronRight class="size-4" /></RouterLink>
      </div>

      <template v-if="jobs.length">
        <!-- Desktop: tabel -->
        <div class="hidden overflow-x-auto md:block">
          <table class="data-table">
            <thead>
              <tr>
                <th>Project</th>
                <th>Klant</th>
                <th>Startdatum</th>
                <th>Status</th>
                <th><span class="sr-only">Openen</span></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="job in jobs" :key="job.id" @click="$router.push(`/projecten/${job.id}`)">
                <td class="font-semibold"><RouterLink :to="`/projecten/${job.id}`" @click.stop>{{ job.title }}</RouterLink></td>
                <td class="text-base-content/70">{{ job.customer.name }}</td>
                <td class="text-base-content/70">{{ job.starts_on ? shortDate(job.starts_on) : 'Nog niet gepland' }}</td>
                <td><StatusBadge type="job" :status="job.status" /></td>
                <td><ChevronRight class="ml-auto size-4 opacity-35" /></td>
              </tr>
            </tbody>
          </table>
        </div>
        <!-- Mobiel: lijst -->
        <ul class="divide-base-200 border-base-200 divide-y border-t md:hidden">
          <li v-for="job in jobs" :key="job.id">
            <RouterLink :to="`/projecten/${job.id}`" class="flex items-center gap-3 px-5 py-3.5">
              <span class="min-w-0 flex-1">
                <span class="block truncate font-semibold">{{ job.title }}</span>
                <span class="text-base-content/60 block truncate text-sm">{{ job.customer.name }}<template v-if="job.starts_on"> · {{ shortDate(job.starts_on) }}</template></span>
              </span>
              <StatusBadge type="job" :status="job.status" />
            </RouterLink>
          </li>
        </ul>
      </template>
      <div v-else class="border-base-200 flex flex-col items-start gap-3 border-t px-5 py-6 sm:flex-row sm:items-center">
        <span class="icon-chip"><ClipboardList class="size-[18px]" /></span>
        <p class="text-base-content/65 flex-1 text-sm">Nog geen lopende projecten. Bevestig een offerte met arbeidsregels om een project te maken.</p>
        <RouterLink to="/offertes/nieuw" class="btn btn-primary btn-sm">Nieuwe offerte</RouterLink>
      </div>
    </section>
  </main>
</template>
