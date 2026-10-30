<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { supabase } from '../lib/supabase';
import { Check } from 'lucide-vue-next';
import AppLogo from '../components/AppLogo.vue';

const router = useRouter();
const route = useRoute();

const mode = ref<'login' | 'signup'>('login');
const email = ref('');
const password = ref('');
const busy = ref(false);
const error = ref('');
const notice = ref('');

async function submit() {
  error.value = '';
  notice.value = '';
  busy.value = true;
  try {
    if (mode.value === 'login') {
      const { error: e } = await supabase.auth.signInWithPassword({ email: email.value, password: password.value });
      if (e) throw e;
      await router.replace((route.query.terug as string | undefined) ?? '/');
    } else {
      const { data, error: e } = await supabase.auth.signUp({
        email: email.value,
        password: password.value,
        options: { emailRedirectTo: `${window.location.origin}/login` },
      });
      if (e) throw e;
      if (data.session) await router.replace('/welkom');
      else notice.value = 'Check je mail en klik op de bevestigingslink. Daarna kun je hier inloggen.';
    }
  } catch (e) {
    error.value = translate((e as Error).message);
  } finally {
    busy.value = false;
  }
}

function translate(message: string): string {
  if (/invalid login credentials/i.test(message)) return 'E-mailadres of wachtwoord klopt niet.';
  if (/email not confirmed/i.test(message)) return 'Bevestig eerst je e-mailadres via de link in je mail.';
  if (/already registered/i.test(message)) return 'Er bestaat al een account met dit e-mailadres. Log in.';
  if (/at least 6 characters/i.test(message)) return 'Kies een wachtwoord van minimaal 6 tekens.';
  if (/rate limit/i.test(message)) return 'Even te veel pogingen. Probeer het over een paar minuten opnieuw.';
  return message;
}
</script>

<template>
  <div class="auth-shell lg:grid-cols-[1.1fr_1fr]">
    <aside class="auth-art">
      <div class="flex items-center gap-3">
        <AppLogo class="size-10" />
        <span class="text-xl font-bold tracking-tight">Vakwerk</span>
      </div>

      <div class="max-w-lg">
        <h2 class="text-3xl leading-[1.05] sm:text-4xl lg:text-5xl font-bold tracking-tight">Offertes, uren en facturen.<br /><span class="text-white/55">Zonder gedoe.</span></h2>
        <p class="mt-5 hidden max-w-md text-lg text-white/65 sm:block">Alles voor je vakbedrijf op één plek. Van eerste offerte tot betaalde factuur, op kantoor en op de bouwplaats.</p>

        <div class="mt-6 grid max-w-md gap-3 lg:mt-10" aria-hidden="true">
          <div class="auth-float flex items-center gap-3">
            <span class="live-dot ml-1" />
            <span class="flex-1 text-sm">Badkamer renovatie</span>
            <span class="font-semibold tabular-nums">02:14:37</span>
          </div>
          <div class="auth-float ml-10 hidden items-center gap-3 sm:flex">
            <span class="grid size-7 place-items-center rounded-lg bg-emerald-400/20 text-emerald-300"><Check class="size-4" /></span>
            <span class="flex-1 text-sm">Factuur betaald</span>
            <span class="font-semibold tabular-nums">€ 3.480</span>
          </div>
        </div>
      </div>

      <p class="hidden text-sm text-white/40 lg:block">Werk slim. Lever mooi.</p>
    </aside>

    <main class="flex flex-col justify-center px-5 pt-8 pb-10 sm:px-10 lg:min-h-dvh lg:py-10">
      <div class="mx-auto w-full max-w-sm">

        <h1 class="text-3xl font-bold tracking-tight">{{ mode === 'login' ? 'Welkom terug' : 'Account maken' }}</h1>
        <p class="text-base-content/60 mt-2">{{ mode === 'login' ? 'Log in om verder te gaan met je werk.' : 'In een paar minuten aan de slag.' }}</p>

        <div role="tablist" class="tabs tabs-box mt-8 grid grid-cols-2">
          <button type="button" role="tab" class="tab h-10" :class="{ 'tab-active': mode === 'login' }" @click="mode = 'login'">
            Inloggen
          </button>
          <button type="button" role="tab" class="tab h-10" :class="{ 'tab-active': mode === 'signup' }" @click="mode = 'signup'">
            Account maken
          </button>
        </div>

        <form class="mt-6 flex flex-col gap-4" @submit.prevent="submit">
          <label class="floating-label">
            <span>E-mailadres</span>
            <input v-model="email" type="email" class="input input-lg w-full" placeholder="E-mailadres" autocomplete="email" required />
          </label>
          <label class="floating-label">
            <span>Wachtwoord</span>
            <input
              v-model="password"
              type="password"
              class="input input-lg w-full"
              placeholder="Wachtwoord"
              :autocomplete="mode === 'login' ? 'current-password' : 'new-password'"
              minlength="6"
              required
            />
          </label>

          <div v-if="error" role="alert" class="alert alert-error alert-soft">{{ error }}</div>
          <div v-if="notice" role="status" class="alert alert-success alert-soft">{{ notice }}</div>

          <button class="btn btn-primary btn-lg mt-2 w-full" :disabled="busy">
            <span v-if="busy" class="loading loading-spinner" />
            {{ mode === 'login' ? 'Inloggen' : 'Account maken' }}
          </button>
        </form>
      </div>
    </main>
  </div>
</template>
