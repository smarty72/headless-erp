<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { LoaderCircle, MapPin, Plus, Play, X } from 'lucide-vue-next';
import type { Customer, JobSummary, RunningTimer } from '../lib/api';
import { tapi } from '../lib/tenant';

type Coordinates = { latitude: number; longitude: number };
type CustomerLocation = { customer: Customer; coordinates: Coordinates };

const RADIUS_METERS = 200;
const router = useRouter();
const enabled = ref(false);
const loading = ref(false);
const busy = ref(false);
const location = ref<Coordinates | null>(null);
const entries = ref<CustomerLocation[]>([]);
const jobs = ref<JobSummary[]>([]);
const timer = ref<RunningTimer | null>(null);
const geocoded = ref(0);
const totalToGeocode = ref(0);
const error = ref('');
const dismissed = ref('');
const selectedJobId = ref('');
let watchId: number | null = null;
let checking = false;
let loaded = false;
let locationRun = 0;

const nearby = computed(() => {
  if (!location.value) return null;
  return entries.value
    .map((entry) => ({ ...entry, distance: distanceMeters(location.value!, entry.coordinates) }))
    .filter((entry) => entry.distance <= RADIUS_METERS)
    .sort((a, b) => a.distance - b.distance)[0] ?? null;
});
const nearbyJobs = computed(() => jobs.value.filter((job) => job.customer.id === nearby.value?.customer.id));
const selectedJob = computed(() => nearbyJobs.value.find((job) => job.id === selectedJobId.value) ?? nearbyJobs.value[0] ?? null);
const promptKey = computed(() => nearby.value ? `${nearby.value.customer.id}:${selectedJob.value?.id ?? 'new'}` : '');
const showPrompt = computed(() => !!nearby.value && promptKey.value !== dismissed.value);

watch(promptKey, (key, previous) => {
  if (!key || (previous && key !== previous)) dismissed.value = '';
});

function addressKey(address: Customer['address']) {
  return address ? [address.street, address.postal_code, address.city].filter(Boolean).join(', ').trim() : '';
}

function hasPreciseAddress(address: Customer['address']) {
  return !!(address?.street || address?.postal_code);
}

function distanceMeters(from: Coordinates, to: Coordinates) {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const earthRadius = 6_371_000;
  const dLat = radians(to.latitude - from.latitude);
  const dLon = radians(to.longitude - from.longitude);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(radians(from.latitude)) * Math.cos(radians(to.latitude)) * Math.sin(dLon / 2) ** 2;
  return Math.round(earthRadius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

async function loadCustomerLocations(run: number) {
  loading.value = true;
  error.value = '';
  try {
    const [customers, openJobs, currentTimer] = await Promise.all([
      tapi<Customer[]>('/customers'),
      tapi<JobSummary[]>('/projects?status=open'),
      tapi<{ timer: RunningTimer | null }>('/timer'),
    ]);
    jobs.value = openJobs;
    timer.value = currentTimer.timer;
    const withAddress = customers.filter((customer) => hasPreciseAddress(customer.address));
    totalToGeocode.value = withAddress.length;
    geocoded.value = 0;
    const result: CustomerLocation[] = [];
    for (const customer of withAddress) {
      if (run !== locationRun) return;
      const coordinates = await tapi<Coordinates | null>('/assistant/geocode', {
        method: 'POST',
        json: { address: customer.address },
      });
      if (run !== locationRun) return;
      if (coordinates && Number.isFinite(coordinates.latitude) && Number.isFinite(coordinates.longitude)) {
        result.push({ customer, coordinates });
      }
      geocoded.value += 1;
    }
    if (run === locationRun) entries.value = result;
  } catch (e) {
    if (run === locationRun) error.value = (e as Error).message;
  } finally {
    if (run === locationRun) loading.value = false;
  }
}

function beginAddressCheck(run: number) {
  checking = true;
  loaded = true;
  void loadCustomerLocations(run).finally(() => {
    checking = false;
    if (enabled.value && location.value && !loaded) beginAddressCheck(locationRun);
  });
}

function enable() {
  error.value = '';
  if (!navigator.geolocation) {
    error.value = 'Deze browser ondersteunt geen locatiebepaling.';
    return;
  }
  enabled.value = true;
  const run = ++locationRun;
  watchId = navigator.geolocation.watchPosition(
    (position) => {
      if (run !== locationRun) return;
      location.value = { latitude: position.coords.latitude, longitude: position.coords.longitude };
      if (!checking && !loaded && !loading.value) {
        beginAddressCheck(run);
      }
    },
    (positionError) => {
      if (run !== locationRun) return;
      error.value = positionError.code === positionError.PERMISSION_DENIED
        ? 'Locatietoegang is geweigerd. Sta locatie toe in je browser om nabijheidsmeldingen te gebruiken.'
        : 'Je locatie kon niet worden bepaald. Probeer het opnieuw op een plek met GPS-bereik.';
      disable();
    },
    { enableHighAccuracy: true, maximumAge: 15_000, timeout: 20_000 },
  );
}

function disable() {
  if (watchId !== null) navigator.geolocation?.clearWatch(watchId);
  watchId = null;
  enabled.value = false;
  locationRun += 1;
  location.value = null;
  loading.value = false;
  dismissed.value = '';
  loaded = false;
}

async function startTask() {
  if (!selectedJob.value) return;
  busy.value = true;
  error.value = '';
  try {
    dismissed.value = promptKey.value;
    await router.push(`/projecten/${selectedJob.value.id}`);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

async function addTask() {
  if (!nearby.value) return;
  dismissed.value = promptKey.value;
  await router.push({ path: '/offertes/nieuw', query: { klant: nearby.value.customer.id } });
}

// Aan of uit zetten gebeurt in Instellingen; dit onderdeel wordt alleen getoond als het aanstaat.
onMounted(enable);
onBeforeUnmount(disable);
</script>

<template>
  <div class="nearby-widget no-print">
    <p v-if="error" class="nearby-error" role="alert">{{ error }} Zet “Klant in de buurt melden” uit onder Instellingen als je dit niet wilt.</p>
    <p v-else-if="loading" class="nearby-progress" role="status">
      <LoaderCircle class="size-4 animate-spin" />
      Adressen controleren: {{ geocoded }} / {{ totalToGeocode }}
    </p>

    <section v-if="showPrompt && nearby" class="nearby-prompt" aria-live="polite">
      <button type="button" class="nearby-dismiss" aria-label="Melding sluiten" @click="dismissed = promptKey"><X class="size-4" /></button>
      <span class="nearby-icon"><MapPin class="size-5" /></span>
      <div class="min-w-0 flex-1">
        <p class="nearby-eyebrow">Je bent vlak bij een klant</p>
        <p class="truncate font-semibold">{{ nearby.customer.name }}</p>
        <p class="truncate text-sm text-base-content/60">{{ addressKey(nearby.customer.address) }} · {{ nearby.distance }} m</p>
        <template v-if="nearbyJobs.length">
          <label v-if="nearbyJobs.length > 1" class="mt-2 block">
            <span class="sr-only">Kies opdracht</span>
            <select v-model="selectedJobId" class="select select-sm mt-1 w-full">
              <option v-for="job in nearbyJobs" :key="job.id" :value="job.id">{{ job.title }}</option>
            </select>
          </label>
          <p v-else class="mt-1 truncate text-sm">{{ nearbyJobs[0]?.title }}</p>
          <p v-if="timer" class="mt-1 text-xs text-warning">Er loopt een timer op {{ timer.project.title }}.</p>
          <button type="button" class="btn btn-primary btn-sm mt-3 w-full" :disabled="busy" @click="startTask">
            <LoaderCircle v-if="busy" class="size-4 animate-spin" />
            <ChevronRight v-else class="size-4" />
            Project openen
          </button>
        </template>
        <template v-else>
          <p class="mt-1 text-sm text-base-content/60">Er is nog geen open opdracht voor deze klant.</p>
          <button type="button" class="btn btn-primary btn-sm mt-3 w-full" @click="addTask"><Plus class="size-4" /> Opdracht toevoegen</button>
        </template>
      </div>
    </section>
    <p v-if="enabled" class="nearby-attribution">
      Locatie alleen zolang deze app open is. Adreszoekopdrachten via
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>.
    </p>
  </div>
</template>
