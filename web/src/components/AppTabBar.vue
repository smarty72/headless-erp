<script setup lang="ts">
import { useRoute } from 'vue-router';
import { ClipboardList, LayoutDashboard, Menu, Plus, Users } from 'lucide-vue-next';
import { isActive } from '../lib/navigation';
import { ui } from '../lib/ui';

// Mobiel: de vier meest gebruikte plekken plus één knop om iets nieuws te maken.
const route = useRoute();
const tabs = [
  { to: '/', label: 'Home', icon: LayoutDashboard, exact: true },
  { to: '/projecten', label: 'Projecten', icon: ClipboardList },
];
const tabsAfter = [{ to: '/klanten', label: 'Klanten', icon: Users }];
</script>

<template>
  <nav class="tabbar no-print" aria-label="Snelle navigatie">
    <RouterLink v-for="tab in tabs" :key="tab.to" :to="tab.to" class="tabbar-item" :class="{ 'is-active': isActive(tab, route.path) }">
      <component :is="tab.icon" class="size-[22px]" :stroke-width="1.9" />
      {{ tab.label }}
    </RouterLink>
    <div class="flex justify-center">
      <button type="button" class="tabbar-create" :class="{ 'is-open': ui.createOpen }" aria-label="Nieuw" @click="ui.createOpen = !ui.createOpen">
        <Plus class="size-6" :stroke-width="2.5" />
      </button>
    </div>
    <RouterLink v-for="tab in tabsAfter" :key="tab.to" :to="tab.to" class="tabbar-item" :class="{ 'is-active': isActive(tab, route.path) }">
      <component :is="tab.icon" class="size-[22px]" :stroke-width="1.9" />
      {{ tab.label }}
    </RouterLink>
    <button type="button" class="tabbar-item" :class="{ 'is-active': ui.menuOpen }" aria-controls="app-sidebar" :aria-expanded="ui.menuOpen" @click="ui.menuOpen = true">
      <Menu class="size-[22px]" :stroke-width="1.9" />
      Menu
    </button>
  </nav>
</template>
