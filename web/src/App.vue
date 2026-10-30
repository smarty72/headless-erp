<script setup lang="ts">
import AppSidebar from './components/AppSidebar.vue';
import AppTabBar from './components/AppTabBar.vue';
import AppTopbar from './components/AppTopbar.vue';
import CreateMenu from './components/CreateMenu.vue';
import NearbyCustomerPrompt from './components/NearbyCustomerPrompt.vue';
import VoiceAssistant from './components/VoiceAssistant.vue';
import { state } from './lib/session';
</script>

<template>
  <RouterView v-slot="{ Component, route }">
    <div v-if="!route.meta.public && route.path !== '/welkom'" class="app-shell">
      <AppSidebar />
      <section class="app-main">
        <AppTopbar />
        <component :is="Component" />
      </section>
      <AppTabBar />
      <CreateMenu />
      <NearbyCustomerPrompt v-if="state.settings.verkoop.time_tracking && state.settings.verkoop.nearby_customers" />
      <VoiceAssistant />
    </div>
    <component :is="Component" v-else />
  </RouterView>
</template>
