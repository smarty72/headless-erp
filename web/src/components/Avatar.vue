<script setup lang="ts">
import { computed } from 'vue';

// Foto van een medewerker, of de initialen als er geen foto is.
const props = withDefaults(defineProps<{ name: string; src?: string | null; size?: 'xs' | 'sm' | 'md' | 'lg' }>(), { size: 'md', src: null });

const initials = computed(() =>
  props.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('') || '?',
);
const sizes = { xs: 'size-6 text-[10px]', sm: 'size-8 text-xs', md: 'size-10 text-sm', lg: 'size-24 text-2xl' } as const;
</script>

<template>
  <span class="bg-primary/15 text-primary grid shrink-0 place-items-center overflow-hidden rounded-full font-semibold" :class="sizes[size]" :aria-label="name">
    <img v-if="src" :src="src" :alt="name" class="size-full object-cover" />
    <template v-else>{{ initials }}</template>
  </span>
</template>
