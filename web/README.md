# streepje beheer (web)

De beheerpagina van streepje op het web, voor wie de app niet gebruikt maar de cijfers
wel nodig heeft, zoals de penningmeester. **Fase 1: alleen kijken en exporteren.**

- Inloggen met een e-mailadres en een link, zonder wachtwoord.
- De groepen waar het adres aan gekoppeld is, met per groep de lijsten.
- Per lijst: totalen per persoon, het logboek (te filteren) en twee exports:
  de penningmeester (`.csv`, per tertaal) en het logboek (`.xlsx`).
- Een streep weghalen of iets wijzigen kan hier niet, en komt hier ook nooit.

Het is een losse kleine site (Vite + React). Hij gebruikt de rekencode uit `../src/lib`
(totalen, logboek, penningmeester-export, xlsx), zodat een export op het web precies zo
rekent als op de telefoon. Alleen de omzetting van databaserijen staat er nog een keer
(`src/rows.ts`, een kopie van wat `src/lib/sync.ts` doet); verandert een kolom, pas dan
allebei aan.

## Hoe de pagina leest

Alleen via de functies uit `../supabase/024-web-beheer.sql` (`web_groups`, `web_sessions`,
`web_session`, `web_entries`). De pagina heeft geen rechten op de tabellen zelf, en krijgt
nooit een groepscode of een lijstcode te zien. Een adres leest pas na de eerste keer
inloggen, en alleen in de groep(en) waar een groepsbeheerder het aan gekoppeld heeft, in de
app onder Beheer › Groep › Beheer op het web.

## Verversen

Een lijst wordt één keer helemaal opgehaald. Daarna vraagt de pagina elke halve minuut om een
"stempel" (`web_session_stamp`, een paar tientallen tekens), alleen zolang het tabblad in beeld is.
Is de stempel anders, dan haalt hij de lijst opnieuw op. Dat is goedkoop (ongeveer 1 MB per dag met
de pagina open) en vangt ook streepjes die een telefoon pas dagen later verstuurt.
Ontbreekt de stempel op de server (migratie `025-web-stempel.sql` nog niet gedraaid), dan werkt
de pagina nog steeds: dan ververst hij alleen met de knop, en na een minuut terug in beeld.

## Draaien

```powershell
cd web
npm install
Copy-Item .env.example .env   # en vul de twee waarden in
npm run dev                   # lokaal proberen
npm run build                 # maakt dist/, losse bestanden voor een server
npm test                      # bewijst de leesweg tegen een lokale Postgres
```

`.env` bevat alleen de URL en de **publishable** sleutel (`sb_publishable_...`). Die zijn
bedoeld om in een pagina te staan. Zet hier nooit een `sb_secret_`- of `service_role`-sleutel
neer: de pagina weigert te starten als ze er toch een vindt.

De waarden zijn dezelfde als `EXPO_PUBLIC_SUPABASE_URL` en
`EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` van de app.

## Online zetten

`dist/` bestaat uit losse bestanden en heeft geen server nodig. De paden zijn relatief
(`base: './'`), dus de map kan op elke plek staan, bijvoorbeeld op
`https://scoutingjwf.nl/streepje-beheer/`. Zet de bestanden van `dist/` daar neer. Bouw eerst
met de echte waarden in `.env`: ze worden bij het bouwen in de pagina gezet.

## In Supabase instellen (door de beheerder van het project)

1. **Authentication › Sign In / Providers**: inloggen met e-mail aan. Laat anonieme
   toestellen aan staan, de app heeft ze nodig.
2. **Authentication › URL Configuration**: het adres van de pagina (bijvoorbeeld
   `https://scoutingjwf.nl/streepje-beheer/`) toevoegen aan *Redirect URLs*. Zonder dat
   stuurt de link uit de mail naar het verkeerde adres.
3. **Eigen mailverzending** (Authentication › SMTP). De ingebouwde mailverzending van
   Supabase is sterk begrensd en bedoeld om uit te proberen; voor echte inlogmails is een
   eigen afzender nodig.
4. **Mailtekst** (Authentication › Email Templates): de sjablonen *Magic Link* en *Confirm
   signup* zijn Engels. Voor een adres dat nog nooit is ingelogd stuurt Supabase *Confirm
   signup*, voor een bekend adres *Magic Link*. Pas beide aan in het Nederlands, met dezelfde
   knop naar `{{ .ConfirmationURL }}`.
5. Migratie `024-web-beheer.sql` draaien, na 022 en 023.

Elk e-mailadres kan een inloglink aanvragen, en daarmee een account krijgen. Zo'n account
heeft geen enkel recht tot een groepsbeheerder het adres koppelt, en de pagina verklapt niet
welke adressen gekoppeld zijn.

## Aanpassen (recht 2)

Een adres met recht 2 of hoger ziet bij een lijst twee extra tabbladen: **Menu en prijzen** en **Leden**
(bij een evenement **Personen**). Daar wijzig je naam, prijs, kolom van de penningmeester en soort van een
item, haal je een item weg of voeg je er een toe, en hernoem je mensen, pas je een toevoeging aan, haal je
iemand van de lijst of zet je hem terug. Alleen wat je veranderde gaat naar de server, zodat een wijziging van
de naam niet de prijs overschrijft die intussen op de iPad is aangepast.

Strepen weghalen en correcties kunnen hier nooit, in geen enkel recht. Betalingen en afsluiten komen pas bij
recht 3. De server (`supabase/027-web-schrijven.sql`) controleert het recht en alle waarden zelf, en voegt
samen met wat de telefoons sturen (026), dus een betaling van de iPad raakt niet kwijt door een wijziging
op het web.

## Betalingen, afsluiten en de ledenlijst (recht 3)

Een adres met recht 3 mag daarnaast:

- **Een betaling vastleggen of terugboeken** bij een persoon (open de persoon via Totalen). Een betaling is een
  bedrag erbij, geen nieuwe stand: ook een betaling die de bar-iPad intussen zelf vastlegde telt mee. Elk verzoek
  heeft een eigen nummer, en een herhaling na een mislukte verzending houdt hetzelfde nummer, zodat een betaling
  die toch was aangekomen niet dubbel telt. Er wordt altijd eerst om bevestiging gevraagd, met naam en bedrag.
  Onder het formulier staat het **betalingslogboek** van die persoon: elke wijziging van het betaalde bedrag, ook
  vanaf een telefoon, met wanneer, hoeveel, het totaal daarna en wie (e-mailadres of naam van het toestel). Het
  logboek begint op het moment dat 028 is gedraaid. Als vervolgidee: de app zou het logboek ook kunnen tonen.
- **Een lijst afsluiten en weer openen**, met de knop naast Open/Afgesloten.
- **De ledenlijst beheren**, via de knop Ledenlijst bij de groep: namen toevoegen, hernoemen, van speltak
  veranderen, weghalen en terugzetten, en speltakken toevoegen, hernoemen en weghalen. Alleen namen en
  speltak, geen telefoonnummers of adressen.

Strepen weghalen en correcties kunnen hier nooit, in geen enkel recht. De server (`supabase/028-web-fase3.sql`)
controleert het recht en alle waarden zelf.

## Voorraad

Bij elke groep staat een knop **Voorraad** (migratie `031-voorraad.sql`). Iedereen met een recht ziet daar
per periode tussen twee tellingen wat er op is tegenover wat er gestreept is, per kolom van de penningmeester,
met het verschil in euro's, de marge en de export (CSV). Met recht 2 of 3 kun je ook tellen, inkoop en
afboekingen invoeren, een regel wegstrepen en producten beheren. Een regel wordt nooit aangepast, alleen
weggestreept; de server zet er het e-mailadres bij. De rekensom is dezelfde als in de app (`src/lib/stock.ts`).
