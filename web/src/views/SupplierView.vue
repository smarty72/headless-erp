<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ChevronRight, FilePlus, Mail, MapPin, Pencil, Phone, Trash2 } from 'lucide-vue-next';
import type { SupplierDetail } from '../lib/api';
import { tapi } from '../lib/tenant';
import { addressLine, date } from '../lib/format';
import PageHeader from '../components/PageHeader.vue';
import StatusBadge from '../components/StatusBadge.vue';
import ErrorAlert from '../components/ErrorAlert.vue';

const props = defineProps<{ id: string }>();
const router = useRouter();
const supplier = ref<SupplierDetail | null>(null);
const error = ref('');

onMounted(async () => {
  try {
    supplier.value = await tapi<SupplierDetail>(`/suppliers/${props.id}`);
  } catch (e) {
    error.value = (e as Error).message;
  }
});

const mapsUrl = (q: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;

async function archive() {
  if (!confirm('Leverancier archiveren? Inkooporders en artikelen blijven bewaard.')) return;
  try {
    await tapi(`/suppliers/${props.id}`, { method: 'DELETE' });
    await router.replace('/leveranciers');
  } catch (e) {
    error.value = (e as Error).message;
  }
}
</script>

<template>
  <main class="mx-auto flex min-h-dvh max-w-3xl flex-col px-4 pt-4 pb-10 sm:px-6 sm:pt-8">
    <PageHeader :title="supplier?.name ?? 'Leverancier'" :subtitle="supplier?.contact_name ?? undefined" back="/leveranciers">
      <RouterLink :to="`/leveranciers/${id}/bewerken`" class="btn btn-ghost btn-circle" aria-label="Bewerken"><Pencil class="size-5" /></RouterLink>
    </PageHeader>
    <ErrorAlert :message="error" />

    <template v-if="supplier">
      <div class="mb-4 grid grid-cols-3 gap-2">
        <a :href="supplier.phone ? `tel:${supplier.phone}` : undefined" class="btn btn-soft h-auto flex-col py-3" :class="{ 'btn-disabled': !supplier.phone }">
          <Phone class="size-5" /> Bellen
        </a>
        <a :href="supplier.email ? `mailto:${supplier.email}` : undefined" class="btn btn-soft h-auto flex-col py-3" :class="{ 'btn-disabled': !supplier.email }">
          <Mail class="size-5" /> Mailen
        </a>
        <a :href="supplier.address ? mapsUrl(addressLine(supplier.address)) : undefined" target="_blank" rel="noopener" class="btn btn-soft h-auto flex-col py-3" :class="{ 'btn-disabled': !supplier.address }">
          <MapPin class="size-5" /> Route
        </a>
      </div>

      <dl class="bg-base-100 rounded-box mb-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 p-4 text-sm shadow-sm">
        <dt class="text-base-content/60">Adres</dt><dd>{{ addressLine(supplier.address) || '—' }}</dd>
        <dt class="text-base-content/60">Telefoon</dt><dd>{{ supplier.phone || '—' }}</dd>
        <dt class="text-base-content/60">E-mail</dt><dd class="break-all">{{ supplier.email || '—' }}</dd>
        <template v-if="supplier.customer_number"><dt class="text-base-content/60">Klantnummer</dt><dd>{{ supplier.customer_number }}</dd></template>
        <template v-if="supplier.payment_days !== null"><dt class="text-base-content/60">Betaaltermijn</dt><dd>{{ supplier.payment_days }} dagen</dd></template>
        <template v-if="supplier.vat_number"><dt class="text-base-content/60">Btw</dt><dd>{{ supplier.vat_number }}</dd></template>
        <template v-if="supplier.notes"><dt class="text-base-content/60">Notities</dt><dd class="whitespace-pre-line">{{ supplier.notes }}</dd></template>
      </dl>

      <RouterLink :to="`/inkoop/nieuw?leverancier=${id}`" class="btn btn-primary mb-6"><FilePlus class="size-5" /> Nieuwe inkooporder</RouterLink>

      <section class="mb-5">
        <h2 class="text-base-content/70 mb-2 text-sm font-semibold">Inkooporders</h2>
        <ul v-if="supplier.purchase_orders.length" class="bg-base-100 rounded-box divide-base-200 divide-y shadow-sm">
          <li v-for="o in supplier.purchase_orders" :key="o.id">
            <RouterLink :to="`/inkoop/${o.id}`" class="flex items-center gap-3 p-4">
              <span class="min-w-0 flex-1">
                <span class="block truncate font-medium">{{ o.number ?? 'Concept-inkooporder' }}</span>
                <span class="text-base-content/60 text-sm">{{ date(o.created_at) }}<template v-if="o.expected_on"> · verwacht {{ date(o.expected_on) }}</template></span>
              </span>
              <StatusBadge type="purchase" :status="o.status" />
              <ChevronRight class="size-4 opacity-40" />
            </RouterLink>
          </li>
        </ul>
        <p v-else class="text-base-content/50 text-sm">Nog geen inkooporders.</p>
      </section>

      <section class="mb-5">
        <h2 class="text-base-content/70 mb-2 text-sm font-semibold">Artikelen met deze voorkeursleverancier</h2>
        <ul v-if="supplier.items.length" class="bg-base-100 rounded-box divide-base-200 divide-y shadow-sm">
          <li v-for="i in supplier.items" :key="i.id">
            <RouterLink :to="`/artikelen/${i.id}`" class="flex items-center gap-3 p-4">
              <span class="min-w-0 flex-1 truncate font-medium">{{ [i.brand, i.name].filter(Boolean).join(' ') }}</span>
              <ChevronRight class="size-4 opacity-40" />
            </RouterLink>
          </li>
        </ul>
        <p v-else class="text-base-content/50 text-sm">Stel bij een artikel een voorkeursleverancier in om hem hier te zien en snel bij te bestellen.</p>
      </section>

      <button class="btn btn-ghost text-error mt-4 self-center" @click="archive"><Trash2 class="size-4" /> Leverancier archiveren</button>
    </template>
  </main>
</template>
