<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Check, LoaderCircle, Mic, MicOff, RotateCcw, Sparkles, Volume2, X } from 'lucide-vue-next';
import type { Customer, Item, ItemKind } from '../lib/api';
import { euro, lineTotals } from '../lib/format';
import { tapi } from '../lib/tenant';
import { VOICE_EVENT } from '../lib/ui';

type VoicePlan = {
  action: 'create_customer' | 'create_job' | 'create_quote' | 'create_item' | 'create_supplier' | 'create_purchase_order' | 'start_timer' | 'unknown';
  question: string | null;
  customer_id: string | null;
  customer_name: string | null;
  supplier_id: string | null;
  supplier_name: string | null;
  supplier: {
    name: string | null;
    contact_name: string | null;
    email: string | null;
    phone: string | null;
    street: string | null;
    postal_code: string | null;
    city: string | null;
    payment_days: number | null;
  };
  customer: {
    kind: Customer['kind'];
    name: string | null;
    email: string | null;
    phone: string | null;
    vat_number: string | null;
    street: string | null;
    postal_code: string | null;
    city: string | null;
  };
  item: {
    kind: ItemKind;
    name: string | null;
    brand: string | null;
    sku: string | null;
    unit: string | null;
    purchase_price: number | null;
    sale_price: number | null;
    vat_rate: 0 | 9 | 21;
    track_stock: boolean;
    min_stock: number | null;
  };
  job_id: string | null;
  job_name: string | null;
  job_title: string | null;
  starts_on: string | null;
  quote_title: string | null;
  quote_notes: string | null;
  lines: { item_id: string | null; description: string; quantity: number; unit: string; unit_price: number; vat_rate: 0 | 9 | 21 }[];
};

type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { results: { [index: number]: { transcript: string }; length: number }[] }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};

// hidden: wel naar de assistant gestuurd, maar niet in de chat getoond (bijv. "artikel is aangemaakt").
type Turn = { role: 'user' | 'assistant'; text: string; hidden?: boolean };
type Phase = 'idle' | 'speaking' | 'listening' | 'thinking' | 'saving';

const GREETING = 'Hoi, wat kan ik voor je regelen?';
const MAX_EMPTY_LISTENS = 3;
// Hoe lang het stil moet zijn voordat de assistant antwoordt. De browser zelf kapt al na ~1 seconde af, dus
// we luisteren door en bepalen de pauze zelf.
const SILENCE_MS = 2200;

const router = useRouter();
const open = ref(false);
const dialog = ref<HTMLDialogElement | null>(null);
const plan = ref<VoicePlan | null>(null);
const phase = ref<Phase>('idle');
const interim = ref('');
const log = ref<Turn[]>([]);
const visibleLog = computed(() => log.value.filter((turn) => !turn.hidden));
// Offerte of inkooporder die even wacht omdat er eerst een artikel moet worden aangemaakt.
const parked = ref<VoicePlan | null>(null);
const error = ref('');
const speakBack = ref(true);
let recognition: Recognition | null = null;
// Elke start/sluit/reset verhoogt dit; lopende beurten van een oud gesprek stoppen dan vanzelf.
let session = 0;
let emptyListens = 0;
let silenceTimer: ReturnType<typeof setTimeout> | undefined;

const logEl = ref<HTMLUListElement | null>(null);
// Chat meescrollen naar het nieuwste bericht.
watch(() => log.value.length, async () => {
  await nextTick();
  logEl.value?.scrollTo({ top: logEl.value.scrollHeight, behavior: 'smooth' });
});

watch(open, (value) => {
  if (value) dialog.value?.showModal();
  else if (dialog.value?.open) dialog.value.close();
});

const actionLabel = computed(() => {
  switch (plan.value?.action) {
    case 'create_customer': return 'Nieuwe klant aanmaken';
    case 'create_job': return 'Nieuwe offerte/order opstellen';
    case 'create_quote': return 'Conceptofferte aanmaken';
    case 'create_item': return 'Nieuw artikel in de catalogus';
    case 'create_supplier': return 'Nieuwe leverancier aanmaken';
    case 'create_purchase_order': return 'Concept-inkooporder aanmaken';
    case 'start_timer': return 'Timer starten';
    default: return '';
  }
});
const confirmLabel = computed(() => {
  if (plan.value?.action === 'create_item' && parked.value) {
    return parked.value.action === 'create_quote' ? 'Aanmaken en toevoegen aan offerte' : 'Aanmaken en toevoegen aan inkooporder';
  }
  return 'Bevestigen en uitvoeren';
});
const quoteTotal = computed(() => lineTotals(plan.value?.lines ?? []).total_incl);
const canConfirm = computed(() => {
  const p = plan.value;
  if (!p || p.question || p.action === 'unknown') return false;
  if (p.action === 'create_customer') return !!p.customer.name;
  if (p.action === 'create_job') return !!p.customer_id && !!p.job_title;
  if (p.action === 'create_quote') return !!p.customer_id && p.lines.length > 0;
  if (p.action === 'create_item') return !!p.item.name && !!p.item.unit && p.item.sale_price !== null;
  if (p.action === 'create_supplier') return !!p.supplier.name;
  if (p.action === 'create_purchase_order') return !!p.supplier_id && p.lines.length > 0 && p.lines.every((line) => line.item_id && line.unit_price > 0);
  return p.action === 'start_timer' && !!p.job_id;
});
const statusText = computed(() => {
  switch (phase.value) {
    case 'speaking': return 'Ik praat… tik om me te onderbreken';
    case 'listening': return interim.value.trim() ? 'Ik luister… tik om te versturen' : 'Ik luister…';
    case 'thinking': return 'Even denken… tik om te onderbreken';
    case 'saving': return 'Opslaan…';
    default: return 'Tik op de microfoon om verder te praten';
  }
});

// ---------- Stem uit (ElevenLabs via de API, anders de browser) ----------

const speaking = computed(() => phase.value === 'speaking');
const voices = ref<SpeechSynthesisVoice[]>([]);
const voiceName = ref(localStorage.getItem('assistant-voice') ?? '');

// Neurale stemmen ("Natural"/"Online" in Edge, "Google" in Chrome/Android) klinken veel natuurlijker dan de standaard-stemmen.
function voiceScore(voice: SpeechSynthesisVoice) {
  const name = voice.name.toLowerCase();
  let score = voice.lang.toLowerCase().replace('_', '-') === 'nl-nl' ? 2 : 0;
  if (name.includes('natural') || name.includes('neural')) score += 10;
  if (name.includes('online')) score += 5;
  if (name.includes('google')) score += 4;
  if (!voice.localService) score += 1;
  return score;
}

function loadVoices() {
  voices.value = window.speechSynthesis.getVoices()
    .filter((voice) => voice.lang.toLowerCase().startsWith('nl'))
    .sort((a, b) => voiceScore(b) - voiceScore(a));
}

function pickVoice() {
  return voices.value.find((voice) => voice.name === voiceName.value) ?? voices.value[0] ?? null;
}

function saveVoice() {
  localStorage.setItem('assistant-voice', voiceName.value);
}

if ('speechSynthesis' in window) {
  loadVoices();
  window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
}

type CloudVoice = { id: string; name: string; description: string | null };
type SpeechInfo = { enabled: boolean; default_voice_id: string | null; voices: CloudVoice[] };

const cloudVoices = ref<CloudVoice[]>([]);
const cloudVoiceId = ref(localStorage.getItem('assistant-cloud-voice') ?? '');
const cloudEnabled = ref(false);
let speechInfo: Promise<SpeechInfo> | null = null;
let audio: HTMLAudioElement | null = null;
let speakToken = 0;

// Eenmalig opvragen of ElevenLabs aan staat en welke stemmen het account heeft.
function loadSpeechInfo() {
  speechInfo ??= tapi<SpeechInfo>('/assistant/speech').then(
    (info) => {
      cloudEnabled.value = info.enabled;
      cloudVoices.value = info.voices;
      if (!info.voices.some((voice) => voice.id === cloudVoiceId.value)) cloudVoiceId.value = '';
      return info;
    },
    () => ({ enabled: false, default_voice_id: null, voices: [] }),
  );
  return speechInfo;
}

function saveCloudVoice() {
  localStorage.setItem('assistant-cloud-voice', cloudVoiceId.value);
}

// Resolvet als er is uitgesproken (of meteen als voorlezen uit staat). Na stopSpeaking() resolvet het niet meer.
function speak(text: string): Promise<void> {
  return new Promise((resolve) => {
    if (!speakBack.value) {
      resolve();
      return;
    }
    const token = ++speakToken;
    void loadSpeechInfo().then(async ({ enabled }) => {
      if (token !== speakToken) return;
      if (enabled && (await speakCloud(text, token, resolve))) return;
      if (token === speakToken) speakBrowser(text, resolve);
    });
  });
}

async function speakCloud(text: string, token: number, onDone: () => void) {
  try {
    const blob = await tapi<Blob>('/assistant/speak', { method: 'POST', json: { text, ...(cloudVoiceId.value ? { voice_id: cloudVoiceId.value } : {}) }, blob: true });
    if (token !== speakToken) return true;
    const url = URL.createObjectURL(blob);
    const player = new Audio(url);
    audio = player;
    const finish = () => { URL.revokeObjectURL(url); if (token === speakToken) onDone(); };
    player.onended = finish;
    player.onerror = finish;
    await player.play();
    return true;
  } catch {
    return false;
  }
}

function speakBrowser(text: string, onDone: () => void) {
  if (!('speechSynthesis' in window)) {
    onDone();
    return;
  }
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'nl-NL';
  utterance.voice = pickVoice();
  utterance.rate = 1.05;
  utterance.onend = utterance.onerror = () => onDone();
  window.speechSynthesis.speak(utterance);
}

function stopSpeaking() {
  speakToken++;
  audio?.pause();
  audio = null;
  window.speechSynthesis?.cancel();
}

// ---------- Gesprek ----------

async function say(text: string, mySession: number) {
  log.value.push({ role: 'assistant', text });
  phase.value = 'speaking';
  await speak(text);
  return mySession === session;
}

function getRecognitionClass() {
  const speechWindow = window as Window & {
    SpeechRecognition?: new () => Recognition;
    webkitSpeechRecognition?: new () => Recognition;
  };
  return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
}

// Eén luisterbeurt: de browser stopt zelf bij een pauze, dan gaat wat is gezegd naar de assistant.
function listen(mySession: number) {
  const SpeechRecognition = getRecognitionClass();
  if (!SpeechRecognition) {
    error.value = 'Spraakherkenning is niet beschikbaar in deze browser. Gebruik Chrome of Edge.';
    phase.value = 'idle';
    return;
  }

  recognition?.abort();
  const rec = new SpeechRecognition();
  recognition = rec;
  rec.lang = 'nl-NL';
  rec.continuous = true;
  rec.interimResults = true;
  interim.value = '';
  rec.onresult = (event) => {
    interim.value = Array.from({ length: event.results.length }, (_, i) => event.results[i]?.[0]?.transcript ?? '').join(' ').trim();
    // Elke nieuwe woordjes verlengt het wachten; pas na een echte pauze gaat het antwoord weg.
    clearTimeout(silenceTimer);
    silenceTimer = setTimeout(() => rec.stop(), SILENCE_MS);
  };
  rec.onerror = (event) => {
    if (event.error === 'no-speech' || event.error === 'aborted') return;
    if (recognition === rec) recognition = null;
    phase.value = 'idle';
    error.value = event.error === 'not-allowed'
      ? 'Geen microfoontoegang. Geef deze site toestemming in je browserinstellingen.'
      : `Spraakherkenning stopte: ${event.error}. Tik op de microfoon om opnieuw te beginnen.`;
  };
  rec.onend = () => {
    clearTimeout(silenceTimer);
    if (recognition !== rec || mySession !== session) return;
    recognition = null;
    const heard = interim.value.trim();
    interim.value = '';
    if (heard) {
      emptyListens = 0;
      void handleUtterance(heard, mySession);
    } else if (++emptyListens < MAX_EMPTY_LISTENS) {
      listen(mySession);
    } else {
      phase.value = 'idle';
    }
  };
  phase.value = 'listening';
  try {
    rec.start();
  } catch {
    phase.value = 'idle';
  }
}

const YES = /\b(ja|jawel|klopt|akkoord|bevestig(en)?|doe maar|prima|oké|ok|top|goed)\b/i;
const NO = /\b(nee|neen|niet|annuleer|stop|fout|aanpassen|maar|alleen)\b/i;

// Een kort "ja" na een compleet voorstel voert uit; alles anders (ook "nee, toch …") gaat naar de assistant.
function isConfirmation(text: string) {
  return canConfirm.value && text.split(/\s+/).length <= 4 && YES.test(text) && !NO.test(text);
}

async function handleUtterance(text: string, mySession: number) {
  log.value.push({ role: 'user', text });
  if (isConfirmation(text)) {
    await confirmPlan();
    return;
  }
  await askAssistant(mySession);
}

const PARKABLE = ['create_quote', 'create_purchase_order'];

// Stuurt het gesprek naar de assistant, toont het nieuwe voorstel, spreekt het antwoord uit en luistert weer.
async function askAssistant(mySession: number) {
  phase.value = 'thinking';
  error.value = '';
  try {
    const next = await tapi<VoicePlan>('/assistant/plan', {
      method: 'POST',
      json: { messages: log.value.slice(-30).map(({ role, text }) => ({ role, text })), previous_plan: plan.value },
    });
    if (mySession !== session) return;
    // Moet er midden in een offerte of inkooporder eerst een artikel bij, zet die dan even opzij.
    if (next.action === 'create_item' && plan.value && PARKABLE.includes(plan.value.action) && !parked.value) parked.value = plan.value;
    else if (next.action !== 'create_item') parked.value = null;
    plan.value = next.action === 'unknown' && !next.question ? plan.value : next;
    const reply = next.question ?? describePlan(next);
    if (!(await say(reply, mySession))) return;
    listen(mySession);
  } catch (e) {
    if (mySession !== session) return;
    error.value = (e as Error).message;
    phase.value = 'idle';
  }
}

function describePlan(p: VoicePlan) {
  switch (p.action) {
    case 'create_customer': return `Ik maak klant ${p.customer.name} aan. Klopt dat?`;
    case 'create_job': return `Ik zet een offerte voor ${p.job_title} voor ${p.customer_name} klaar. Na akkoord wordt dit een order en ontstaat er zo nodig een project. Klopt dat?`;
    case 'create_quote': return `Ik maak een conceptofferte voor ${p.customer_name} met ${p.lines.length} ${p.lines.length === 1 ? 'regel' : 'regels'}, totaal ${euro(lineTotals(p.lines).total_incl)} inclusief btw. Klopt dat?`;
    case 'create_item': return `Ik voeg ${[p.item.brand, p.item.name].filter(Boolean).join(' ')} toe aan de catalogus, ${euro(p.item.sale_price ?? 0)} per ${p.item.unit} exclusief btw. Klopt dat?`;
    case 'create_supplier': return `Ik voeg leverancier ${p.supplier.name} toe. Klopt dat?`;
    case 'create_purchase_order': return `Ik maak een concept-inkooporder voor ${p.supplier_name} met ${p.lines.length} ${p.lines.length === 1 ? 'regel' : 'regels'}, totaal ${euro(lineTotals(p.lines).total_incl)} inclusief btw. Klopt dat?`;
    case 'start_timer': return `Ik start de timer op ${p.job_name}. Klopt dat?`;
    default: return 'Dat kon ik niet omzetten naar een actie. Noem een klant, opdracht, offerte of timer.';
  }
}

function reset() {
  parked.value = null;
  clearTimeout(silenceTimer);
  session++;
  recognition?.abort();
  recognition = null;
  stopSpeaking();
  plan.value = null;
  log.value = [];
  interim.value = '';
  error.value = '';
  emptyListens = 0;
}

async function startConversation() {
  reset();
  const mySession = session;
  if (!getRecognitionClass()) {
    error.value = 'Spraakherkenning is niet beschikbaar in deze browser. Gebruik Chrome of Edge.';
    phase.value = 'idle';
    return;
  }
  if (await say(GREETING, mySession)) listen(mySession);
}

function openAssistant() {
  open.value = true;
  void loadSpeechInfo();
  void startConversation();
}

// Mic-knop, afhankelijk van wat er gebeurt:
//  - de assistant praat of denkt: onderbreken en meteen zelf verder praten;
//  - ik luister en er is al iets gezegd: nu versturen, zonder de pauze af te wachten;
//  - ik luister en er is niets gezegd: stoppen;
//  - stil: weer beginnen met luisteren.
function toggleMic() {
  if (phase.value === 'listening') {
    clearTimeout(silenceTimer);
    if (interim.value.trim()) {
      recognition?.stop(); // onend verstuurt wat er is gezegd
    } else {
      session++;
      recognition?.abort();
      recognition = null;
      phase.value = 'idle';
    }
    return;
  }
  if (phase.value === 'saving') return;
  // Een antwoord dat nog onderweg is wordt genegeerd doordat de sessie verandert.
  clearTimeout(silenceTimer);
  session++;
  recognition?.abort();
  recognition = null;
  stopSpeaking();
  emptyListens = 0;
  error.value = '';
  listen(session);
}

function compact<T extends Record<string, unknown>>(value: T) {
  return Object.fromEntries(Object.entries(value).filter(([, field]) => field !== null && field !== undefined && field !== ''));
}

async function confirmPlan() {
  if (!plan.value || !canConfirm.value) return;
  session++;
  recognition?.abort();
  recognition = null;
  stopSpeaking();
  phase.value = 'saving';
  error.value = '';
  try {
    const p = plan.value;
    if (p.action === 'create_customer') {
      const address = compact({ street: p.customer.street, postal_code: p.customer.postal_code, city: p.customer.city });
      const customer = await tapi<Customer>('/customers', {
        method: 'POST',
        json: compact({
          kind: p.customer.kind,
          name: p.customer.name,
          email: p.customer.email,
          phone: p.customer.phone,
          vat_number: p.customer.vat_number,
          address: Object.keys(address).length ? address : null,
        }),
      });
      await router.push(`/klanten/${customer.id}`);
    } else if (p.action === 'create_job') {
      await router.push({ path: '/offertes/nieuw', query: { klant: p.customer_id, titel: p.job_title } });
    } else if (p.action === 'create_quote') {
      const quote = await tapi<{ id: string }>('/quotes', {
        method: 'POST',
        json: {
          customer_id: p.customer_id,
          ...(p.quote_title ? { title: p.quote_title } : {}),
          ...(p.quote_notes ? { notes: p.quote_notes } : {}),
          lines: p.lines,
        },
      });
      await router.push(`/offertes/${quote.id}`);
    } else if (p.action === 'create_item') {
      const item = await tapi<Item>('/items', {
        method: 'POST',
        json: compact({
          kind: p.item.kind,
          name: p.item.name,
          brand: p.item.brand,
          sku: p.item.sku,
          unit: p.item.unit,
          purchase_price: p.item.purchase_price,
          sale_price: p.item.sale_price,
          vat_rate: p.item.vat_rate,
          track_stock: p.item.track_stock,
          min_stock: p.item.track_stock ? p.item.min_stock : null,
          supplier_id: p.item.kind === 'materiaal' ? p.supplier_id : null,
        }),
      });
      if (parked.value) {
        // Het artikel was voor een lopende offerte of inkooporder: blijf in het gesprek en maak die af.
        plan.value = parked.value;
        parked.value = null;
        log.value.push({
          role: 'user',
          hidden: true,
          text: `Het artikel "${[item.brand, item.name].filter(Boolean).join(' ')}" is zojuist aangemaakt en staat nu in de catalogus. Voeg het toe aan het voorstel.`,
        });
        await askAssistant(session);
        return;
      }
      await router.push(`/artikelen/${item.id}`);
    } else if (p.action === 'create_supplier') {
      const address = compact({ street: p.supplier.street, postal_code: p.supplier.postal_code, city: p.supplier.city });
      const supplier = await tapi<{ id: string }>('/suppliers', {
        method: 'POST',
        json: compact({
          name: p.supplier.name,
          contact_name: p.supplier.contact_name,
          email: p.supplier.email,
          phone: p.supplier.phone,
          payment_days: p.supplier.payment_days,
          address: Object.keys(address).length ? address : null,
        }),
      });
      await router.push(`/leveranciers/${supplier.id}`);
    } else if (p.action === 'create_purchase_order') {
      const order = await tapi<{ id: string }>('/purchase-orders', {
        method: 'POST',
        json: {
          supplier_id: p.supplier_id,
          ...(p.quote_notes ? { notes: p.quote_notes } : {}),
          lines: p.lines,
        },
      });
      await router.push(`/inkoop/${order.id}`);
    } else if (p.action === 'start_timer') {
      await tapi('/timer/start', { method: 'POST', json: { project_id: p.job_id } });
      await router.push('/aan-het-werk');
    }
    open.value = false;
    reset();
    phase.value = 'idle';
  } catch (e) {
    error.value = (e as Error).message;
    phase.value = 'idle';
  }
}

function close() {
  reset();
  phase.value = 'idle';
  open.value = false;
}

function onMuteChange() {
  if (!speakBack.value) stopSpeaking();
}

// Geopend vanuit het menu of het snel-aanmaakmenu (zie lib/ui.ts).
window.addEventListener(VOICE_EVENT, openAssistant);

onBeforeUnmount(() => {
  reset();
  window.speechSynthesis?.removeEventListener('voiceschanged', loadVoices);
  window.removeEventListener(VOICE_EVENT, openAssistant);
});
</script>

<template>
  <div class="voice-assistant no-print">
    <dialog ref="dialog" class="modal modal-bottom sm:modal-middle" @close="open = false" @click.self="close">
      <div class="modal-box max-h-[90dvh] max-w-2xl overflow-y-auto p-0">
        <header class="flex items-start gap-3 border-b border-base-200 px-5 py-4 sm:px-7">
          <span class="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Sparkles class="size-5" /></span>
          <div class="min-w-0 flex-1">
            <h2 class="text-lg font-bold">Spraakassistent</h2>
            <p class="text-sm text-base-content/60">Praat gewoon met me. Er wordt pas iets opgeslagen als je bevestigt.</p>
          </div>
          <button type="button" class="btn btn-ghost btn-sm btn-square" aria-label="Sluiten" @click="close"><X class="size-5" /></button>
        </header>

        <div class="flex flex-col gap-4 p-5 sm:p-7">
          <div class="flex flex-col items-center gap-2 py-2">
            <button
              type="button"
              class="btn btn-circle relative"
              :class="phase === 'listening' ? 'btn-error' : 'btn-primary'"
              :aria-label="phase === 'listening' ? (interim.trim() ? 'Versturen' : 'Stop met luisteren') : phase === 'idle' ? 'Verder praten' : 'Onderbreken en zelf praten'"
              :disabled="phase === 'saving'"
              @click="toggleMic"
            >
              <span v-if="phase === 'listening'" class="absolute inset-0 animate-ping rounded-full bg-error/30" />
              <LoaderCircle v-if="phase === 'thinking' || phase === 'saving'" class="relative size-6 animate-spin" />
              <Volume2 v-else-if="phase === 'speaking'" class="relative size-6" />
              <MicOff v-else-if="phase === 'listening'" class="relative size-6" />
              <Mic v-else class="relative size-6" />
            </button>
            <p class="text-sm text-base-content/70" role="status">{{ statusText }}</p>
            <p v-if="interim" class="min-h-6 text-center text-sm italic text-base-content/80">“{{ interim }}”</p>
          </div>

          <div v-if="error" class="alert alert-error alert-soft" role="alert">{{ error }}</div>

          <ul v-if="log.length" ref="logEl" class="flex max-h-44 flex-col gap-2 overflow-y-auto text-sm" aria-live="polite">
            <li
              v-for="(turn, index) in visibleLog"
              :key="index"
              class="max-w-[85%] rounded-2xl px-3 py-2"
              :class="turn.role === 'user' ? 'self-end bg-primary/10' : 'self-start bg-base-200'"
            >{{ turn.text }}</li>
          </ul>

          <section v-if="plan && plan.action !== 'unknown'" class="rounded-2xl border border-base-300 bg-base-200/50 p-4 sm:p-5" aria-live="polite">
            <div class="mb-3 flex items-center justify-between gap-3">
              <h3 class="font-bold">{{ actionLabel }}</h3>
              <span v-if="canConfirm" class="badge badge-success badge-soft">Klaar om te bevestigen</span>
              <span v-else class="badge badge-warning badge-soft">Nog niet compleet</span>
            </div>

            <dl class="grid gap-x-5 gap-y-2 text-sm sm:grid-cols-[8rem_1fr]">
              <template v-if="plan.action === 'create_customer'">
                <dt class="text-base-content/60">Naam</dt>
                <dd class="font-medium"><template v-if="plan.customer.name">{{ plan.customer.name }}</template><span v-else class="text-base-content/40">nog invullen</span></dd>
                <dt v-if="plan.customer.email" class="text-base-content/60">E-mail</dt><dd v-if="plan.customer.email">{{ plan.customer.email }}</dd>
                <dt v-if="plan.customer.phone" class="text-base-content/60">Telefoon</dt><dd v-if="plan.customer.phone">{{ plan.customer.phone }}</dd>
                <dt v-if="plan.customer.street || plan.customer.city" class="text-base-content/60">Adres</dt>
                <dd v-if="plan.customer.street || plan.customer.city">{{ [plan.customer.street, plan.customer.postal_code, plan.customer.city].filter(Boolean).join(', ') }}</dd>
              </template>
              <template v-else-if="plan.action === 'create_job'">
                <dt class="text-base-content/60">Klant</dt>
                <dd class="font-medium"><template v-if="plan.customer_name">{{ plan.customer_name }}</template><span v-else class="text-base-content/40">nog invullen</span></dd>
                <dt class="text-base-content/60">Opdracht</dt>
                <dd class="font-medium"><template v-if="plan.job_title">{{ plan.job_title }}</template><span v-else class="text-base-content/40">nog invullen</span></dd>
                <dt v-if="plan.starts_on" class="text-base-content/60">Startdatum</dt><dd v-if="plan.starts_on">{{ plan.starts_on }}</dd>
              </template>
              <template v-else-if="plan.action === 'create_quote'">
                <dt class="text-base-content/60">Klant</dt>
                <dd class="font-medium"><template v-if="plan.customer_name">{{ plan.customer_name }}</template><span v-else class="text-base-content/40">nog invullen</span></dd>
                <dt v-if="plan.quote_title" class="text-base-content/60">Omschrijving</dt><dd v-if="plan.quote_title">{{ plan.quote_title }}</dd>
                <dt class="text-base-content/60">Offerteregels</dt>
                <dd>
                  <ul v-if="plan.lines.length" class="space-y-1">
                    <li v-for="(line, index) in plan.lines" :key="index">{{ line.quantity }} {{ line.unit }} · {{ line.description }} · {{ euro(line.unit_price) }} excl. btw</li>
                  </ul>
                  <span v-else class="text-base-content/40">nog invullen</span>
                  <p v-if="plan.lines.length" class="mt-2 font-semibold">Totaal incl. btw: {{ euro(quoteTotal) }}</p>
                </dd>
              </template>
              <template v-else-if="plan.action === 'create_item'">
                <dt class="text-base-content/60">Naam</dt>
                <dd class="font-medium"><template v-if="plan.item.name">{{ [plan.item.brand, plan.item.name].filter(Boolean).join(' ') }}</template><span v-else class="text-base-content/40">nog invullen</span></dd>
                <dt class="text-base-content/60">Soort</dt><dd class="capitalize">{{ plan.item.kind }}</dd>
                <dt class="text-base-content/60">Verkoopprijs</dt>
                <dd><template v-if="plan.item.sale_price !== null">{{ euro(plan.item.sale_price) }} per {{ plan.item.unit }} excl. btw ({{ plan.item.vat_rate }}% btw)</template><span v-else class="text-base-content/40">nog invullen</span></dd>
                <dt v-if="plan.supplier_name && plan.item.kind === 'materiaal'" class="text-base-content/60">Leverancier</dt><dd v-if="plan.supplier_name && plan.item.kind === 'materiaal'">{{ plan.supplier_name }}</dd>
                <dt v-if="plan.item.purchase_price !== null" class="text-base-content/60">Inkoopprijs</dt><dd v-if="plan.item.purchase_price !== null">{{ euro(plan.item.purchase_price) }} excl. btw</dd>
                <dt v-if="plan.item.sku" class="text-base-content/60">Artikelcode</dt><dd v-if="plan.item.sku">{{ plan.item.sku }}</dd>
                <dt v-if="plan.item.track_stock" class="text-base-content/60">Voorraad</dt><dd v-if="plan.item.track_stock">Wordt bijgehouden<template v-if="plan.item.min_stock !== null">, waarschuwing onder {{ plan.item.min_stock }}</template></dd>
              </template>
              <template v-else-if="plan.action === 'create_supplier'">
                <dt class="text-base-content/60">Naam</dt>
                <dd class="font-medium"><template v-if="plan.supplier.name">{{ plan.supplier.name }}</template><span v-else class="text-base-content/40">nog invullen</span></dd>
                <dt v-if="plan.supplier.contact_name" class="text-base-content/60">Contact</dt><dd v-if="plan.supplier.contact_name">{{ plan.supplier.contact_name }}</dd>
                <dt v-if="plan.supplier.phone" class="text-base-content/60">Telefoon</dt><dd v-if="plan.supplier.phone">{{ plan.supplier.phone }}</dd>
                <dt v-if="plan.supplier.email" class="text-base-content/60">E-mail</dt><dd v-if="plan.supplier.email">{{ plan.supplier.email }}</dd>
                <dt v-if="plan.supplier.street || plan.supplier.city" class="text-base-content/60">Adres</dt>
                <dd v-if="plan.supplier.street || plan.supplier.city">{{ [plan.supplier.street, plan.supplier.postal_code, plan.supplier.city].filter(Boolean).join(', ') }}</dd>
                <dt v-if="plan.supplier.payment_days !== null" class="text-base-content/60">Betaaltermijn</dt><dd v-if="plan.supplier.payment_days !== null">{{ plan.supplier.payment_days }} dagen</dd>
              </template>
              <template v-else-if="plan.action === 'create_purchase_order'">
                <dt class="text-base-content/60">Leverancier</dt>
                <dd class="font-medium"><template v-if="plan.supplier_name">{{ plan.supplier_name }}</template><span v-else class="text-base-content/40">nog invullen</span></dd>
                <dt class="text-base-content/60">Bestelregels</dt>
                <dd>
                  <ul v-if="plan.lines.length" class="space-y-1">
                    <li v-for="(line, index) in plan.lines" :key="index">{{ line.quantity }} {{ line.unit }} · {{ line.description }} · {{ euro(line.unit_price) }} excl. btw</li>
                  </ul>
                  <span v-else class="text-base-content/40">nog invullen</span>
                  <p v-if="plan.lines.length" class="mt-2 font-semibold">Totaal incl. btw: {{ euro(quoteTotal) }}</p>
                </dd>
                <dt v-if="plan.quote_notes" class="text-base-content/60">Opmerking</dt><dd v-if="plan.quote_notes">{{ plan.quote_notes }}</dd>
              </template>
              <template v-else-if="plan.action === 'start_timer'">
                <dt class="text-base-content/60">Opdracht</dt>
                <dd class="font-medium"><template v-if="plan.job_name">{{ plan.job_name }}</template><span v-else class="text-base-content/40">nog invullen</span></dd>
              </template>
            </dl>

            <div class="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" class="btn btn-ghost" @click="startConversation">
                <RotateCcw class="size-4" /> Opnieuw beginnen
              </button>
              <button type="button" class="btn btn-primary" :disabled="!canConfirm || phase === 'saving'" @click="confirmPlan">
                <LoaderCircle v-if="phase === 'saving'" class="size-4 animate-spin" />
                <Check v-else class="size-4" />
                {{ phase === 'saving' ? 'Opslaan…' : confirmLabel }}
              </button>
            </div>
          </section>

          <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
            <label class="flex cursor-pointer items-center gap-2 text-sm">
              <input v-model="speakBack" type="checkbox" class="toggle toggle-sm toggle-primary" @change="onMuteChange" />
              Voorlezen
            </label>
            <label v-if="cloudEnabled && cloudVoices.length" class="flex min-w-0 flex-1 items-center gap-2 text-sm">
              Stem
              <select v-model="cloudVoiceId" class="select select-bordered select-sm min-w-0 flex-1" @change="saveCloudVoice">
                <option value="">Standaardstem</option>
                <option v-for="voice in cloudVoices" :key="voice.id" :value="voice.id">{{ voice.name }}{{ voice.description ? ` (${voice.description})` : '' }}</option>
              </select>
            </label>
            <label v-else-if="!cloudEnabled && voices.length > 1" class="flex min-w-0 flex-1 items-center gap-2 text-sm">
              Stem
              <select v-model="voiceName" class="select select-bordered select-sm min-w-0 flex-1" @change="saveVoice">
                <option value="">Automatisch ({{ voices[0]?.name }})</option>
                <option v-for="voice in voices" :key="voice.name" :value="voice.name">{{ voice.name }}</option>
              </select>
            </label>
          </div>
          <p v-if="cloudEnabled && !cloudVoices.length" class="text-xs text-warning">ElevenLabs is actief met de standaardstem. De stemlijst kon niet worden opgehaald: geef je ElevenLabs-sleutel leesrechten op “Voices”.</p>
          <p class="text-xs text-base-content/50">Spraakherkenning gebeurt in je browser. Wat je zegt en beperkte bedrijfscontext gaan naar Anthropic om het voorstel te maken; het voorlezen gaat naar ElevenLabs als dat is ingesteld.</p>
        </div>
      </div>
      <form method="dialog" class="modal-backdrop" @click="close"><button aria-label="Sluiten">Sluiten</button></form>
    </dialog>
  </div>
</template>
