import { reactive } from 'vue';

// Gedeelde staat van de app-shell: de menulade (mobiel) en het snel-aanmaakmenu.
export const ui = reactive({
  menuOpen: false,
  createOpen: false,
});

// De spraakassistent luistert naar dit event; zo kan elke knop hem openen.
export const VOICE_EVENT = 'vakwerk:spraakassistent';
export function openVoiceAssistant() {
  ui.createOpen = false;
  ui.menuOpen = false;
  window.dispatchEvent(new Event(VOICE_EVENT));
}
