<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Building2, Check, ChevronDown, LogOut, Settings } from 'lucide-vue-next';
import Avatar from './Avatar.vue';
import { api, type TenantDetails } from '../lib/api';
import { setCurrentTenant, signOut, state } from '../lib/session';

// Gebruiker + bedrijf, met wisselen van bedrijf, beheer en uitloggen.
// "topbar": rechts in de balk bovenin (desktop); "sidebar": bovenin het menu (mobiel).
const props = defineProps<{ variant: 'topbar' | 'sidebar' }>();

const route = useRoute();
const router = useRouter();
const open = ref(false);
const root = ref<HTMLElement | null>(null);

const tenant = computed(() => state.tenant);
const email = computed(() => state.session?.user.email ?? '');
const userName = computed(() => state.me?.name ?? email.value.split('@')[0] ?? 'Mijn account');

watch(() => route.fullPath, () => (open.value = false));
const onKey = (e: KeyboardEvent) => {
  if (e.key === 'Escape') open.value = false;
};
const onClick = (e: MouseEvent) => {
  if (open.value && !root.value?.contains(e.target as Node)) open.value = false;
};
onMounted(() => {
  window.addEventListener('keydown', onKey);
  document.addEventListener('click', onClick);
});
onUnmounted(() => {
  window.removeEventListener('keydown', onKey);
  document.removeEventListener('click', onClick);
});

async function switchTenant(id: string) {
  open.value = false;
  if (id === tenant.value?.id) return;
  setCurrentTenant(await api<TenantDetails>(`/tenants/${id}`));
  await router.replace('/');
}

async function logout() {
  await signOut();
  await router.replace('/login');
}
</script>

<template>
  <div ref="root" class="relative min-w-0" :class="props.variant === 'sidebar' ? 'flex-1' : ''">
    <button type="button" class="account-button" :class="`is-${props.variant}`" :aria-expanded="open" aria-haspopup="menu" @click="open = !open">
      <Avatar :name="userName" :src="state.me?.avatar_url" size="sm" />
      <span class="min-w-0 flex-1 text-left">
        <span class="block truncate text-sm leading-tight font-semibold">{{ userName }}</span>
        <span class="account-sub block truncate text-[11px]">{{ tenant?.name ?? 'Bedrijf laden…' }}</span>
      </span>
      <ChevronDown class="account-chevron size-4 shrink-0 transition-transform" :class="{ 'rotate-180': open }" />
    </button>

    <div v-if="open" class="account-menu" :class="`is-${props.variant}`" role="menu">
      <p class="truncate px-3 pt-1 pb-2 text-xs text-base-content/50">{{ email }}</p>
      <template v-if="(state.tenants?.length ?? 0) > 1">
        <p class="eyebrow px-3 pt-1 pb-1">Bedrijf</p>
        <button v-for="t in state.tenants" :key="t.id" type="button" class="account-item" role="menuitem" @click="switchTenant(t.id)">
          <span class="min-w-0 flex-1 truncate">{{ t.name }}</span>
          <Check v-if="t.id === tenant?.id" class="text-primary size-4" />
        </button>
        <hr class="my-1.5 border-[var(--line)]" />
      </template>
      <RouterLink to="/bedrijf" class="account-item" role="menuitem"><Building2 class="size-4 opacity-60" /> Bedrijfsgegevens</RouterLink>
      <RouterLink to="/instellingen" class="account-item" role="menuitem"><Settings class="size-4 opacity-60" /> Instellingen</RouterLink>
      <hr class="my-1.5 border-[var(--line)]" />
      <button type="button" class="account-item text-error" role="menuitem" @click="logout"><LogOut class="size-4" /> Uitloggen</button>
    </div>
  </div>
</template>
