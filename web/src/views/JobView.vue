<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Ban, CalendarDays, Check, ChevronRight, CircleCheck, ClipboardList, Clock, Copy, ListChecks, Lock, MapPin, Package, PackagePlus, Pencil, Phone, Play, Plus, Receipt, Trash2 } from 'lucide-vue-next';
import type { Billing, Item, Job, JobLine, JobStatus, Line, Quote } from '../lib/api';
import { tapi } from '../lib/tenant';
import { addressLine, amount, euro, hours, shortDate, today } from '../lib/format';
import PageHeader from '../components/PageHeader.vue';
import StatusBadge from '../components/StatusBadge.vue';
import ErrorAlert from '../components/ErrorAlert.vue';
import ItemPicker from '../components/ItemPicker.vue';
import { state } from '../lib/session';

const props = defineProps<{ id: string }>();
const router = useRouter();
const job = ref<Job | null>(null);
const busy = ref('');
const error = ref('');
const orderLines = ref<Line[]>([]);

const closed = computed(() => job.value?.status === 'gefactureerd' || job.value?.status === 'geannuleerd');
const address = computed(() => addressLine(job.value?.site_address ?? job.value?.customer.address));

onMounted(async () => {
  try {
    job.value = await tapi<Job>(`/projects/${props.id}`);
    if (job.value.order) orderLines.value = (await tapi<Quote>(`/quotes/${job.value.order.id}`)).lines;
  } catch (e) {
    error.value = (e as Error).message;
  }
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

const setStatus = (status: JobStatus) =>
  run('status', async () => {
    job.value = await tapi<Job>(`/projects/${props.id}`, { method: 'PATCH', json: { status } });
  });

const timerDialog = ref<HTMLDialogElement | null>(null);
const timerForm = reactive({ project_task_id: '', note: '' });
function openTimer(line?: JobLine) {
  Object.assign(timerForm, { project_task_id: line?.id ?? job.value?.tasks[0]?.id ?? '', note: '' });
  timerDialog.value?.showModal();
}
const startTimer = () =>
  run('timer', async () => {
    await tapi('/timer/start', {
      method: 'POST',
      json: { project_id: props.id, project_task_id: timerForm.project_task_id, note: timerForm.note.trim() || undefined },
    });
    timerDialog.value?.close();
    await router.push('/aan-het-werk');
  });
const startLine = (line: JobLine) => openTimer(line);

// Start- en einddatum voor de planning.
const saveDates = (starts_on: string, ends_on: string) =>
  run('dates', async () => {
    job.value = await tapi<Job>(`/projects/${props.id}`, { method: 'PATCH', json: { starts_on: starts_on || null, ends_on: ends_on || null } });
  });
const setBilling = (billing: Billing) =>
  run('billing', async () => {
    job.value = await tapi<Job>(`/projects/${props.id}`, { method: 'PATCH', json: { billing } });
  });
const makeInvoice = () =>
  run('invoice', async () => {
    const { invoice_id } = await tapi<{ invoice_id: string }>(`/projects/${props.id}/invoice`, { method: 'POST' });
    await router.push(`/facturen/${invoice_id}`);
  });

// Uren achteraf invullen.
const hoursDialog = ref<HTMLDialogElement | null>(null);
const hoursForm = reactive({ hours: 1 as number | null, work_date: today(), billable: true, note: '', line: null as JobLine | null });
function openHours(line: JobLine | null = null) {
  Object.assign(hoursForm, {
    hours: null,
    work_date: today(),
    billable: job.value?.billing === 'nacalculatie',
    note: '',
    line: line ?? job.value?.tasks[0] ?? null,
  });
  hoursDialog.value?.showModal();
}
const addHours = () =>
  run('hours', async () => {
    job.value = await tapi<Job>(`/projects/${props.id}/time-entries`, {
      method: 'POST',
      json: {
        hours: hoursForm.hours, work_date: hoursForm.work_date, note: hoursForm.note.trim() || undefined,
        ...(hoursForm.line ? { project_task_id: hoursForm.line.id } : { billable: hoursForm.billable }),
      },
    });
    hoursDialog.value?.close();
  });
const removeEntry = (entryId: string) =>
  run('hours', async () => {
    job.value = await tapi<Job>(`/projects/${props.id}/time-entries/${entryId}`, { method: 'DELETE' });
  });
const toggleBillable = (entryId: string, billable: boolean) =>
  run('hours', async () => {
    job.value = await tapi<Job>(`/projects/${props.id}/time-entries/${entryId}`, { method: 'PATCH', json: { billable } });
  });

const toggleTask = (taskId: string, done: boolean) =>
  run('task', async () => {
    job.value = await tapi<Job>(`/projects/${props.id}/tasks/${taskId}`, { method: 'PATCH', json: { done } });
  });
const taskDialog = ref<HTMLDialogElement | null>(null);
const taskForm = reactive({ order_line_id: '', description: '' });
function openTask(task: JobLine) {
  Object.assign(taskForm, { order_line_id: task.order_line_id, description: '' });
  taskDialog.value?.showModal();
}
const addTask = () =>
  run('task', async () => {
    job.value = await tapi<Job>(`/projects/${props.id}/tasks`, { method: 'POST', json: taskForm });
    taskDialog.value?.close();
  });

// Materiaal: kies een artikel, dan het aantal.
const picker = ref<InstanceType<typeof ItemPicker> | null>(null);
const materialDialog = ref<HTMLDialogElement | null>(null);
const material = reactive({ item: null as Item | null, quantity: 1 as number | null, billable: true, order_line_id: '' });
const materialOrderLines = computed(() => orderLines.value.filter((line) => !line.is_note && !['uur', 'uren', 'dag', 'dagen'].includes(line.unit.toLowerCase())));
function pickedItem(item: Item) {
  Object.assign(material, {
    item,
    quantity: 1,
    billable: job.value?.billing === 'nacalculatie',
    order_line_id: materialOrderLines.value.find((line) => line.item_id === item.id)?.id ?? '',
  });
  materialDialog.value?.showModal();
}
const addMaterial = () =>
  run('material', async () => {
    job.value = await tapi<Job>(`/projects/${props.id}/materials`, {
      method: 'POST',
      json: {
        item_id: material.item!.id,
        quantity: material.quantity,
        billable: material.billable,
        ...(material.order_line_id ? { order_line_id: material.order_line_id } : {}),
      },
    });
    materialDialog.value?.close();
  });
const removeMaterial = (usageId: string) =>
  run('material', async () => {
    job.value = await tapi<Job>(`/projects/${props.id}/materials/${usageId}`, { method: 'DELETE' });
  });

const editLine = (line: JobLine) => openHours(line);

const steps: JobStatus[] = ['gepland', 'bezig', 'opgeleverd'];

// Rechterkolom: tabs met taken, uren, materiaal en facturen.
const materialTotal = computed(() => job.value?.materials.reduce((s, m) => s + (m.unit_price ?? 0) * m.quantity, 0) ?? 0);
const tab = ref<'taken' | 'uren' | 'materiaal' | 'facturen'>('taken');
const tabs = computed(() => {
  const j = job.value;
  return [
    { key: 'taken' as const, label: 'Taken', icon: ListChecks, count: j?.tasks.length ?? 0 },
    { key: 'uren' as const, label: 'Uren', icon: Clock, count: j?.time_entries.length ?? 0 },
    { key: 'materiaal' as const, label: 'Materiaal', icon: Package, count: j?.materials.length ?? 0 },
    { key: 'facturen' as const, label: 'Facturen', icon: Receipt, count: j?.invoices.length ?? 0, show: state.settings.facturatie.invoicing },
  ].filter((t) => t.show ?? true);
});
watch(job, (j, before) => {
  // Eerste keer laden: zonder taken direct naar de uren.
  if (j && !before && !j.tasks.length) tab.value = 'uren';
});
const mapsUrl = (q: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
</script>

<template>
  <main class="mx-auto flex min-h-dvh max-w-5xl flex-col px-4 pt-4 sm:px-6 sm:pt-6">
    <PageHeader title="Projectgegevens" back="/projecten">
      <button v-if="job && !closed && state.settings.facturatie.invoicing" class="btn btn-primary btn-sm sm:btn-md hidden sm:inline-flex" :disabled="!!busy" @click="makeInvoice">
        <span v-if="busy === 'invoice'" class="loading loading-spinner" /><Receipt v-else class="size-[18px]" /> Factuur maken
      </button>
    </PageHeader>
    <ErrorAlert :message="error" />

    <div v-if="!job && !error" class="flex justify-center py-20"><span class="loading loading-spinner loading-lg" /></div>

    <div v-if="job" class="grid items-start gap-8 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-0">
      <!-- Profiel van het project -->
      <aside class="lg:sticky lg:top-20 lg:border-r lg:border-[var(--line)] lg:pr-8">
        <div class="profile-cover project-cover">
          <span class="project-badge"><ClipboardList class="size-9" :stroke-width="1.6" /></span>
        </div>

        <div class="mt-12 flex items-start gap-2">
          <h2 class="min-w-0 flex-1 text-xl font-bold tracking-tight">{{ job.title }}</h2>
          <StatusBadge type="job" :status="job.status" class="mt-1" />
        </div>
        <RouterLink :to="`/klanten/${job.customer.id}`" class="text-primary mt-0.5 inline-flex items-center gap-1 text-sm font-medium hover:underline">
          {{ job.customer.name }} <ChevronRight class="size-3.5" />
        </RouterLink>

        <dl class="text-base-content/75 mt-3 space-y-1 text-sm">
          <div v-if="job.order" class="flex gap-1.5"><dt class="text-base-content/50">Order:</dt><dd><RouterLink :to="`/offertes/${job.order.id}`" class="hover:text-primary">{{ job.order.number ?? 'Bekijken' }}</RouterLink></dd></div>
          <div v-if="job.customer.phone" class="flex gap-1.5"><dt class="text-base-content/50">Telefoon:</dt><dd><a :href="`tel:${job.customer.phone}`" class="hover:text-primary">{{ job.customer.phone }}</a></dd></div>
          <div class="flex gap-1.5"><dt class="text-base-content/50">Facturatie:</dt><dd>{{ job.billing === 'nacalculatie' ? 'Nacalculatie' : 'Vaste prijs (offerte)' }}</dd></div>
        </dl>

        <div class="mt-5 flex gap-2">
          <a v-if="job.customer.phone" :href="`tel:${job.customer.phone}`" class="btn bg-base-100 flex-1 border-[var(--line-strong)]"><Phone class="size-[18px]" /> Bellen</a>
          <a v-if="address" :href="mapsUrl(address)" target="_blank" rel="noopener" class="btn bg-base-100 flex-1 border-[var(--line-strong)]"><MapPin class="size-[18px]" /> Route</a>
          <RouterLink v-if="job.order" :to="{ path: '/offertes/nieuw', query: { kopieer: job.order.id } }" class="btn bg-base-100 btn-square border-[var(--line-strong)]" aria-label="Offerte kopiëren" title="Offerte kopiëren"><Copy class="size-[18px]" /></RouterLink>
        </div>

        <hr class="my-6 border-[var(--line)]" />

        <!-- Status als stappen -->
        <h3 class="mb-3 text-sm font-semibold">Voortgang</h3>
        <div v-if="!closed" class="stepper">
          <button
            v-for="(s, i) in steps"
            :key="s"
            type="button"
            class="step"
            :class="{ 'is-done': steps.indexOf(job.status) > i, 'is-current': job.status === s }"
            :disabled="!!busy || job.status === s"
            @click="setStatus(s)"
          >
            <span class="step-dot"><Check v-if="steps.indexOf(job.status) > i" class="size-3.5" :stroke-width="3" /></span>
            <span class="capitalize">{{ s }}</span>
          </button>
        </div>
        <p v-else class="text-base-content/60 text-sm">Dit project is {{ job.status }}.</p>

        <h3 class="mt-6 mb-2 text-sm font-semibold">Planning</h3>
        <div class="grid grid-cols-2 gap-2">
          <label class="floating-label">
            <span>Start</span>
            <input type="date" class="input w-full" :value="job.starts_on ?? ''" :disabled="closed || busy === 'dates'" @change="saveDates(($event.target as HTMLInputElement).value, job.ends_on ?? '')" />
          </label>
          <label class="floating-label">
            <span>Einde</span>
            <input type="date" class="input w-full" :value="job.ends_on ?? ''" :min="job.starts_on ?? undefined" :disabled="closed || busy === 'dates'" @change="saveDates(job.starts_on ?? '', ($event.target as HTMLInputElement).value)" />
          </label>
        </div>
        <RouterLink v-if="state.settings.planning.enabled" to="/planning" class="text-base-content/55 hover:text-primary mt-2 inline-flex items-center gap-1 text-xs"><CalendarDays class="size-3.5" /> Bekijk in de planning</RouterLink>

        <template v-if="job.order_id && state.settings.facturatie.invoicing">
          <h3 class="mt-6 mb-2 text-sm font-semibold">Factureren op basis van</h3>
          <div class="choice-grid">
            <button type="button" class="choice-card" :class="{ 'is-active': job.billing === 'offerte' }" :disabled="closed || !!busy" @click="job.billing !== 'offerte' && setBilling('offerte')">
              <CircleCheck v-if="job.billing === 'offerte'" class="choice-check size-4" />
              <strong>Offerte</strong><span>Vaste prijs, meerwerk apart</span>
            </button>
            <button type="button" class="choice-card" :class="{ 'is-active': job.billing === 'nacalculatie' }" :disabled="closed || !!busy" @click="job.billing !== 'nacalculatie' && setBilling('nacalculatie')">
              <CircleCheck v-if="job.billing === 'nacalculatie'" class="choice-check size-4" />
              <strong>Nacalculatie</strong><span>Werkelijke uren en materiaal</span>
            </button>
          </div>
        </template>

        <button v-if="!closed" class="btn btn-ghost btn-sm text-base-content/50 hover:text-error mt-6 -ml-3" @click="setStatus('geannuleerd')"><Ban class="size-4" /> Project annuleren</button>
      </aside>

      <!-- Werk aan het project -->
      <section class="min-w-0 lg:pl-8">
        <div class="mb-4 grid grid-cols-3 gap-2 sm:gap-3">
          <div class="stat-tile is-neutral">
            <p class="stat-tile-value truncate">{{ amount(job.total_hours) }}</p>
            <p class="mt-1 truncate text-xs sm:text-sm">Uren</p>
          </div>
          <div class="stat-tile is-success">
            <p class="stat-tile-value truncate">{{ job.tasks.filter((t) => t.done).length }} / {{ job.tasks.length }}</p>
            <p class="mt-1 truncate text-xs sm:text-sm">Klaar</p>
          </div>
          <div class="stat-tile is-warning">
            <p class="stat-tile-value truncate">{{ euro(materialTotal) }}</p>
            <p class="mt-1 truncate text-xs sm:text-sm">Materiaal</p>
          </div>
        </div>

        <div v-if="!closed" class="mb-5 grid gap-2 sm:grid-cols-3">
          <button v-if="state.settings.verkoop.time_tracking && job.tasks.length" class="btn btn-primary" :disabled="!!busy" @click="openTimer()"><Play class="size-4 fill-current" /> Aan het werk</button>
          <button class="btn bg-base-100 border-[var(--line-strong)]" :disabled="!!busy" @click="openHours()"><Clock class="size-[18px]" /> Uren invullen</button>
          <button class="btn bg-base-100 border-[var(--line-strong)]" :disabled="!!busy" @click="picker?.open(['materiaal', 'overig'])"><PackagePlus class="size-[18px]" /> Materiaal</button>
        </div>

        <div class="seg-tabs mb-4">
          <button v-for="t in tabs" :key="t.key" type="button" class="seg-tab" :class="{ 'is-active': tab === t.key }" @click="tab = t.key">
            <component :is="t.icon" class="hidden size-4 sm:block" /> {{ t.label }} <small>{{ t.count }}</small>
          </button>
        </div>

        <div class="doc-table">
          <!-- Taken -->
          <template v-if="tab === 'taken'">
            <div v-for="l in job.tasks" :key="l.id" class="flex items-center gap-3 border-t border-[var(--line)] px-4 py-3 first:border-t-0">
              <input type="checkbox" class="checkbox checkbox-primary checkbox-sm" :checked="l.done" :disabled="!!busy" :aria-label="`${l.done ? 'Heropen' : 'Rond af'}: ${l.description}`" @change="toggleTask(l.id, ($event.target as HTMLInputElement).checked)" />
              <span class="min-w-0 flex-1" :class="{ 'text-base-content/45 line-through': l.done }">
                <span class="block truncate text-sm font-semibold">{{ l.description }}</span>
                <span class="text-base-content/50 block text-xs">{{ amount(l.actual_quantity) }} {{ l.unit }} geregistreerd</span>
              </span>
              <template v-if="!closed">
                <button v-if="state.settings.verkoop.time_tracking" class="btn btn-ghost btn-sm btn-square text-primary" :aria-label="`Start uren op ${l.description}`" title="Timer starten" :disabled="!!busy" @click="startLine(l)"><Play class="size-4 fill-current" /></button>
                <button class="btn btn-ghost btn-sm btn-square" :aria-label="`Uren invullen op ${l.description}`" title="Uren invullen" :disabled="!!busy" @click="editLine(l)"><Pencil class="size-4" /></button>
                <button class="btn btn-ghost btn-sm btn-square" :aria-label="`Extra taak op ${l.description}`" title="Extra taak" :disabled="!!busy" @click="openTask(l)"><Plus class="size-4" /></button>
              </template>
            </div>
            <p v-if="!job.tasks.length" class="text-base-content/50 px-4 py-10 text-center text-sm">Dit project heeft geen taken uit een order.</p>
          </template>

          <!-- Uren -->
          <template v-else-if="tab === 'uren'">
            <p v-if="job.billing === 'offerte'" class="text-base-content/55 bg-[color-mix(in_oklch,var(--color-base-content)_3%,transparent)] px-4 py-2 text-xs">Uren op de begroting zitten al in de offerte. Zet meerwerk op "factureren".</p>
            <div v-for="e in job.time_entries" :key="e.id" class="flex items-center gap-3 border-t border-[var(--line)] px-4 py-3 first:border-t-0">
              <span class="doc-icon"><Clock class="size-[18px]" :stroke-width="1.8" /></span>
              <span class="min-w-0 flex-1">
                <span class="block text-sm font-semibold">{{ e.hours === null ? 'Timer loopt…' : hours(e.hours) }}</span>
                <span class="text-base-content/50 block truncate text-xs">{{ shortDate(e.work_date) }}<template v-if="e.note"> · {{ e.note }}</template></span>
              </span>
              <span v-if="e.invoiced" class="text-base-content/45 flex items-center gap-1 text-xs"><Lock class="size-3.5" /> Gefactureerd</span>
              <template v-else-if="e.hours !== null">
                <button class="badge badge-sm status-pill cursor-pointer rounded-full" :class="e.billable ? 'badge-primary badge-soft' : 'badge-ghost'" :title="e.billable ? 'Klik: in offerte' : 'Klik: factureren'" @click="toggleBillable(e.id, !e.billable)">
                  {{ e.billable ? 'Factureren' : 'In offerte' }}
                </button>
                <button class="btn btn-ghost btn-sm btn-square hover:text-error" aria-label="Verwijderen" @click="removeEntry(e.id)"><Trash2 class="size-4" /></button>
              </template>
            </div>
            <p v-if="!job.time_entries.length" class="text-base-content/50 px-4 py-10 text-center text-sm">Nog geen uren geschreven.</p>
          </template>

          <!-- Materiaal -->
          <template v-else-if="tab === 'materiaal'">
            <div v-for="m in job.materials" :key="m.id" class="flex items-center gap-3 border-t border-[var(--line)] px-4 py-3 first:border-t-0">
              <span class="doc-icon"><Package class="size-[18px]" :stroke-width="1.8" /></span>
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm font-semibold">{{ m.description }}</span>
                <span class="text-base-content/50 block text-xs">{{ amount(m.quantity) }} {{ m.unit }} · {{ m.billable ? 'factureren' : 'in offerte' }}</span>
              </span>
              <span class="text-sm font-semibold tabular-nums">{{ euro((m.unit_price ?? 0) * m.quantity) }}</span>
              <Lock v-if="m.invoiced" class="size-4 opacity-40" aria-label="Gefactureerd" />
              <button v-else class="btn btn-ghost btn-sm btn-square hover:text-error" aria-label="Verwijderen" @click="removeMaterial(m.id)"><Trash2 class="size-4" /></button>
            </div>
            <p v-if="!job.materials.length" class="text-base-content/50 px-4 py-10 text-center text-sm">Nog geen materiaal. Wat je hier boekt, gaat van de voorraad af.</p>
          </template>

          <!-- Facturen -->
          <template v-else>
            <RouterLink v-for="f in job.invoices" :key="f.id" :to="`/facturen/${f.id}`" class="flex items-center gap-3 border-t border-[var(--line)] px-4 py-3 transition-colors first:border-t-0 hover:bg-[color-mix(in_oklch,var(--color-base-content)_3%,transparent)]">
              <span class="doc-icon"><Receipt class="size-[18px]" :stroke-width="1.8" /></span>
              <span class="min-w-0 flex-1 truncate text-sm font-semibold">{{ f.number ? `Factuur ${f.number}` : 'Conceptfactuur' }}</span>
              <StatusBadge type="invoice" :status="f.status" />
              <span class="w-24 text-right text-sm font-semibold tabular-nums">{{ f.total_incl !== null ? euro(f.total_incl) : '—' }}</span>
            </RouterLink>
            <p v-if="!job.invoices.length" class="text-base-content/50 px-4 py-10 text-center text-sm">Nog geen facturen voor dit project.</p>
          </template>
        </div>

        <button v-if="!closed && state.settings.facturatie.invoicing" class="btn btn-primary mt-5 w-full sm:hidden" :disabled="!!busy" @click="makeInvoice">
          <span v-if="busy === 'invoice'" class="loading loading-spinner" /><Receipt v-else class="size-5" /> Factuur maken
        </button>
      </section>
    </div>

    <ItemPicker ref="picker" @pick="pickedItem" />

    <dialog ref="hoursDialog" class="modal modal-bottom sm:modal-middle">
      <form class="modal-box flex flex-col gap-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]" @submit.prevent="addHours">
        <h2 class="text-lg font-bold">Uren invullen<span v-if="hoursForm.line" class="text-base-content/60 block text-sm font-normal">{{ hoursForm.line.description }}</span></h2>
        <div class="grid grid-cols-4 gap-2">
          <button v-for="h in [1, 2, 4, 8]" :key="h" type="button" class="btn" :class="{ 'btn-primary': hoursForm.hours === h }" @click="hoursForm.hours = h">{{ h }} uur</button>
        </div>
        <label class="input w-full">
          <input v-model.number="hoursForm.hours" type="number" inputmode="decimal" step="0.25" min="0.25" max="24" placeholder="Aantal uren" required />
          <span class="opacity-50">uur</span>
        </label>
        <input v-model="hoursForm.work_date" type="date" class="input w-full" aria-label="Datum" required />
        <input v-model="hoursForm.note" class="input w-full" placeholder="Wat heb je gedaan? (optioneel)" />
        <label v-if="!hoursForm.line" class="flex items-center justify-between">
          <span>Factureren</span>
          <input v-model="hoursForm.billable" type="checkbox" class="toggle toggle-primary" />
        </label>
        <button class="btn btn-primary" :disabled="!hoursForm.hours || busy === 'hours'">
          <span v-if="busy === 'hours'" class="loading loading-spinner" /> Opslaan
        </button>
      </form>
      <form method="dialog" class="modal-backdrop"><button>Sluiten</button></form>
    </dialog>

    <dialog ref="taskDialog" class="modal modal-bottom sm:modal-middle">
      <form class="modal-box flex flex-col gap-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]" @submit.prevent="addTask">
        <h2 class="text-lg font-bold">Extra projecttaak</h2>
        <label class="floating-label">
          <span>Taakomschrijving</span>
          <input v-model="taskForm.description" class="input w-full" placeholder="Bijv. kozijnen aan achterzijde" />
        </label>
        <button class="btn btn-primary" :disabled="busy === 'task'">
          <span v-if="busy === 'task'" class="loading loading-spinner" /> Taak toevoegen
        </button>
      </form>
      <form method="dialog" class="modal-backdrop"><button>Sluiten</button></form>
    </dialog>

    <dialog ref="timerDialog" class="modal modal-bottom sm:modal-middle">
      <form class="modal-box flex flex-col gap-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]" @submit.prevent="startTimer">
        <h2 class="text-lg font-bold">Aan het werk</h2>
        <label class="floating-label">
          <span>Taak</span>
          <select v-model="timerForm.project_task_id" class="select w-full" required>
            <option v-for="task in job?.tasks ?? []" :key="task.id" :value="task.id">{{ task.description }}</option>
          </select>
        </label>
        <label class="floating-label">
          <span>Opmerking</span>
          <input v-model="timerForm.note" class="input w-full" placeholder="Bijv. voorkant huis, schuren" />
        </label>
        <button class="btn btn-primary" :disabled="!timerForm.project_task_id || busy === 'timer'">
          <span v-if="busy === 'timer'" class="loading loading-spinner" /> Timer starten
        </button>
      </form>
      <form method="dialog" class="modal-backdrop"><button>Sluiten</button></form>
    </dialog>

    <dialog ref="materialDialog" class="modal modal-bottom sm:modal-middle">
      <form class="modal-box flex flex-col gap-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]" @submit.prevent="addMaterial">
        <h2 class="text-lg font-bold">{{ [material.item?.brand, material.item?.name].filter(Boolean).join(' ') }}</h2>
        <label v-if="materialOrderLines.length" class="floating-label">
          <span>Orderregel</span>
          <select v-model="material.order_line_id" class="select w-full">
            <option value="">Meerwerk / niet op order</option>
            <option v-for="line in materialOrderLines" :key="line.id" :value="line.id">{{ line.description }}</option>
          </select>
        </label>
        <div class="flex items-center gap-2">
          <button type="button" class="btn btn-square" @click="material.quantity = Math.max(1, (material.quantity ?? 1) - 1)">−</button>
          <input v-model.number="material.quantity" type="number" inputmode="decimal" step="any" min="0" class="input flex-1 text-center" aria-label="Aantal" />
          <button type="button" class="btn btn-square" @click="material.quantity = (material.quantity ?? 0) + 1">+</button>
          <span class="w-12 opacity-60">{{ material.item?.unit }}</span>
        </div>
        <p v-if="material.item?.track_stock" class="text-base-content/60 text-sm">Op voorraad: {{ amount(material.item.stock_quantity) }} {{ material.item.unit }}</p>
        <label class="flex items-center justify-between">
          <span>Factureren</span>
          <input v-model="material.billable" type="checkbox" class="toggle toggle-primary" />
        </label>
        <button class="btn btn-primary" :disabled="!material.quantity || busy === 'material'">
          <span v-if="busy === 'material'" class="loading loading-spinner" /> Toevoegen
        </button>
      </form>
      <form method="dialog" class="modal-backdrop"><button>Sluiten</button></form>
    </dialog>

  </main>
</template>
