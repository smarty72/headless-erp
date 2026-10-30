<script setup lang="ts">
import { computed, onMounted, onUnmounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { FileText, Package, ShoppingCart, Sparkles, Timer, UserPlus } from 'lucide-vue-next';
import { state } from '../lib/session';
import { openVoiceAssistant, ui } from '../lib/ui';

// Eén plek om alles nieuw te maken; op mobiel een sheet, op desktop een popover.
const route = useRoute();
const router = useRouter();

const actions = computed(() =>
  [
    { to: '/offertes/nieuw', label: 'Offerte', hint: 'Of direct een order', icon: FileText, color: 'var(--color-primary)' },
    { to: '/klanten/nieuw', label: 'Klant', hint: 'Particulier of zakelijk', icon: UserPlus, color: 'var(--color-info)' },
    { to: '/aan-het-werk', label: 'Uren', hint: 'Timer starten', icon: Timer, color: 'var(--color-success)', show: state.settings.verkoop.time_tracking },
    { to: '/inkoop/nieuw', label: 'Inkooporder', hint: 'Bij een leverancier', icon: ShoppingCart, color: 'var(--color-accent)', show: state.settings.inkoop.suppliers },
    { to: '/artikelen/nieuw', label: 'Artikel', hint: 'Materiaal of tarief', icon: Package, color: 'oklch(58% 0.16 300)' },
  ].filter((a) => a.show ?? true),
);

function go(to: string) {
  ui.createOpen = false;
  router.push(to);
}

watch(() => route.fullPath, () => (ui.createOpen = false));
const onKey = (e: KeyboardEvent) => {
  if (e.key === 'Escape') ui.createOpen = false;
};
onMounted(() => window.addEventListener('keydown', onKey));
onUnmounted(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <template v-if="ui.createOpen">
    <div class="sheet-backdrop no-print" @click="ui.createOpen = false" />
    <div class="create-sheet no-print" role="dialog" aria-label="Nieuw aanmaken">
      <div class="create-sheet-handle" />
      <p class="eyebrow mb-3 px-1">Nieuw aanmaken</p>
      <div class="create-grid">
        <button v-for="a in actions" :key="a.to" type="button" class="create-tile" @click="go(a.to)">
          <span class="icon-chip" :style="{ '--chip': a.color }"><component :is="a.icon" class="size-[18px]" :stroke-width="2" /></span>
          <span>{{ a.label }}<small>{{ a.hint }}</small></span>
        </button>
        <button type="button" class="create-tile" @click="openVoiceAssistant">
          <span class="icon-chip" :style="{ '--chip': 'oklch(55% 0.18 265)' }"><Sparkles class="size-[18px]" :stroke-width="2" /></span>
          <span>Inspreken<small>Spraakassistent</small></span>
        </button>
      </div>
    </div>
  </template>
</template>
