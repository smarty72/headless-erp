# HeadlessERP

Een API-first ERP voor zelfstandigen en kleine bedrijven (schilders, tuinarchitecten, timmerlieden). Elk kanaal (web, mobiel, WhatsApp, spraak, AI) praat met dezelfde API. Bedrijfsregels en rechten zitten in de database.

## Opbouw

| Map | Inhoud |
| --- | --- |
| `supabase/migrations` | Het schema: een vaste kern, JSONB-velden per branche, Row Level Security en het definitief maken van facturen |
| `supabase/tests/database` | pgTAP-tests die bewijzen dat bedrijven van elkaar gescheiden zijn en dat facturen kloppen |
| `api` | Node.js-API (Hono + OpenAPI). Elke query draait met het token van de gebruiker, dus RLS geldt altijd |
| `web` | Web-app "Vakwerk" (Vue 3, daisyUI, mobile first): onboarding, dashboard, klanten, artikelen, orders, projecten met taken/planning, facturen en betalingen |

## Principes

- **Multi-tenancy:** elke rij heeft een `tenant_id` en de primaire sleutel is `(tenant_id, id)`. Daardoor kan een foreign key nooit naar data van een ander bedrijf wijzen. RLS geeft toegang via `memberships`.
- **Rollen:** `owner`, `admin` en `medewerker` mogen schrijven, een `boekhouder` mag alleen lezen.
- **Branche-flexibiliteit:** extra velden staan in `attributes jsonb` en worden beschreven in `field_definitions`. Een definitie zonder `tenant_id` is een branche-template.
- **Orders en facturen:** een bevestigde offerte is de order. Iedere factuur wordt vanuit zo'n bevestigde order gemaakt; `finalize_invoice` kent een doorlopend nummer zonder gaten toe, rekent btw per tarief uit en legt de klantgegevens vast. Daarna kan de factuur niet meer worden gewijzigd; corrigeren gaat met een creditfactuur.
- **Artikelen en voorraad:** arbeid, materialen en overige posten in `items`, met merk, artikelcode en btw-tarief (prijzen exclusief btw). Voor materialen kun je voorraad bijhouden: `stock_movements` is een grootboek van onveranderlijke mutaties en `stock_quantity` het saldo. Materiaalverbruik op een opdracht boekt automatisch af. `low_stock_items` toont artikelen onder de minimumvoorraad.
- **Onboarding:** branches staan als data in `industries` (met voorgesteld uurtarief en btw op arbeid). `onboard_tenant` maakt bedrijf, lidmaatschap en standaardartikelen in één transactie. Logo's staan in de Storage-bucket `logos` onder `<tenant_id>/`.
- **Werkstroom:** offerte → bevestigde order → optioneel project → factuur → betaling. Alleen een order met arbeidsregels maakt een project aan. Elke arbeids-orderregel wordt een projecttaak; meerdere taken mogen naar dezelfde orderregel verwijzen. Materiaalregels worden rechtstreeks aan de order gekoppeld en worden geen projecttaak. Uren kunnen per taak worden geregistreerd, met een notitie die ook op de factuur komt. Bij factureren volgens de order blijven afgesproken aantallen leidend; bij nacalculatie worden werkelijk geboekte uren en materiaal per orderregel opgeteld. De projectplanning werkt met taken die kunnen worden ingepland en afgevinkt.
- **Events:** elke belangrijke wijziging komt in `events` terecht. Dat is de basis voor webhooks, notificaties en AI-kanalen.

## Lokaal ontwikkelen

Vereist: Docker en Node.js 22 of hoger.

```bash
npx supabase start          # lokale Postgres, Auth en REST
npx supabase test db        # databasetests
cd api
cp .env.example .env        # vul de waarden uit `npx supabase status` in
npm install
cd ../web
npm install
cd ..
npm run dev                 # API op :3000 en web-app op :5173
```

Zet in `web/.env` de variabelen `VITE_SUPABASE_URL` en
`VITE_SUPABASE_PUBLISHABLE_KEY` uit `npx supabase status`. De API gebruikt de
waarden uit `api/.env`.

Voor de integratietests van de API: `cd api` en `npm test`.
Voer API-integratietests en pgTAP-databasetests alleen uit tegen een wegwerp- of lokale database; de tests maken gebruikers en facturen aan en horen niet tegen productie te draaien.

De API staat verzoeken van `WEB_ORIGIN` toe (standaard `http://localhost:5173`, meerdere origins kommagescheiden). Na het inloggen leidt de app nieuwe gebruikers naar `/welkom`: branche kiezen, bedrijfsgegevens met logo, tarieven en betaaltermijn. Daarna volgt het dashboard.

Zet in Supabase onder Authentication > URL Configuration de **Site URL** op het adres van de web-app, anders wijst de bevestigingsmail naar de verkeerde plek.

### Spraakassistent en locatievoorstellen

De spraakassistent gebruikt browser-spraakherkenning en Anthropic Claude Sonnet 5.5 om een voorstel te maken voor een klant, opdracht, conceptofferte of timer. Er wordt niets opgeslagen of gestart voordat je het voorstel bevestigt. Voeg hiervoor `ANTHROPIC_API_KEY` toe aan `api/.env` (optioneel `ANTHROPIC_MODEL`, standaard `claude-sonnet-5-5`) en herstart de API. Bewaar de sleutel alleen op de API-server; zet hem niet in `web/.env`.

De opdrachttekst en een beperkte bedrijfscontext (klantnamen, open opdrachten en artikelcatalogus) worden naar Anthropic gestuurd. Spraakherkenning werkt in browsers met de Web Speech API; als die ontbreekt, kun je de opdracht typen.

Locatievoorstellen zijn standaard uit. Schakel ze in via **Locatievoorstellen inschakelen** en geef de browser locatietoegang. Als je browser binnen 200 meter van een klant komt, kun je een bestaande open opdracht starten of een nieuwe opdracht voor die klant openen. Locatie wordt alleen gevolgd zolang de app open is; achtergrondtracking is niet actief. Voor de afstandscontrole worden adressen naar OpenStreetMap Nominatim gestuurd. De huidige GPS-coördinaten verlaten de browser niet. Dit is bedoeld voor beperkt gebruik; gebruik voor veel adressen of intensief productiegebruik een eigen geocoder of een provider met passende gebruiksvoorwaarden.

## Supabase-project

Productie draait in het project `headless-erp` (`xwbkyninahaibmtqfkhs`, regio eu-central-1 Frankfurt). Om dit project aan de Supabase CLI te koppelen en nieuwe migraties uit te rollen:

```bash
npx supabase link --project-ref xwbkyninahaibmtqfkhs
npx supabase db push
```

## API

| Methode | Pad | Doel |
| --- | --- | --- |
| GET | `/health` | Healthcheck |
| GET | `/openapi.json` | OpenAPI 3.1-specificatie; hieruit worden clients en AI-tools gegenereerd |
| GET | `/me/tenants` | Bedrijven waar de gebruiker lid van is, met de rol |
| GET | `/industries` | Branches met voorgesteld uurtarief en btw op arbeid |
| POST | `/onboarding` | Bedrijf in één keer neerzetten: gegevens, owner, uurtarief en voorrijkosten |
| GET | `/tenants/{tenantId}` | Bedrijfsgegevens met logo-URL |
| POST | `/tenants/{tenantId}/logo` | Logo uploaden (multipart, veld `file`, max 2 MB) |
| POST | `/tenants` | Nieuw bedrijf aanmaken; de aanroeper wordt owner |
| GET | `/tenants/{tenantId}/overview` | Kerncijfers voor het dashboard (lopende timer, open projecten, openstaand bedrag) |
| PATCH | `/tenants/{tenantId}` | Bedrijfsgegevens en betaaltermijn bijwerken |
| GET/POST | `/tenants/{tenantId}/customers` | Klanten (zoeken met `search`) |
| GET/PATCH/DELETE | `/tenants/{tenantId}/customers/{id}` | Klant met orders, projecten en facturen; DELETE archiveert |
| GET/POST | `/tenants/{tenantId}/items` | Artikelen (arbeid, materiaal); filters `kind`, `search`, `low_stock=true` |
| GET/PATCH/DELETE | `/tenants/{tenantId}/items/{itemId}` | Artikel bekijken, bijwerken (niet de voorraad) of archiveren |
| GET/POST | `/tenants/{tenantId}/items/{itemId}/stock-movements` | Voorraadmutaties bekijken en boeken (inkoop, correctie, retour) |
| GET/POST | `/tenants/{tenantId}/quotes` | Orders/offertes met totalen; concept aanmaken met regels |
| GET/PATCH/DELETE | `/tenants/{tenantId}/quotes/{id}` | Order/offerte; aanpassen en verwijderen alleen als concept |
| POST | `/tenants/{tenantId}/quotes/{id}/send`, `/accept`, `/decline` | Versturen, bevestigen (maakt alleen bij arbeidsregels een project), afwijzen |
| POST | `/tenants/{tenantId}/quotes/{id}/invoice` | Conceptfactuur vanuit een bevestigde order |
| GET | `/tenants/{tenantId}/projects` | Projecten met optionele filters `status`, `customer_id` en `search` |
| GET/PATCH | `/tenants/{tenantId}/projects/{id}` | Project met taken, uren, materiaal en facturen; status/planning wijzigen |
| POST/PATCH | `/tenants/{tenantId}/projects/{id}/tasks[/{taskId}]` | Arbeidstaak toevoegen op een orderregel of afvinken; meerdere taken per regel zijn toegestaan |
| POST/PATCH/DELETE | `/tenants/{tenantId}/projects/{id}/time-entries[/{entryId}]` | Uren registreren of aanpassen, gekoppeld aan een projecttaak |
| POST/DELETE | `/tenants/{tenantId}/projects/{id}/materials[/{usageId}]` | Materiaal boeken op een orderregel of als meerwerk (boekt voorraad af) |
| GET | `/tenants/{tenantId}/timer` | Lopende timer van de gebruiker |
| POST | `/tenants/{tenantId}/timer/start`, `/timer/stop` | Timer starten met `project_id`, optioneel `project_task_id` en `note`; stoppen rondt af op een kwartier |
| GET | `/tenants/{tenantId}/invoices` | Facturen (`status=open`); nieuwe facturen ontstaan vanuit een bevestigde order |
| GET/PATCH/DELETE | `/tenants/{tenantId}/invoices/{id}` | Factuur; regels bewerken en verwijderen alleen als concept |
| POST | `/tenants/{tenantId}/invoices/{id}/finalize` | Definitief: nummer, datum, vervaldatum volgens betaaltermijn |
| POST | `/tenants/{tenantId}/invoices/{id}/payments` | Betaling vastleggen |
| GET | `/tenants/{tenantId}/field-definitions` | Branchevelden en eigen velden van het bedrijf |

Authenticatie loopt via een Supabase-JWT in de header `Authorization: Bearer <token>`.
