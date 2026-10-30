<script setup lang="ts">
import { ArrowLeft } from 'lucide-vue-next';

withDefaults(defineProps<{ title: string; subtitle?: string; back?: string }>(), { back: '/' });
</script>

<template>
  <header class="page-header no-print">
    <RouterLink :to="back" class="page-back" aria-label="Terug"><ArrowLeft class="size-[18px]" /></RouterLink>
    <div class="min-w-0 flex-1">
      <h1 class="page-title truncate">{{ title }}</h1>
      <p v-if="subtitle" class="text-base-content/55 mt-0.5 truncate text-sm">{{ subtitle }}</p>
    </div>
    <slot />
  </header>
</template>
