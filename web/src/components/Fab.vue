<script setup lang="ts">
import { Plus } from 'lucide-vue-next';

defineProps<{ to: string; label: string }>();
</script>

<!-- Zwevende knop rechtsonder; op mobiel boven de tabbalk. -->
<template>
  <RouterLink :to="to" class="btn btn-primary app-fab no-print">
    <Plus class="size-5" :stroke-width="2.4" /> {{ label }}
  </RouterLink>
</template>
