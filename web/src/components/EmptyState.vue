<script setup lang="ts">
import type { Component } from 'vue';

defineProps<{ icon: Component; title: string; text?: string }>();
</script>

<template>
  <div class="panel flex flex-col items-center gap-2 px-6 py-14 text-center">
    <span class="icon-chip mb-2 size-14 rounded-2xl"><component :is="icon" class="size-7" :stroke-width="1.6" /></span>
    <p class="text-lg font-semibold tracking-tight">{{ title }}</p>
    <p v-if="text" class="text-base-content/60 max-w-sm text-sm">{{ text }}</p>
    <slot />
  </div>
</template>
