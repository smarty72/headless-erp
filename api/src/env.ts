function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Omgevingsvariabele ${name} ontbreekt (zie .env.example)`);
  return value;
}

export const env = {
  supabaseUrl: required('SUPABASE_URL'),
  // Publishable (anon) key: elke query draait met het JWT van de gebruiker, dus RLS geldt altijd.
  supabaseKey: required('SUPABASE_PUBLISHABLE_KEY'),
  port: Number(process.env.PORT ?? 3000),
  // Frontends die de API vanuit de browser mogen aanroepen (komma-gescheiden).
  webOrigins: (process.env.WEB_ORIGIN ?? 'http://localhost:5173').split(',').map((o) => o.trim()),
  anthropicApiKey: process.env.ANTHROPIC_API_KEY,
  anthropicModel: process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-5-5',
  // Optioneel: natuurlijke stem voor de spraakassistent. Zonder sleutel leest de browser voor.
  elevenLabsApiKey: process.env.ELEVENLABS_API_KEY,
  elevenLabsVoiceId: process.env.ELEVENLABS_VOICE_ID ?? '21m00Tcm4TlvDq8ikWAM',
  // Alleen op de server: nodig om inlogaccounts voor medewerkers aan te maken. Nooit in de browser gebruiken.
  supabaseSecretKey: process.env.SUPABASE_SECRET_KEY,
  // Adres waarop klanten de app bereiken, voor links in mails (bijv. https://app.vakwerk.nl). Standaard het eerste WEB_ORIGIN.
  publicWebUrl: process.env.PUBLIC_WEB_URL,
  // Optioneel: offertes en facturen mailen via Brevo. MAIL_FROM_EMAIL moet in Brevo als afzender zijn geverifieerd;
  // antwoorden gaan naar het e-mailadres van de organisatie (Reply-To).
  brevoApiKey: process.env.BREVO_API_KEY,
  mailFromEmail: process.env.MAIL_FROM_EMAIL,
  elevenLabsModel: process.env.ELEVENLABS_MODEL ?? 'eleven_flash_v2_5',
};
