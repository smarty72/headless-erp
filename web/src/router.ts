import { createRouter, createWebHistory } from 'vue-router';
import { initSession, loadCurrentTenant, loadTenants, state } from './lib/session';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    // Openbaar: de ontvanger van een offerte opent deze link zonder account.
    { path: '/o/:token', component: () => import('./views/PortalQuoteView.vue'), props: true, meta: { public: true } },
    { path: '/login', component: () => import('./views/LoginView.vue'), meta: { public: true } },
    { path: '/welkom', component: () => import('./views/OnboardingView.vue') },
    { path: '/', component: () => import('./views/DashboardView.vue') },
    { path: '/aan-het-werk', component: () => import('./views/WorkView.vue') },
    { path: '/klanten', component: () => import('./views/CustomersView.vue') },
    { path: '/klanten/nieuw', component: () => import('./views/CustomerFormView.vue') },
    { path: '/klanten/:id', component: () => import('./views/CustomerView.vue'), props: true },
    { path: '/klanten/:id/bewerken', component: () => import('./views/CustomerFormView.vue'), props: true },
    { path: '/artikelen', component: () => import('./views/ItemsView.vue') },
    { path: '/artikelen/nieuw', component: () => import('./views/ItemFormView.vue') },
    { path: '/artikelen/:id', component: () => import('./views/ItemFormView.vue'), props: true },
    { path: '/leveranciers', component: () => import('./views/SuppliersView.vue') },
    { path: '/leveranciers/nieuw', component: () => import('./views/SupplierFormView.vue') },
    { path: '/leveranciers/:id', component: () => import('./views/SupplierView.vue'), props: true },
    { path: '/leveranciers/:id/bewerken', component: () => import('./views/SupplierFormView.vue'), props: true },
    { path: '/inkoop', component: () => import('./views/PurchaseOrdersView.vue') },
    { path: '/inkoop/nieuw', component: () => import('./views/PurchaseOrderView.vue') },
    { path: '/inkoop/:id', component: () => import('./views/PurchaseOrderView.vue'), props: true },
    { path: '/offertes', component: () => import('./views/QuotesView.vue') },
    { path: '/offertes/nieuw', component: () => import('./views/QuoteView.vue') },
    { path: '/offertes/:id', component: () => import('./views/QuoteView.vue'), props: true },
    { path: '/medewerkers', component: () => import('./views/EmployeesView.vue') },
    { path: '/medewerkers/nieuw', component: () => import('./views/EmployeeFormView.vue') },
    { path: '/medewerkers/:id', component: () => import('./views/EmployeeFormView.vue'), props: true },
    { path: '/planning', component: () => import('./views/PlanningView.vue') },
    { path: '/projecten', component: () => import('./views/JobsView.vue') },
    { path: '/projecten/:id', component: () => import('./views/JobView.vue'), props: true },
    { path: '/opdrachten/nieuw', redirect: (to) => ({ path: '/offertes/nieuw', query: to.query }) },
    { path: '/opdrachten', redirect: '/projecten' },
    { path: '/opdrachten/:id', redirect: (to) => ({ path: `/projecten/${to.params.id}`, query: to.query }) },
    { path: '/facturen', component: () => import('./views/InvoicesView.vue') },
    { path: '/facturen/:id', component: () => import('./views/InvoiceView.vue'), props: true },
    { path: '/bedrijf', component: () => import('./views/CompanyView.vue') },
    { path: '/instellingen', component: () => import('./views/SettingsView.vue') },
    { path: '/instellingen/email', component: () => import('./views/EmailTemplatesView.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
  scrollBehavior: () => ({ top: 0 }),
});

// Niet ingelogd → login. Ingelogd zonder bedrijf → onboarding.
router.beforeEach(async (to) => {
  await initSession();
  if (to.meta.public) return state.session && to.path === '/login' ? '/' : true;
  if (!state.session) return { path: '/login', query: to.fullPath === '/' ? {} : { terug: to.fullPath } };

  try {
    const tenants = await loadTenants();
    if (tenants.length === 0 && to.path !== '/welkom') return '/welkom';
    // Uitgezette onderdelen (Instellingen) zijn ook niet via de URL te bereiken.
    if (tenants.length > 0) {
      await loadCurrentTenant();
      const off = (prefix: string) => to.path === prefix || to.path.startsWith(`${prefix}/`);
      if (!state.settings.verkoop.time_tracking && off('/aan-het-werk')) return '/';
      if (!state.settings.facturatie.invoicing && off('/facturen')) return '/';
      if (!state.settings.planning.enabled && off('/planning')) return '/';
      if (!state.settings.inkoop.suppliers && (off('/inkoop') || off('/leveranciers'))) return '/';
    }
  } catch {
    // API onbereikbaar: laat de pagina zelf de fout tonen.
  }
  return true;
});
