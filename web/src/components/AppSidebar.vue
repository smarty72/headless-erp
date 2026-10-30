<script setup lang="ts">
import { computed, onMounted, onUnmounted, watch } from 'vue';
import { useRoute } from 'vue-router';
import { Plus, Sparkles, X } from 'lucide-vue-next';
import AccountMenu from './AccountMenu.vue';
import { loadCurrentTenant } from '../lib/session';
import { isActive, visibleGroups } from '../lib/navigation';
import { openVoiceAssistant, ui } from '../lib/ui';

const route = useRoute();
const groups = computed(visibleGroups);

watch(() => route.fullPath, () => (ui.menuOpen = false));
const onKey = (e: KeyboardEvent) => {
  if (e.key === 'Escape') ui.menuOpen = false;
};
onMounted(() => window.addEventListener('keydown', onKey));
onUnmounted(() => window.removeEventListener('keydown', onKey));

onMounted(() => {
  loadCurrentTenant().catch((error: unknown) => {
    console.error('Bedrijfsgegevens konden niet voor het menu worden geladen.', error);
  });
});
</script>

<template>
  <div v-if="ui.menuOpen" class="sidebar-backdrop no-print" @click="ui.menuOpen = false" />
  <aside id="app-sidebar" class="app-sidebar no-print" :class="{ 'is-open': ui.menuOpen }">
    <!-- Mobiel: gebruiker bovenin het menu. Op desktop staat die rechts in de topbalk. -->
    <div class="mb-4 flex items-center gap-1 lg:hidden">
      <AccountMenu variant="sidebar" />
      <button type="button" class="btn btn-ghost btn-circle btn-sm shrink-0 text-white/70" aria-label="Menu sluiten" @click="ui.menuOpen = false">
        <X class="size-5" />
      </button>
    </div>

    <button type="button" class="sidebar-create" @click="ui.createOpen = true; ui.menuOpen = false">
      <Plus class="size-[18px]" :stroke-width="2.4" /> Nieuw
    </button>

    <nav aria-label="Hoofdnavigatie" class="pb-4">
      <template v-for="(group, index) in groups" :key="group.label ?? index">
        <p v-if="group.label" class="sidebar-section-label">{{ group.label }}</p>
        <div class="sidebar-nav">
          <RouterLink
            v-for="link in group.links"
            :key="link.to"
            :to="link.to"
            class="sidebar-link"
            :class="{ 'is-active': isActive(link, route.path) }"
            :aria-current="isActive(link, route.path) ? 'page' : undefined"
          >
            <component :is="link.icon" class="size-[18px] shrink-0" :stroke-width="1.8" />
            <span>{{ link.label }}</span>
          </RouterLink>
        </div>
      </template>
      <p class="sidebar-section-label">Hulp</p>
      <button type="button" class="sidebar-link" @click="openVoiceAssistant">
        <Sparkles class="size-[18px] shrink-0" :stroke-width="1.8" />
        <span>Spraakassistent</span>
      </button>
    </nav>
  </aside>
</template>
