/**
 * Proeft dat de site goed leest: de functies van migratie 024 op een echte
 * Postgres, door de code van de site heen, naar de gedeelde rekencode.
 *
 *     cd web
 *     npm test
 *
 * Wat hier bewezen wordt: 2500 turven komen in drie stukken binnen zonder dubbele
 * of gemiste, de totalen komen overeen met wat de database zelf telt, en de twee
 * exports lukken. Wat niet bewezen wordt: de browser, de inlogmail en Supabase
 * zelf (PostgREST). Dat vraagt de echte server.
 *
 * Draait schema.sql, 019, 022, 023 en 024 op PGlite (Postgres in WebAssembly),
 * net als supabase/test/web-beheer.mjs. Zie daar voor de omgevingsvariabele PGLITE.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  addMenuItem,
  addPayment,
  addRosterMember,
  addSection,
  editMenuItem,
  editPerson,
  editRosterMember,
  fetchEvent,
  fetchPaymentLog,
  fetchRoster,
  fetchStamp,
  paidBy,
  PAGE,
  removeSection,
  renameSection,
  setClosed,
  type Rpc,
} from '../src/event';
import { itemForm, itemPatch, newItem, opFor, paymentCents, personForm, personPatch } from '../src/edit';
import { buildLogLines } from '../../src/lib/log';
import { buildLogXlsx } from '../../src/lib/log-xlsx';
import { eventTotalCents, personItemCount, personLines, personTotalCents } from '../../src/lib/totals';
import { buildTreasurerCsv, periodsInEvent } from '../../src/lib/treasurer';
import { buildPersonRows } from '../src/person';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const pgliteDir =
  process.env.PGLITE ??
  join('C:', 'Users', 'jaimy', 'Desktop', 'Claude', 'scoutingapp', 'node_modules', '@electric-sql', 'pglite');
const { PGlite } = await import(pathToFileURL(join(pgliteDir, 'dist', 'index.js')).href);

const db = new PGlite();
let passed = 0;
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? '  ok ' : ' FAIL'}  ${name}${ok ? '' : extra ? '  -> ' + extra : ''}`);
};

const IPAD = '00000000-0000-0000-0000-0000000000a1';
const DENNIS = '00000000-0000-0000-0000-0000000000d1';

await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema auth;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, is_anonymous boolean not null default false);
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('test.uid', true), '')::uuid;
$$;
grant usage on schema auth to anon, authenticated;
grant usage on schema public to anon, authenticated;
create publication supabase_realtime;
insert into auth.users (id, email, email_confirmed_at, is_anonymous) values
  ('${IPAD}', null, null, true),
  ('${DENNIS}', 'dennis@voorbeeld.nl', now(), false);
`);
const run = (file: string) => db.exec(readFileSync(join(root, 'supabase', file), 'utf8'));
await run('schema.sql');
await run('018-rondjes.sql');
await run('019-group-roster.sql');
await run('022-groep-beheer.sql');
await run('023-lijst-afsluiten.sql');
await db.exec(`grant all on all tables in schema public to authenticated; grant execute on all functions in schema public to authenticated;`);
await run('024-web-beheer.sql');
await run('025-web-stempel.sql');
await run('026-geen-overschrijven.sql');
await run('027-web-schrijven.sql');
await run('028-web-fase3.sql');
await run('029-web-lijst-zonder-groep.sql');

async function as(uid: string, sql: string, params: unknown[] = []) {
  await db.exec(`set role authenticated; select set_config('test.uid', '${uid}', false);`);
  try {
    return await db.query(sql, params);
  } finally {
    await db.exec(`reset role; select set_config('test.uid', '', false);`);
  }
}

// -- opzet: een lopende rekening over een half jaar, met een gast bij een lid
await as(IPAD, `select public.create_group('g', 'Barploeg', 'K4P7QX')`);
await as(IPAD, `select public.create_session('zomer', 'ZOMERX', 'Lopende rekening 2026', 'tab')`);
await as(IPAD, `update public.sessions set group_id = 'g' where id = 'zomer'`);
await as(IPAD, `select public.invite_web_access('g', 'dennis@voorbeeld.nl', 3)`);
await as(DENNIS, `select public.claim_web_access()`);
await db.exec(`
insert into public.session_people (id, session_id, name, note, billing, guest_of, paid_cents, paid_at) values
  ('p1', 'zomer', 'Anne de Vries', null, 'invoice', null, 5000, '2026-10-01 12:00:00+00'),
  ('p2', 'zomer', 'Bram Jansen', null, 'invoice', null, 0, null),
  ('p3', 'zomer', 'Zoë Émile', 'Welpen', 'invoice', null, 0, null),
  ('p4', 'zomer', 'Pieter (gast)', 'Scouting Zwolle', 'invoice', 'p2', 0, null);
insert into public.session_items (id, session_id, name, price_cents, category, ledger) values
  ('i1', 'zomer', 'Pils', 150, 'drink', 'bier'),
  ('i2', 'zomer', 'Speciaalbier', 250, 'drink', 'bier-speciaal'),
  ('i3', 'zomer', 'Cola', 100, 'drink', 'fris'),
  ('i4', 'zomer', 'BBQ-pakket', 600, 'food', null);
insert into public.order_entries (id, session_id, person_id, item_id, delta, device_id, device_name, price_cents, round_id, for_person_id, created_at) values
  ('rd1', 'zomer', 'p1', 'i1', 1, 'dev', 'Bar-iPad', 150, 'r1', 'p2', '2026-11-10 21:00:00+00'),
  ('rd2', 'zomer', 'p1', 'i1', 1, 'dev', 'Bar-iPad', 150, 'r1', 'p3', '2026-11-10 21:00:00+00'),
  ('rd3', 'zomer', 'p1', 'i1', 1, 'dev', 'Bar-iPad', 150, 'r1', 'p1', '2026-11-10 21:00:00+00'),
  ('cor1', 'zomer', 'p2', 'i2', -1, 'dev', 'Telefoon Sanne', 250, null, null, '2026-11-11 09:00:00+00');
insert into public.order_entries (id, session_id, person_id, item_id, delta, device_id, device_name, price_cents, created_at)
select 'e' || lpad(n::text, 5, '0'), 'zomer', 'p' || (1 + n % 4), 'i' || (1 + n % 4), 1, 'dev', 'Bar-iPad',
       (array[150, 250, 100, 600])[1 + n % 4],
       timestamptz '2026-07-01 18:00:00+00' + (n / 3) * interval '4 hours'   -- drie met dezelfde tijd; loopt van juli tot half november, over twee tertalen
  from generate_series(1, 2500) n;
`);

// -- de aanroep zoals Supabase hem zou doen, maar naar de lokale database
const rpc: Rpc = async (fn, args) => {
  try {
    if (fn === 'web_session') {
      const r = await as(DENNIS, `select public.web_session($1) as r`, [args.p_session_id]);
      return { data: r.rows[0].r, error: null };
    }
    if (fn === 'web_entries') {
      const r = await as(
        DENNIS,
        `select public.web_entries(p_session_id => $1, p_after_at => $2::timestamptz, p_after_id => $3, p_limit => $4) as r`,
        [args.p_session_id, args.p_after_at, args.p_after_id, args.p_limit]
      );
      return { data: r.rows[0].r, error: null };
    }
    if (fn === 'web_session_stamp') {
      const r = await as(DENNIS, `select public.web_session_stamp($1) as r`, [args.p_session_id]);
      return { data: r.rows[0].r, error: null };
    }
    {
      const keys = Object.keys(args);
      const params = keys.map((k) => (typeof args[k] === 'object' && args[k] !== null ? JSON.stringify(args[k]) : args[k]));
      const r = await as(DENNIS, `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, params);
      return { data: r.rows[0].r, error: null };
    }
  } catch (error) {
    return { data: null, error };
  }
};

let calls = 0;
const counting: Rpc = (fn, args) => {
  if (fn === 'web_entries') calls++;
  return rpc(fn, args);
};

console.log('de site leest een lijst');
const event = await fetchEvent(counting, 'zomer');

const EXTRA = 4; // het rondje (3) en de correctie (1)
const TOTAL = 2500 + EXTRA;
check(`alle ${TOTAL} turven komen binnen`, event.entries.length === TOTAL, String(event.entries.length));
check(
  `in drie stukken van ${PAGE}, zonder dubbele (ook bij gelijke tijden)`,
  calls === 3 && new Set(event.entries.map((e) => e.id)).size === TOTAL,
  `${calls} aanroepen, ${new Set(event.entries.map((e) => e.id)).size} unieke`
);
check(
  'op tijd gesorteerd, oudste eerst',
  event.entries.every((e, i) => i === 0 || event.entries[i - 1].createdAt <= e.createdAt)
);
check('de tijden zijn echte tijden', event.entries.every((e) => Number.isFinite(e.createdAt)));
check('de velden van een rondje komen mee', event.entries.filter((e) => e.roundId === 'r1').length === 3 && event.entries.find((e) => e.id === 'rd1')?.forPersonId === 'p2');
check('personen en menu komen mee', event.people.length === 4 && event.menu.length === 4);
check(
  'de toevoeging van een gast en het lid dat hij vergezelt komen mee',
  event.people.find((p) => p.id === 'p4')?.note === 'Scouting Zwolle' && event.people.find((p) => p.id === 'p4')?.guestOf === 'p2'
);
check('de betaling komt mee', event.people.find((p) => p.id === 'p1')?.paidCents === 5000);
check('geen enkele code in wat de site te zien krijgt', !JSON.stringify(event).includes('K4P7QX') && !JSON.stringify(event).includes('ZOMERX'));

console.log('de totalen kloppen met de database');
{
  const sum = Number((await db.query(`select sum(delta * price_cents)::int as s from public.order_entries where session_id = 'zomer'`)).rows[0].s);
  check('het eindtotaal is wat de database zelf optelt', eventTotalCents(event) === sum, `${eventTotalCents(event)} tegen ${sum}`);
  // Zoals de app telt: wie het dronk (bij een rondje de ontvanger), per product op nul afgekapt.
  const perPerson = (await db.query(`select who as person_id, sum(greatest(0, q))::int as n from (select coalesce(for_person_id, person_id) as who, item_id, sum(delta) as q from public.order_entries where session_id = 'zomer' group by 1, 2) t group by who`)).rows as { person_id: string; n: number }[];
  check(
    'het aantal consumpties per persoon klopt',
    perPerson.every((row) => personItemCount(event, row.person_id) === row.n),
    JSON.stringify(perPerson)
  );
}

console.log('de exports');
{
  const periods = periodsInEvent(event);
  check('er zijn kwartalen om uit te kiezen', periods.length >= 2, periods.map((p) => p.label).join(', '));
  const newest = periods[0];
  const csv = buildTreasurerCsv(event, newest);
  const lines = csv.split('\n');
  const header = lines.find((line) => line.startsWith('Naam,'));
  check(
    'de penningmeester-export heeft de vaste kolommen',
    header === 'Naam,Toevoeging,Bier B,Bier SB/Wijn,Fris,Energie,Chips,Snoep,Overig,Totaal',
    header
  );
  const totalRow = lines.find((line) => line.startsWith('Totaal,'));
  const expected = event.entries
    .filter((e) => e.createdAt >= newest.from && e.createdAt <= newest.to)
    .reduce((sum, e) => sum + e.delta * (e.priceCents ?? 0), 0);
  check(
    `het totaal van ${newest.label} is wat de turven in die periode opleveren`,
    totalRow !== undefined && Number(totalRow.split(',').pop()) === expected / 100,
    `${totalRow} tegen ${expected / 100}`
  );
  check('het gastenregel staat onder het lid', csv.includes('incl. Pieter (gast)'), csv.split('\n').slice(0, 12).join(' | '));
}
{
  const bytes = buildLogXlsx(event);
  check('het logboek als Excel is een zipbestand', bytes[0] === 0x50 && bytes[1] === 0x4b && bytes.length > 1000, `${bytes.length} bytes`);
  const lines = buildLogLines(event);
  check('het logboek heeft een regel per turf en een per betaling', lines.length === TOTAL + 1, String(lines.length));
}

console.log('een persoon uitgeschreven');
{
  const find = (id: string) => event.people.find((p) => p.id === id)!;
  const anne = buildPersonRows(event, find('p1'));
  const bram = buildPersonRows(event, find('p2'));
  const sqlCount = async (id: string) =>
    Number(
      (
        await db.query(
          `select count(*)::int as n from public.order_entries where session_id = 'zomer' and (person_id = '${id}' or for_person_id = '${id}')`
        )
      ).rows[0].n
    );

  check(
    'elke streep van een persoon staat in zijn verhaal (en bij Anne ook de betaling)',
    anne.length === (await sqlCount('p1')) + 1 && bram.length === (await sqlCount('p2')),
    `${anne.length} en ${bram.length}`
  );
  check('nieuwste eerst', bram.every((r, i) => i === 0 || bram[i - 1].at >= r.at));
  check('de gever ziet "Rondje voor Bram" met het bedrag', anne.some((r) => r.kind === 'Rondje voor ' + find('p2').name && r.cents === 150));
  check('wie het kreeg ziet "Rondje van Anne" zonder bedrag', bram.some((r) => r.kind === 'Rondje van ' + find('p1').name && r.cents === null));
  check('een rondje voor jezelf is gewoon een rondje, met bedrag', anne.some((r) => r.kind === 'Rondje' && r.cents === 150));
  check('een correctie valt op, als min', bram.some((r) => r.kind === 'Correctie' && r.alert === true && r.quantity === -1 && r.cents === -250));
  check('de betaling staat erbij', anne.some((r) => r.kind === 'Betaling' && r.cents === 5000));
  check('het toestel staat erbij', bram.every((r) => r.device !== '' || r.kind === 'Betaling'));
  check(
    'de rekening per product telt op tot het totaal van de persoon, voor iedereen',
    event.people.every((p) => personLines(event, p.id).reduce((s, l) => s + l.lineCents, 0) === personTotalCents(event, p.id))
  );
  check(
    'wie een rondje kreeg betaalt het niet: het geld staat bij de gever',
    personTotalCents(event, 'p3') ===
      (await db.query(`select coalesce(sum(delta * price_cents), 0)::int as s from public.order_entries where session_id = 'zomer' and person_id = 'p3'`)).rows[0].s
  );
}

console.log('vanzelf verversen');
{
  const first = await fetchStamp(rpc, 'zomer');
  const second = await fetchStamp(rpc, 'zomer');
  check(
    'de stempel is er, en blijft gelijk zolang er niets verandert',
    first.supported && second.supported && first.stamp === second.stamp
  );
  await db.exec(`insert into public.order_entries (id, session_id, person_id, item_id, delta, device_id, price_cents, created_at) values ('nieuw1', 'zomer', 'p3', 'i3', 1, 'dev', 100, '2019-05-05 10:00:00+00')`);
  const third = await fetchStamp(rpc, 'zomer');
  check('een nieuwe streep, ook met een oude tijd, geeft een andere stempel', first.supported && third.supported && third.stamp !== first.stamp);

  const reloaded = await fetchEvent(rpc, 'zomer');
  check('en bij het opnieuw ophalen is de streep er', reloaded.entries.some((e) => e.id === 'nieuw1'));

  const missing = await fetchStamp(async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.web_session_stamp(p_session_id) in the schema cache' } }), 'zomer');
  check('zonder migratie 025 weet de pagina dat er geen stempel is, en geeft geen fout', missing.supported === false);

  let thrown = false;
  try {
    await fetchStamp(async () => ({ data: null, error: { code: '42501', message: 'permission denied for function web_session_stamp' } }), 'zomer');
  } catch {
    thrown = true;
  }
  check('een andere fout (geen toegang) wordt wel gemeld, niet als "niet ondersteund" behandeld', thrown);
}

console.log('aanpassen');
{
  const ev = await fetchEvent(rpc, 'zomer');
  const pils = ev.menu.find((i) => i.id === 'i1')!;
  const anne = ev.people.find((p) => p.id === 'p1')!;

  // -- de patch: alleen wat veranderde
  const same = itemPatch(pils, itemForm(pils));
  check('niets veranderd geeft een lege patch', same.ok && Object.keys(same.patch).length === 0);
  const price = itemPatch(pils, { ...itemForm(pils), price: '1,75' });
  check('een prijs met komma wordt 175 cent, en alleen de prijs gaat mee', price.ok && JSON.stringify(price.patch) === '{"price_cents":175}', JSON.stringify(price));
  const two = itemPatch(pils, { ...itemForm(pils), name: ' Pils (vat) ', ledger: '' });
  check('een naam wordt schoongemaakt, en een lege kolom wordt null', two.ok && two.patch.name === 'Pils (vat)' && two.patch.ledger === null, JSON.stringify(two));
  check('een prijs die geen prijs is wordt vooraf geweigerd', !itemPatch(pils, { ...itemForm(pils), price: 'abc' }).ok && !itemPatch(pils, { ...itemForm(pils), price: '-3' }).ok && !itemPatch(pils, { ...itemForm(pils), price: '5000' }).ok);
  check('een lege of te lange naam wordt vooraf geweigerd', !itemPatch(pils, { ...itemForm(pils), name: '  ' }).ok && !itemPatch(pils, { ...itemForm(pils), name: 'x'.repeat(61) }).ok);
  const note = personPatch(anne, { name: anne.name, note: '  Welpen ' });
  check('een toevoeging zet of wist alleen zichzelf', note.ok && JSON.stringify(note.patch) === '{"note":"Welpen"}' && personPatch({ ...anne, note: 'x' }, { name: anne.name, note: '' }).ok);
  const fresh = newItem({ name: 'Snoep', price: '0,50', category: 'food', ledger: 'snoep' });
  check('een nieuw item wordt gecontroleerd', fresh.ok && fresh.cents === 50 && !newItem({ name: '', price: '1', category: 'drink', ledger: '' }).ok);

  // -- echt wijzigen, via dezelfde aanroepen als de pagina
  const before = await fetchStamp(rpc, 'zomer');
  if (price.ok) await editMenuItem(rpc, 'zomer', 'i1', price.patch);
  const after = await fetchEvent(rpc, 'zomer');
  check('de nieuwe prijs staat er bij het opnieuw ophalen', after.menu.find((i) => i.id === 'i1')?.priceCents === 175);
  const later = await fetchStamp(rpc, 'zomer');
  check('en de stempel is anders, dus andere kijkers verversen', before.supported && later.supported && before.stamp !== later.stamp);

  const oldTotal = personTotalCents(ev, 'p1');
  check('streepjes van voor de nieuwe prijs houden hun prijs: het totaal van Anne verandert niet', personTotalCents(after, 'p1') === oldTotal, `${oldTotal} -> ${personTotalCents(after, 'p1')}`);

  const id = await addMenuItem(rpc, 'zomer', { name: 'Snoep', cents: 50, category: 'food', ledger: 'snoep' });
  check('een item toevoegen geeft een id, en het staat op het menu', (await fetchEvent(rpc, 'zomer')).menu.some((i) => i.id === id && i.name === 'Snoep'));

  await editPerson(rpc, 'zomer', 'p1', { name: 'Anne de Vries-Jansen' });
  const renamed = (await fetchEvent(rpc, 'zomer')).people.find((p) => p.id === 'p1')!;
  check('hernoemen werkt, en haar betaling is er nog', renamed.name === 'Anne de Vries-Jansen' && renamed.paidCents === anne.paidCents && renamed.paidAt === anne.paidAt);

  await editPerson(rpc, 'zomer', 'p3', { removed: true });
  check('iemand van de lijst halen, en de streepjes blijven in het logboek', (await fetchEvent(rpc, 'zomer')).people.find((p) => p.id === 'p3')?.removedAt !== null);
  await editPerson(rpc, 'zomer', 'p3', { removed: false });
  check('en terugzetten', (await fetchEvent(rpc, 'zomer')).people.find((p) => p.id === 'p3')?.removedAt === null);

  let refused = false;
  try {
    await editPerson(rpc, 'zomer', 'p1', { paid_cents: 99999 });
  } catch {
    refused = true;
  }
  check('een betaling wijzigen via het web wordt door de server geweigerd', refused);
}

console.log('betalingen, afsluiten en ledenlijst');
{
  // -- bedragen en nummers, vooraf
  const ok = paymentCents('12,50');
  check('een bedrag met komma wordt centen', 'cents' in ok && ok.cents === 1250);
  check('nul, tekst, negatief en te veel worden vooraf geweigerd', ['0', 'abc', '-5', '', '10000,01', '99999'].every((text) => 'error' in paymentCents(text)));
  const first = opFor(null, 'p1', 1000);
  check('een herhaling van dezelfde betaling houdt hetzelfde nummer', opFor(first, 'p1', 1000).op === first.op);
  check('een ander bedrag of een andere persoon krijgt een nieuw nummer', opFor(first, 'p1', 500).op !== first.op && opFor(first, 'p2', 1000).op !== first.op && opFor(first, 'p1', -1000).op !== first.op);

  // -- betalen, via dezelfde aanroepen als de pagina
  const before = (await fetchEvent(rpc, 'zomer')).people.find((p) => p.id === 'p2')!;
  const total = await addPayment(rpc, 'zomer', 'p2', 1000, 'test-fase3-betaling-1');
  const after = (await fetchEvent(rpc, 'zomer')).people.find((p) => p.id === 'p2')!;
  check('een betaling van €10 geeft het nieuwe totaal terug en staat bij het opnieuw ophalen', total === before.paidCents + 1000 && after.paidCents === before.paidCents + 1000 && after.paidAt !== null, JSON.stringify({ total, before: before.paidCents, after: after.paidCents }));
  await addPayment(rpc, 'zomer', 'p2', 1000, 'test-fase3-betaling-1');
  check('dezelfde verzending nog een keer (zonder antwoord) telt niet dubbel', (await fetchEvent(rpc, 'zomer')).people.find((p) => p.id === 'p2')!.paidCents === after.paidCents);
  await addPayment(rpc, 'zomer', 'p2', -400, 'test-fase3-betaling-2');
  check('terugboeken gaat eraf', (await fetchEvent(rpc, 'zomer')).people.find((p) => p.id === 'p2')!.paidCents === after.paidCents - 400);
  let refused = false;
  try {
    await addPayment(rpc, 'zomer', 'p2', -99999, 'test-fase3-betaling-3');
  } catch {
    refused = true;
  }
  check('meer terugboeken dan er betaald is wordt door de server geweigerd', refused);

  // -- het logboek
  const log = (await fetchPaymentLog(rpc, 'zomer')).filter((row) => row.person_id === 'p2');
  check(
    'het betalingslogboek heeft een regel per echte wijziging, nieuwste eerst, met het e-mailadres',
    log.length === 2 && log[0].delta_cents === -400 && log[1].delta_cents === 1000 && log.every((row) => row.source === 'web' && paidBy(row) === 'dennis@voorbeeld.nl'),
    JSON.stringify(log)
  );
  check('en het totaal daarna klopt met wat de persoon betaald heeft', log[0].paid_cents_after === after.paidCents - 400);
  const none = await fetchPaymentLog(async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.web_payment_log' } }), 'zomer');
  check('zonder 028 op de server is het logboek leeg in plaats van een fout', none.length === 0);

  // -- afsluiten
  await setClosed(rpc, 'zomer', true);
  check('een lijst afsluiten', (await fetchEvent(rpc, 'zomer')).closed === true);
  const stampClosed = await fetchStamp(rpc, 'zomer');
  await setClosed(rpc, 'zomer', false);
  const stampOpen = await fetchStamp(rpc, 'zomer');
  check('en weer openen, en de stempel ziet het verschil', (await fetchEvent(rpc, 'zomer')).closed === false && stampClosed.supported && stampOpen.supported && stampClosed.stamp !== stampOpen.stamp);

  // -- ledenlijst
  const empty = await fetchRoster(rpc, 'g');
  const section = await addSection(rpc, 'g', 'Welpen');
  const member = await addRosterMember(rpc, 'g', 'Anne de Vries', section);
  await editRosterMember(rpc, 'g', member, { name: 'Anne van Dijk' });
  await renameSection(rpc, 'g', section, 'Welpen en bevers');
  const roster = await fetchRoster(rpc, 'g');
  check(
    'de ledenlijst: speltak en naam toevoegen en hernoemen, zoals de pagina het doet',
    empty.members.length === 0 && roster.sections.length === 1 && roster.sections[0].name === 'Welpen en bevers' && roster.members.length === 1 && roster.members[0].name === 'Anne van Dijk' && roster.members[0].section_id === section,
    JSON.stringify(roster)
  );
  await editRosterMember(rpc, 'g', member, { removed: true });
  const gone = await fetchRoster(rpc, 'g');
  await removeSection(rpc, 'g', section);
  const noSection = await fetchRoster(rpc, 'g');
  check('weghalen en een speltak verwijderen: de naam blijft staan, zonder speltak', gone.members[0].removed_at !== null && noSection.sections.length === 0 && noSection.members[0].section_id === null);
  const back = await addRosterMember(rpc, 'g', 'anne VAN dijk', null);
  const restored = (await fetchRoster(rpc, 'g')).members;
  check('een weggehaalde naam die terugkomt (andere hoofdletters) wordt teruggezet, geen tweede rij', back === member && restored.length === 1 && restored[0].removed_at === null);
  let dup = false;
  try {
    await addRosterMember(rpc, 'g', 'Anne van Dijk', null);
  } catch {
    dup = true;
  }
  check('dezelfde naam nog een keer, terwijl hij meedoet, wordt geweigerd', dup);
}

console.log(`\n${passed} gelukt, ${failed} mislukt`);
process.exit(failed === 0 ? 0 : 1);
