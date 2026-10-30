import type { Component } from 'vue';
import {
  CalendarDays,
  ClipboardList,
  FileText,
  LayoutDashboard,
  Package,
  Receipt,
  ShoppingCart,
  Truck,
  UserCog,
  Users,
} from 'lucide-vue-next';
import { state } from './session';

export type NavLink = { to: string; label: string; icon: Component; exact?: boolean; show?: () => boolean };
export type NavGroup = { label?: string; links: NavLink[] };

// Hoofdmenu, gegroepeerd zoals het werk loopt: verkopen → uitvoeren → inkopen.
// Bedrijfsgegevens en Instellingen zitten in het accountmenu bovenin de zijbalk.
export const navGroups: NavGroup[] = [
  {
    links: [{ to: '/', label: 'Dashboard', icon: LayoutDashboard, exact: true }],
  },
  {
    label: 'Verkoop',
    links: [
      { to: '/klanten', label: 'Klanten', icon: Users },
      { to: '/offertes', label: 'Offertes', icon: FileText },
      { to: '/facturen', label: 'Facturen', icon: Receipt, show: () => state.settings.facturatie.invoicing },
    ],
  },
  {
    label: 'Uitvoering',
    links: [
      { to: '/projecten', label: 'Projecten', icon: ClipboardList },
      { to: '/planning', label: 'Planning', icon: CalendarDays, show: () => state.settings.planning.enabled },
      { to: '/medewerkers', label: 'Medewerkers', icon: UserCog },
    ],
  },
  {
    label: 'Inkoop',
    links: [
      { to: '/artikelen', label: 'Artikelen & tarieven', icon: Package },
      { to: '/inkoop', label: 'Inkooporders', icon: ShoppingCart, show: () => state.settings.inkoop.suppliers },
      { to: '/leveranciers', label: 'Leveranciers', icon: Truck, show: () => state.settings.inkoop.suppliers },
    ],
  },
];

export function visibleGroups(): NavGroup[] {
  return navGroups
    .map((group) => ({ ...group, links: group.links.filter((link) => link.show?.() ?? true) }))
    .filter((group) => group.links.length);
}

export function isActive(link: Pick<NavLink, 'to' | 'exact'>, path: string) {
  return link.exact ? path === link.to : path === link.to || path.startsWith(`${link.to}/`);
}
