<script setup lang="ts">
import AccountMenu from './AccountMenu.vue';
import GlobalSearch from './GlobalSearch.vue';
</script>

<!-- Desktop: zoeken links, gebruiker rechts. Mobiel: gekleurde kop met alleen zoeken (gebruiker zit in het menu). -->
<template>
  <header class="app-topbar no-print">
    <GlobalSearch variant="light" class="hidden lg:block" />
    <GlobalSearch variant="color" class="lg:hidden" />
    <div class="ml-auto hidden lg:block">
      <AccountMenu variant="topbar" />
    </div>
  </header>
</template>
