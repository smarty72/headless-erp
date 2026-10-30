<script setup lang="ts">
import { computed } from 'vue';
import { invoiceStatus, jobStatus, purchaseStatus, quoteStatus } from '../lib/format';

const props = defineProps<{ type: 'quote' | 'job' | 'invoice' | 'purchase'; status: string }>();
const badge = computed(() => {
  const map = { quote: quoteStatus, job: jobStatus, invoice: invoiceStatus, purchase: purchaseStatus }[props.type] as Record<string, { label: string; class: string }>;
  return map[props.status] ?? { label: props.status, class: 'badge-ghost' };
});
</script>

<template>
  <span class="badge badge-sm status-pill shrink-0 rounded-full" :class="badge.class">{{ badge.label }}</span>
</template>
