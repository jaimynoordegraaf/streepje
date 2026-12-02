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

import { fetchEvent, fetchStamp, PAGE, type Rpc } from '../src/event';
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
await as(IPAD, `select public.invite_web_access('g', 'dennis@voorbeeld.nl', 1)`);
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
    throw new Error('onbekende functie ' + fn);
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

console.log(`\n${passed} gelukt, ${failed} mislukt`);
process.exit(failed === 0 ? 0 : 1);
