const jobById = computed(() => new Map((data.value?.projects ?? []).map((project) => [project.id, project])));
  if (days) await tapi(`/planning/projects/${d.id}/shift`, { method: 'POST', json: { days } });
  await tapi(`/projects/${d.id}`, { method: 'PATCH', json: { starts_on: dateOf(d.startIdx), ends_on: dateOf(d.endIdx) } });
  const all = (data.value?.blocks ?? []).map((b) => {
  (data.value?.projects ?? [])
  await tapi(`/projects/${job.id}`, { method: 'PATCH', json: { starts_on: day, ends_on: day } });
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-vue-next';
import type { Planning, PlanningBlock, PlanningJob } from '../lib/api';
import { tapi } from '../lib/tenant';
import { amount, shortDate, today } from '../lib/format';
import { state } from '../lib/session';
import Avatar from '../components/Avatar.vue';
import PageHeader from '../components/PageHeader.vue';
import ErrorAlert from '../components/ErrorAlert.vue';

// Planbord: horizontale tijdlijn met een rij per medewerker. Blokken sleep je naar een andere dag of medewerker;
// de randen maken ze langer of korter. Een medewerker kan niet twee overlappende blokken hebben.
const DAYS = 14;
const HEADER_W = 112;
const LANE_H = 30;

// Twee weken vullen de breedte; op een smal scherm blijft elke dag minstens 64px en scrolt het bord.
const dayW = ref(80);
const board = ref<HTMLElement | null>(null);
let observer: ResizeObserver | null = null;
function fit() {
  if (board.value) dayW.value = Math.max(64, Math.floor((board.value.clientWidth - HEADER_W) / DAYS));
}
// Het bord bestaat pas na het laden, dus volgen we de ref in plaats van onMounted.
watch(board, (el) => {
  observer ??= new ResizeObserver(fit);
  observer.disconnect();
  if (el) {
    observer.observe(el);
    fit();
  }
});
onBeforeUnmount(() => observer?.disconnect());

const data = ref<Planning | null>(null);
const loading = ref(true);
const error = ref('');

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parse = (s: string) => new Date(`${s}T12:00:00`);
const addDays = (d: Date, n: number) => {
  const copy = new Date(d);
  copy.setDate(copy.getDate() + n);
  return copy;
};
const mondayOf = (d: Date) => addDays(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12), -((d.getDay() + 6) % 7));
const diffDays = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / 86_400_000);

const viewStart = ref(mondayOf(new Date()));
const shift = (days: number) => (viewStart.value = addDays(viewStart.value, days));
const goToday = () => (viewStart.value = mondayOf(new Date()));
const days = computed(() => Array.from({ length: DAYS }, (_, i) => addDays(viewStart.value, i)));
const idxOf = (s: string) => diffDays(viewStart.value, parse(s));
const dateOf = (idx: number) => iso(addDays(viewStart.value, idx));
const todayIdx = computed(() => idxOf(today()));
const rangeTitle = computed(() => {
  const f = new Intl.DateTimeFormat('nl-NL', { day: 'numeric', month: 'short' });
  return `${f.format(days.value[0]!)} – ${f.format(days.value[DAYS - 1]!)}`;
});
const weekdayLabel = (d: Date) => ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'][d.getDay()]!;

async function load() {
  try {
    data.value = await tapi<Planning>('/planning');
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}
onMounted(load);

const myId = computed(() => state.session?.user.id ?? '');
type Row = { key: string; label: string; sub: string; assignee: string | null; avatar: string | null };
const rows = computed<Row[]>(() => {
  const members = [...(data.value?.members ?? [])].sort((a, b) => Number(b.user_id === myId.value) - Number(a.user_id === myId.value));
  return [
    ...members.map((m) => ({ key: m.id, label: m.name, sub: m.user_id === myId.value ? 'jij' : (m.phone ?? ''), assignee: m.id, avatar: m.avatar_url })),
    { key: 'none', label: 'Niet toegewezen', sub: 'nog te verdelen', assignee: null, avatar: null },
  ];
});
const rowKeyOf = (assignee: string | null) => assignee ?? 'none';
const assigneeOf = (key: string) => (key === 'none' ? null : key);

const jobById = computed(() => new Map((data.value?.projects ?? []).map((project) => [project.id, project])));
const colorOf = (jobId: string) => {
  let h = 0;
  for (const ch of jobId) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h} 55% 40%)`;
};

// --- Slepen -------------------------------------------------------------------------------------------------------
type Drag = {
  id: string;
  mode: 'move' | 'start' | 'end';
  x: number;
  y: number;
  startIdx: number;
  endIdx: number;
  rowKey: string;
  orig: { startIdx: number; endIdx: number; rowKey: string };
  moved: boolean;
};
const drag = ref<Drag | null>(null);
const rowEls = new Map<string, HTMLElement>();

type Shown = PlanningBlock & { startIdx: number; endIdx: number; rowKey: string; lane: number };
// Blokken zoals ze nu getoond worden: het gesleepte blok volgt de muis. Per rij krijgen overlappende blokken een eigen baan.
const shown = computed<Record<string, { blocks: Shown[]; lanes: number }>>(() => {
  const all = (data.value?.blocks ?? []).map((b) => {
    const d = drag.value?.id === b.id ? drag.value : null;
    return { ...b, startIdx: d ? d.startIdx : idxOf(b.starts_on), endIdx: d ? d.endIdx : idxOf(b.ends_on), rowKey: d ? d.rowKey : rowKeyOf(b.assignee_id) };
  });
  const result: Record<string, { blocks: Shown[]; lanes: number }> = {};
  for (const row of rows.value) {
    const inRow = all.filter((b) => b.rowKey === row.key).sort((a, b) => a.startIdx - b.startIdx || a.endIdx - b.endIdx);
    const laneEnds: number[] = [];
    const blocks = inRow.map((b) => {
      let lane = laneEnds.findIndex((end) => end < b.startIdx);
      if (lane === -1) lane = laneEnds.length;
      laneEnds[lane] = b.endIdx;
      return { ...b, lane };
    });
    result[row.key] = { blocks: blocks.filter((b) => b.endIdx >= 0 && b.startIdx < DAYS), lanes: Math.max(laneEnds.length, 1) };
  }
  return result;
});

// Belasting per medewerker per dag: de uren van een blok worden over de werkdagen van dat blok verdeeld.
// Meer dan de uren per werkdag (Instellingen) = overbelast, dan kleurt de dag rood.
const overloaded = computed<Record<string, { idx: number; hours: number }[]>>(() => {
  const result: Record<string, { idx: number; hours: number }[]> = {};
  for (const row of rows.value) {
    if (row.key === 'none') continue;
    const perDay = new Map<number, number>();
    for (const b of shown.value[row.key]?.blocks ?? []) {
      const span = Array.from({ length: b.endIdx - b.startIdx + 1 }, (_, i) => b.startIdx + i);
      const weekdays = span.filter((i) => ![0, 6].includes(addDays(viewStart.value, i).getDay()));
      const counted = weekdays.length ? weekdays : span;
      for (const i of counted) perDay.set(i, (perDay.get(i) ?? 0) + b.hours / counted.length);
    }
    result[row.key] = [...perDay.entries()]
      .filter(([i, h]) => i >= 0 && i < DAYS && h > hoursPerDay.value + 0.001)
      .map(([idx, hours]) => ({ idx, hours: Math.round(hours * 100) / 100 }));
  }
  return result;
});

function rowAt(clientY: number): string | null {
  for (const [key, el] of rowEls) {
    const r = el.getBoundingClientRect();
    if (clientY >= r.top && clientY <= r.bottom) return key;
  }
  return null;
}

function down(e: PointerEvent, b: Shown, mode: Drag['mode']) {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  drag.value = {
    id: b.id, mode, x: e.clientX, y: e.clientY, startIdx: b.startIdx, endIdx: b.endIdx, rowKey: b.rowKey, moved: false,
    orig: { startIdx: b.startIdx, endIdx: b.endIdx, rowKey: b.rowKey },
  };
  e.stopPropagation();
}
function move(e: PointerEvent) {
  const d = drag.value;
  if (!d) return;
  const delta = Math.round((e.clientX - d.x) / dayW.value);
  if (Math.abs(e.clientX - d.x) > 4 || Math.abs(e.clientY - d.y) > 4) d.moved = true;
  if (d.mode === 'move') {
    d.startIdx = d.orig.startIdx + delta;
    d.endIdx = d.orig.endIdx + delta;
    d.rowKey = rowAt(e.clientY) ?? d.rowKey;
  } else if (d.mode === 'start') {
    d.startIdx = Math.min(d.orig.endIdx, d.orig.startIdx + delta);
  } else {
    d.endIdx = Math.max(d.orig.startIdx, d.orig.endIdx + delta);
  }
}
const saving = ref(false);
async function up() {
  const d = drag.value;
  if (!d) return;
  const block = data.value?.blocks.find((b) => b.id === d.id);
  if (!d.moved || !block) {
    drag.value = null;
    if (block) openEdit(block);
    return;
  }
  const patch = { assignee_id: assigneeOf(d.rowKey), starts_on: dateOf(d.startIdx), ends_on: dateOf(d.endIdx) };
  drag.value = null;
  await patchBlock(block, patch);
}
async function patchBlock(block: PlanningBlock, patch: Partial<Pick<PlanningBlock, 'assignee_id' | 'starts_on' | 'ends_on' | 'hours' | 'note'>>) {
  saving.value = true;
  error.value = '';
  const before = { ...block };
  Object.assign(block, patch); // meteen zichtbaar; terugdraaien als de server het weigert
  try {
    Object.assign(block, await tapi<PlanningBlock>(`/planning/blocks/${block.id}`, { method: 'PATCH', json: patch }));
  } catch (e) {
    Object.assign(block, before);
    error.value = (e as Error).message;
  } finally {
    saving.value = false;
  }
}

// --- Opdrachten bovenin: periode van de hele opdracht ------------------------------------------------------------
// Een opdracht-balk verslepen schuift de opdracht en al haar blokken mee; aan de randen pas je alleen de periode aan.
type JobDrag = { id: string; mode: 'move' | 'start' | 'end'; x: number; startIdx: number; endIdx: number; orig: { startIdx: number; endIdx: number }; moved: boolean };
const jobDrag = ref<JobDrag | null>(null);
const jobRows = computed(() =>
  (data.value?.projects ?? [])
    .map((job) => {
      const d = jobDrag.value?.id === job.id ? jobDrag.value : null;
      const has = !!job.starts_on;
      const startIdx = d ? d.startIdx : has ? idxOf(job.starts_on!) : 0;
      const endIdx = d ? d.endIdx : has ? idxOf(job.ends_on && job.ends_on >= job.starts_on! ? job.ends_on : job.starts_on!) : 0;
      return { job, has, startIdx, endIdx };
    })
    .filter((r) => !r.has || (r.endIdx >= 0 && r.startIdx < DAYS)),
);
function jobDown(e: PointerEvent, r: { job: PlanningJob; startIdx: number; endIdx: number }, mode: JobDrag['mode']) {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  jobDrag.value = { id: r.job.id, mode, x: e.clientX, startIdx: r.startIdx, endIdx: r.endIdx, orig: { startIdx: r.startIdx, endIdx: r.endIdx }, moved: false };
  e.stopPropagation();
}
function jobMove(e: PointerEvent) {
  const d = jobDrag.value;
  if (!d) return;
  const delta = Math.round((e.clientX - d.x) / dayW.value);
  if (Math.abs(e.clientX - d.x) > 4) d.moved = true;
  if (d.mode === 'move') {
    d.startIdx = d.orig.startIdx + delta;
    d.endIdx = d.orig.endIdx + delta;
  } else if (d.mode === 'start') {
    d.startIdx = Math.min(d.orig.endIdx, d.orig.startIdx + delta);
  } else {
    d.endIdx = Math.max(d.orig.startIdx, d.orig.endIdx + delta);
  }
}
async function jobUp() {
  const d = jobDrag.value;
  if (!d) return;
  jobDrag.value = null;
  if (!d.moved) return;
  saving.value = true;
  error.value = '';
  try {
    if (d.mode === 'move') {
      const days = d.startIdx - d.orig.startIdx;
      if (days) await tapi(`/planning/jobs/${d.id}/shift`, { method: 'POST', json: { days } });
    } else {
      await tapi(`/projects/${d.id}`, { method: 'PATCH', json: { starts_on: dateOf(d.startIdx), ends_on: dateOf(d.endIdx) } });
    }
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    saving.value = false;
    await load();
  }
}
// Een opdracht zonder datum: klik op een dag om hem daar te laten beginnen.
async function planJobAt(e: MouseEvent, job: PlanningJob) {
  const left = (e.currentTarget as HTMLElement).getBoundingClientRect().left;
  const day = dateOf(Math.max(0, Math.min(DAYS - 1, Math.floor((e.clientX - left) / dayW.value))));
  error.value = '';
  try {
    await tapi(`/projects/${job.id}`, { method: 'PATCH', json: { starts_on: day, ends_on: day } });
    await load();
  } catch (err) {
    error.value = (err as Error).message;
  }
}
const fmtShort = (s: string) => new Intl.DateTimeFormat('nl-NL', { day: 'numeric', month: 'short' }).format(parse(s));
const blocksFor = (projectId: string, taskId: string | null) =>
  (data.value?.blocks ?? []).filter((block) => block.project_id === projectId && block.project_task_id === taskId)
    .sort((a, b) => a.starts_on.localeCompare(b.starts_on));
const memberName = (id: string | null) => (id ? (data.value?.members.find((m) => m.id === id)?.name ?? '?') : 'niet toegewezen');
const period = (b: { starts_on: string; ends_on: string }) => (b.starts_on === b.ends_on ? fmtShort(b.starts_on) : `${fmtShort(b.starts_on)} – ${fmtShort(b.ends_on)}`);

const plannedByTask = computed(() => {
  const map = new Map<string, number>();
  for (const block of data.value?.blocks ?? []) {
    if (block.project_task_id) map.set(block.project_task_id, (map.get(block.project_task_id) ?? 0) + block.hours);
  }
  return map;
});
const plannedByProject = computed(() => {
  const map = new Map<string, number>();
  for (const block of data.value?.blocks ?? []) map.set(block.project_id, (map.get(block.project_id) ?? 0) + block.hours);
  return map;
});
const hoursPerDay = computed(() => state.settings.planning.hours_per_day);
const labourLines = (project: PlanningJob) => project.tasks.filter((task) => task.kind === 'arbeid');

async function setTaskDone(project: PlanningJob, taskId: string, done: boolean) {
  const task = project.tasks.find((candidate) => candidate.id === taskId);
  if (!task) return;
  const previous = task.done;
  task.done = done;
  try {
    await tapi(`/projects/${project.id}/tasks/${taskId}`, { method: 'PATCH', json: { done } });
  } catch (e) {
    task.done = previous;
    error.value = (e as Error).message;
  }
}

async function addBlock(project: PlanningJob, taskId: string | null, remaining: number | null) {
  const start = todayIdx.value >= 0 && todayIdx.value < DAYS ? today() : dateOf(0);
  const hours = remaining !== null && remaining > 0 ? Math.min(remaining, hoursPerDay.value) : hoursPerDay.value;
  error.value = '';
  try {
    const block = await tapi<PlanningBlock>('/planning/blocks', {
      method: 'POST',
      json: { project_id: project.id, project_task_id: taskId ?? undefined, starts_on: start, hours },
    });
    data.value?.blocks.push(block);
  } catch (e) {
    error.value = (e as Error).message;
  }
}

// --- Blok bewerken ----------------------------------------------------------------------------------------------
const dialog = ref<HTMLDialogElement | null>(null);
const edit = reactive({ block: null as PlanningBlock | null, assignee: '', starts_on: '', ends_on: '', hours: null as number | null, note: '' });
function openEdit(b: PlanningBlock) {
  Object.assign(edit, { block: b, assignee: b.assignee_id ?? '', starts_on: b.starts_on, ends_on: b.ends_on, hours: b.hours, note: b.note ?? '' });
  dialog.value?.showModal();
}
async function saveEdit() {
  if (!edit.block || !edit.hours) return;
  await patchBlock(edit.block, {
    assignee_id: edit.assignee || null, starts_on: edit.starts_on, ends_on: edit.ends_on < edit.starts_on ? edit.starts_on : edit.ends_on,
    hours: edit.hours, note: edit.note.trim() || null,
  });
  if (!error.value) dialog.value?.close();
}
async function removeBlock() {
  if (!edit.block) return;
  try {
    await tapi(`/planning/blocks/${edit.block.id}`, { method: 'DELETE' });
    if (data.value) data.value.blocks = data.value.blocks.filter((b) => b.id !== edit.block!.id);
    dialog.value?.close();
  } catch (e) {
    error.value = (e as Error).message;
  }
}

const gridStyle = computed(() => ({
  width: `${DAYS * dayW.value}px`,
  backgroundImage: `linear-gradient(to right, oklch(90% 0.01 70) 1px, transparent 1px), repeating-linear-gradient(to right, transparent 0, transparent ${5 * dayW.value}px, oklch(96% 0.01 70) ${5 * dayW.value}px, oklch(96% 0.01 70) ${7 * dayW.value}px)`,
  backgroundSize: `${dayW.value}px 100%, ${7 * dayW.value}px 100%`,
}));
const blockLabel = (b: PlanningBlock) => {
  const project = jobById.value.get(b.project_id);
  const task = project?.tasks.find((candidate) => candidate.id === b.project_task_id);
  return { title: project ? `${task ? `${task.description} · ` : ''}${project.title}` : 'Project', sub: project?.customer.name ?? '' };
};
</script>

<template>
  <main class="mx-auto flex min-h-dvh max-w-[110rem] flex-col px-4 pt-4 pb-10 sm:px-6 sm:pt-8">
    <PageHeader title="Planning" subtitle="Sleep blokken naar een andere dag of medewerker; trek aan de rand om te verlengen. Rood = meer uren dan een werkdag" />
    <ErrorAlert :message="error" />

    <div class="mb-3 flex items-center gap-2">
      <button class="btn btn-ghost btn-circle btn-sm" aria-label="Vorige week" @click="shift(-7)"><ChevronLeft class="size-5" /></button>
      <h2 class="flex-1 text-center font-semibold">{{ rangeTitle }}</h2>
      <button class="btn btn-ghost btn-circle btn-sm" aria-label="Volgende week" @click="shift(7)"><ChevronRight class="size-5" /></button>
      <button class="btn btn-soft btn-sm" @click="goToday">Vandaag</button>
    </div>

    <div v-if="loading" class="py-12 text-center"><span class="loading loading-spinner" /></div>

    <section v-else ref="board" class="bg-base-100 rounded-box overflow-x-auto shadow-sm" :class="{ 'opacity-70': saving }">
      <div :style="{ width: `${HEADER_W + DAYS * dayW}px` }">
        <!-- dagen -->
        <div class="border-base-200 flex border-b">
          <div class="bg-base-100 sticky left-0 z-20 shrink-0" :style="{ width: `${HEADER_W}px` }" />
          <div class="flex" :style="{ width: `${DAYS * dayW}px` }">
            <div
              v-for="(d, i) in days"
              :key="i"
              class="text-base-content/60 shrink-0 py-1 text-center text-[11px] leading-tight"
              :class="{ 'bg-base-200/60': d.getDay() === 0 || d.getDay() === 6, 'text-primary font-semibold': i === todayIdx }"
              :style="{ width: `${dayW}px` }"
            >
              {{ weekdayLabel(d) }}<br /><span class="text-sm">{{ d.getDate() }}</span><span v-if="d.getDate() === 1" class="block text-[10px] uppercase">{{ new Intl.DateTimeFormat('nl-NL', { month: 'short' }).format(d) }}</span>
            </div>
          </div>
        </div>

        <!-- opdrachten -->
        <div class="bg-base-200/60 border-base-200 text-base-content/60 sticky left-0 border-b px-2 py-1 text-[11px] font-semibold tracking-wide uppercase">Opdrachten</div>
        <div v-for="r in jobRows" :key="r.job.id" class="border-base-200 flex border-b">
          <div class="bg-base-100 border-base-200 sticky left-0 z-20 shrink-0 border-r px-2 py-1.5" :style="{ width: `${HEADER_W}px` }">
            <RouterLink :to="`/projecten/${r.job.id}`" class="block truncate text-sm font-medium">{{ r.job.title }}</RouterLink>
            <p class="text-base-content/50 truncate text-xs">{{ r.job.customer.name }}</p>
          </div>
          <div class="relative" :class="{ 'cursor-copy': !r.has }" :style="{ ...gridStyle, height: '40px' }" @click="!r.has && planJobAt($event, r.job)">
            <div v-if="todayIdx >= 0 && todayIdx < DAYS" class="bg-primary/60 pointer-events-none absolute inset-y-0 z-10 w-0.5" :style="{ left: `${todayIdx * dayW + dayW / 2}px` }" />
            <div
              v-if="r.has"
              role="button"
              tabindex="0"
              class="absolute z-10 flex touch-none items-center overflow-hidden rounded-md text-white shadow-sm select-none"
              :class="jobDrag?.id === r.job.id ? 'cursor-grabbing opacity-90 shadow-lg' : 'cursor-grab'"
              :style="{ left: `${r.startIdx * dayW + 1}px`, width: `${(r.endIdx - r.startIdx + 1) * dayW - 2}px`, top: '5px', height: '30px', backgroundColor: colorOf(r.job.id) }"
              :title="`${r.job.title}: ${fmtShort(dateOf(r.startIdx))} – ${fmtShort(dateOf(r.endIdx))}`"
              @pointerdown="jobDown($event, r, 'move')"
              @pointermove="jobMove"
              @pointerup="jobUp"
              @pointercancel="jobDrag = null"
            >
              <span class="absolute inset-y-0 left-0 w-2 cursor-ew-resize" aria-hidden="true" @pointerdown="jobDown($event, r, 'start')" @pointermove="jobMove" @pointerup="jobUp" />
              <span class="pointer-events-none truncate px-2.5 text-xs leading-tight">
                <span class="font-semibold">{{ fmtShort(dateOf(r.startIdx)) }}<template v-if="r.endIdx !== r.startIdx"> – {{ fmtShort(dateOf(r.endIdx)) }}</template></span>
                <span class="opacity-80"> · {{ amount(plannedByProject.get(r.job.id) ?? 0) }} u ingepland</span>
              </span>
              <span class="absolute inset-y-0 right-0 w-2 cursor-ew-resize" aria-hidden="true" @pointerdown="jobDown($event, r, 'end')" @pointermove="jobMove" @pointerup="jobUp" />
            </div>
            <span v-else class="text-base-content/40 pointer-events-none absolute inset-0 grid place-items-center text-xs">Klik op een dag om in te plannen</span>
          </div>
        </div>
        <div v-if="!jobRows.length" class="text-base-content/50 border-base-200 border-b px-3 py-3 text-sm">Geen open opdrachten in deze periode.</div>

        <!-- medewerkers -->
        <div class="bg-base-200/60 border-base-200 text-base-content/60 sticky left-0 border-b px-2 py-1 text-[11px] font-semibold tracking-wide uppercase">Medewerkers</div>
        <div v-for="row in rows" :key="row.key" class="border-base-200 flex border-b last:border-b-0">
          <div class="bg-base-100 border-base-200 sticky left-0 z-20 shrink-0 border-r px-2 py-2" :style="{ width: `${HEADER_W}px` }">
            <div class="flex items-center gap-2">
              <Avatar v-if="row.assignee" :name="row.label" :src="row.avatar" size="sm" />
              <div class="min-w-0">
                <p class="truncate text-sm font-medium">{{ row.label }}</p>
                <p class="text-base-content/50 truncate text-xs">{{ row.sub }}</p>
              </div>
            </div>
          </div>
          <div
            :ref="(el) => { if (el) rowEls.set(row.key, el as HTMLElement); else rowEls.delete(row.key); }"
            class="relative"
            :style="{ ...gridStyle, height: `${(shown[row.key]?.lanes ?? 1) * LANE_H + 8}px` }"
          >
            <div
              v-for="o in overloaded[row.key] ?? []"
              :key="o.idx"
              class="bg-error/25 pointer-events-none absolute inset-y-0 flex items-end justify-end px-0.5"
              :style="{ left: `${o.idx * dayW}px`, width: `${dayW}px` }"
              :title="`${amount(o.hours)} uur op één dag; ${amount(hoursPerDay)} is het maximum`"
            >
              <span class="text-error text-[10px] font-semibold">{{ amount(o.hours) }}u</span>
            </div>
            <div v-if="todayIdx >= 0 && todayIdx < DAYS" class="bg-primary/60 pointer-events-none absolute inset-y-0 z-10 w-0.5" :style="{ left: `${todayIdx * dayW + dayW / 2}px` }" />
            <div
              v-for="b in shown[row.key]?.blocks ?? []"
              :key="b.id"
              role="button"
              tabindex="0"
              class="absolute z-10 flex touch-none items-center overflow-hidden rounded-md text-white shadow-sm select-none"
              :class="drag?.id === b.id ? 'cursor-grabbing opacity-90 shadow-lg' : 'cursor-grab'"
              :style="{
                left: `${b.startIdx * dayW + 1}px`,
                width: `${(b.endIdx - b.startIdx + 1) * dayW - 2}px`,
                top: `${b.lane * LANE_H + 4}px`,
                height: `${LANE_H - 3}px`,
                backgroundColor: colorOf(b.project_id),
              }"
              :title="`${blockLabel(b).title} · ${blockLabel(b).sub} · ${amount(b.hours)} uur`"
              @pointerdown="down($event, b, 'move')"
              @pointermove="move"
              @pointerup="up"
              @pointercancel="drag = null"
              @keydown.enter="openEdit(b)"
            >
              <span class="absolute inset-y-0 left-0 w-2 cursor-ew-resize" aria-hidden="true" @pointerdown="down($event, b, 'start')" @pointermove="move" @pointerup="up" />
              <span class="pointer-events-none truncate px-2.5 text-xs leading-tight">
                <span class="font-semibold">{{ blockLabel(b).title }}</span>
                <span class="opacity-80"> · {{ amount(b.hours) }} u</span>
              </span>
              <span class="absolute inset-y-0 right-0 w-2 cursor-ew-resize" aria-hidden="true" @pointerdown="down($event, b, 'end')" @pointermove="move" @pointerup="up" />
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- Te plannen -->
    <section v-if="!loading && data" class="mt-6">
      <h2 class="mb-1 font-semibold">Te plannen</h2>
      <p class="text-base-content/60 mb-3 text-sm">Een regel kun je over meerdere blokken verdelen, bijvoorbeeld 16 uur grasmaaien als 2 dagen van 8 uur. Een nieuw blok komt bij “Niet toegewezen”; sleep het naar iemand.</p>
      <ul v-if="data.projects.length" class="flex flex-col gap-3">
        <li v-for="job in data.projects" :key="job.id" class="bg-base-100 rounded-box p-3 shadow-sm">
          <div class="flex items-center gap-2">
            <span class="size-3 shrink-0 rounded-sm" :style="{ backgroundColor: colorOf(job.id) }" />
            <RouterLink :to="`/projecten/${job.id}`" class="min-w-0 flex-1 truncate font-medium">{{ job.title }} <span class="text-base-content/60 font-normal">· {{ job.customer.name }}</span></RouterLink>
            <span class="text-base-content/60 text-xs">{{ job.starts_on ? period({ starts_on: job.starts_on, ends_on: job.ends_on ?? job.starts_on }) : 'geen datum' }} · {{ amount(plannedByProject.get(job.id) ?? 0) }} u ingepland</span>
          </div>
          <ul class="divide-base-200 mt-2 divide-y">
            <li v-for="line in labourLines(job)" :key="line.id" class="flex items-center gap-2 py-2">
              <input type="checkbox" class="checkbox checkbox-primary checkbox-sm" :checked="line.done" :aria-label="`${line.done ? 'Heropen' : 'Rond af'}: ${line.description}`" @change="setTaskDone(job, line.id, ($event.target as HTMLInputElement).checked)" />
              <span class="min-w-0 flex-1" :class="{ 'text-base-content/50 line-through': line.done }">
                <span class="block truncate text-sm">{{ line.description }}</span>
                <span class="text-xs" :class="(plannedByTask.get(line.id) ?? 0) > line.budget_quantity ? 'text-error font-semibold' : 'text-base-content/60'">
                  {{ amount(plannedByTask.get(line.id) ?? 0) }} van {{ amount(line.budget_quantity) }} {{ line.unit }} ingepland<template v-if="(plannedByTask.get(line.id) ?? 0) < line.budget_quantity"> · nog {{ amount(line.budget_quantity - (plannedByTask.get(line.id) ?? 0)) }}</template>
                </span>
                <span v-if="blocksFor(job.id, line.id).length" class="mt-1 flex flex-wrap gap-1">
                  <button v-for="b in blocksFor(job.id, line.id)" :key="b.id" class="badge badge-soft badge-primary h-auto py-1 text-xs" @click="openEdit(b)">
                    {{ period(b) }} · {{ amount(b.hours) }} u · {{ memberName(b.assignee_id) }}
                  </button>
                </span>
              </span>
              <button class="btn btn-soft btn-sm" :disabled="line.done" @click="addBlock(job, line.id, line.budget_quantity - (plannedByTask.get(line.id) ?? 0))"><Plus class="size-4" /> Blok</button>
            </li>
            <li v-if="!labourLines(job).length" class="flex items-center gap-2 py-2">
              <span class="text-base-content/60 min-w-0 flex-1 text-sm">Geen begrote uren; plan een periode.</span>
              <button class="btn btn-soft btn-sm" @click="addBlock(job, null, null)"><Plus class="size-4" /> Blok</button>
            </li>
            <li v-if="blocksFor(job.id, null).length" class="flex flex-wrap items-center gap-1 py-2">
              <span class="text-base-content/60 mr-1 text-xs">Zonder regel:</span>
              <button v-for="b in blocksFor(job.id, null)" :key="b.id" class="badge badge-soft badge-primary h-auto py-1 text-xs" @click="openEdit(b)">
                {{ period(b) }} · {{ amount(b.hours) }} u · {{ memberName(b.assignee_id) }}
              </button>
            </li>
          </ul>
        </li>
      </ul>
      <p v-else class="text-base-content/50 text-sm">Er zijn geen open opdrachten.</p>
    </section>

    <dialog ref="dialog" class="modal modal-bottom sm:modal-middle">
      <form class="modal-box flex flex-col gap-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]" @submit.prevent="saveEdit">
        <h2 class="text-lg font-bold">
          {{ edit.block ? blockLabel(edit.block).title : 'Blok' }}
          <span class="text-base-content/60 block text-sm font-normal">{{ edit.block ? blockLabel(edit.block).sub : '' }}</span>
        </h2>
        <label class="floating-label">
          <span>Medewerker</span>
          <select v-model="edit.assignee" class="select w-full">
            <option value="">Niet toegewezen</option>
            <option v-for="m in data?.members ?? []" :key="m.id" :value="m.id">{{ m.name }}{{ m.user_id === myId ? ' (jij)' : '' }}</option>
          </select>
        </label>
        <div class="grid grid-cols-2 gap-3">
          <label class="floating-label"><span>Start</span><input v-model="edit.starts_on" type="date" class="input w-full" required /></label>
          <label class="floating-label"><span>Einde</span><input v-model="edit.ends_on" type="date" :min="edit.starts_on" class="input w-full" required /></label>
        </div>
        <label class="floating-label">
          <span>Uren in dit blok</span>
          <input v-model.number="edit.hours" type="number" inputmode="decimal" step="0.25" min="0.25" class="input w-full" required />
        </label>
        <label class="floating-label">
          <span>Notitie</span>
          <input v-model="edit.note" class="input w-full" placeholder="Notitie" />
        </label>
        <div class="flex gap-2">
          <button type="button" class="btn btn-ghost text-error" @click="removeBlock"><Trash2 class="size-4" /> Verwijderen</button>
          <button class="btn btn-primary flex-1" :disabled="saving || !edit.hours">
            <span v-if="saving" class="loading loading-spinner" /> Opslaan
          </button>
        </div>
        <p v-if="edit.block" class="text-base-content/50 text-xs">Van {{ shortDate(edit.block.starts_on) }} tot {{ shortDate(edit.block.ends_on) }}.</p>
      </form>
      <form method="dialog" class="modal-backdrop"><button>Sluiten</button></form>
    </dialog>
  </main>
</template>
