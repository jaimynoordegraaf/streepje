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

import { fetchEvent, PAGE, type Rpc } from '../src/event';
import { buildLogLines } from '../../src/lib/log';
import { buildLogXlsx } from '../../src/lib/log-xlsx';
import { eventTotalCents, personItemCount } from '../../src/lib/totals';
import { buildTreasurerCsv, periodsInEvent } from '../../src/lib/treasurer';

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
await run('019-group-roster.sql');
await run('022-groep-beheer.sql');
await run('023-lijst-afsluiten.sql');
await db.exec(`grant all on all tables in schema public to authenticated; grant execute on all functions in schema public to authenticated;`);
await run('024-web-beheer.sql');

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

check('alle 2500 turven komen binnen', event.entries.length === 2500, String(event.entries.length));
check(
  `in drie stukken van ${PAGE}, zonder dubbele (ook bij gelijke tijden)`,
  calls === 3 && new Set(event.entries.map((e) => e.id)).size === 2500,
  `${calls} aanroepen, ${new Set(event.entries.map((e) => e.id)).size} unieke`
);
check(
  'op tijd gesorteerd, oudste eerst',
  event.entries.every((e, i) => i === 0 || event.entries[i - 1].createdAt <= e.createdAt)
);
check('de tijden zijn echte tijden', event.entries.every((e) => Number.isFinite(e.createdAt)));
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
  const perPerson = (await db.query(`select person_id, count(*)::int as n from public.order_entries where session_id = 'zomer' group by 1`)).rows as { person_id: string; n: number }[];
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
  check('het logboek heeft een regel per turf en een per betaling', lines.length === 2500 + 1, String(lines.length));
}

console.log(`\n${passed} gelukt, ${failed} mislukt`);
process.exit(failed === 0 ? 0 : 1);
