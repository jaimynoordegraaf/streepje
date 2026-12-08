/**
 * Proeft migratie 024 (beheer op het web, fase 1) op een echte Postgres.
 *
 *     node supabase/test/web-beheer.mjs
 *
 * Draait schema.sql, 019, 022, 023 en 024 op PGlite (Postgres in WebAssembly,
 * geen Docker, geen netwerk), net als groep-beheer.mjs, en probeert als echte
 * gebruikers wat wel en niet mag. Zie roster.mjs voor hoe Supabase hier is
 * nagebouwd, en voor de omgevingsvariabele PGLITE.
 *
 * Het belangrijkste dat hier bewezen wordt: een webgebruiker leest alleen via de
 * web_*-functies, krijgt nooit een code te zien, en kan nergens schrijven.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pgliteDir =
  process.env.PGLITE ??
  join('C:', 'Users', 'jaimy', 'Desktop', 'Claude', 'scoutingapp', 'node_modules', '@electric-sql', 'pglite');
const { PGlite } = await import(pathToFileURL(join(pgliteDir, 'dist', 'index.js')).href);

const db = new PGlite();
let passed = 0;
let failed = 0;
const check = (name, ok, extra = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? '  ok ' : ' FAIL'}  ${name}${ok ? '' : extra ? '  -> ' + extra : ''}`);
};

const IPAD = '00000000-0000-0000-0000-0000000000a1'; // beheertelefoon, maakt de groep
const IPHONE = '00000000-0000-0000-0000-0000000000b2'; // gewoon lid, geen groepsbeheerder
const ANDERE = '00000000-0000-0000-0000-0000000000e5'; // maakt een andere groep
const DENNIS = '00000000-0000-0000-0000-0000000000d1'; // webgebruiker, bevestigd adres
const ONBEVESTIGD = '00000000-0000-0000-0000-0000000000d2'; // webgebruiker, link nog niet gebruikt
const VREEMD = '00000000-0000-0000-0000-0000000000d3'; // bevestigd adres, nooit uitgenodigd
const GROEPSCODE = 'K4P7QX';
const LIJSTCODE = 'ZOMERX';

await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema auth;
create table auth.users (
  id uuid primary key,
  email text,
  email_confirmed_at timestamptz,
  is_anonymous boolean not null default false
);
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('test.uid', true), '')::uuid;
$$;
grant usage on schema auth to anon, authenticated;
grant usage on schema public to anon, authenticated;
create publication supabase_realtime;
insert into auth.users (id, email, email_confirmed_at, is_anonymous) values
  ('${IPAD}', null, null, true),
  ('${IPHONE}', null, null, true),
  ('${ANDERE}', null, null, true),
  ('${DENNIS}', 'Dennis@Voorbeeld.nl', now(), false),
  ('${ONBEVESTIGD}', 'nieuw@voorbeeld.nl', null, false),
  ('${VREEMD}', 'vreemd@voorbeeld.nl', now(), false);
`);

const run = (file) => db.exec(readFileSync(join(here, '..', file), 'utf8'));
await run('schema.sql');
await run('019-group-roster.sql');
await run('022-groep-beheer.sql');
await run('023-lijst-afsluiten.sql');
// Wat Supabase standaard aan telefoons geeft, vóór 024 zijn eigen rechten zet.
await db.exec(`grant all on all tables in schema public to authenticated; grant execute on all functions in schema public to authenticated;`);
await run('024-web-beheer.sql');
await run('024-web-beheer.sql');
await run('025-web-stempel.sql');
await run('025-web-stempel.sql');
await run('029-web-lijst-zonder-groep.sql');
// Nieuwe tabellen krijgen in Supabase ook standaard rechten; het beleid beslist.
await db.exec(`grant all on public.group_web_access to authenticated;`);

async function as(uid, sql) {
  await db.exec(`set role authenticated; select set_config('test.uid', '${uid}', false);`);
  try {
    const res = await db.query(sql);
    return { rows: res.rows, error: null };
  } catch (error) {
    return { rows: [], error };
  } finally {
    await db.exec(`reset role; select set_config('test.uid', '', false);`);
  }
}
const one = async (sql) => (await db.query(sql)).rows;

console.log('migratie 024');
check('draait twee keer zonder fout', true);

// -- opzet: de iPad maakt de groep en een lijst met veel turven
await as(IPAD, `select public.create_group('g', 'Barploeg', '${GROEPSCODE}')`);
await as(IPHONE, `select public.join_group('${GROEPSCODE}')`);
await as(IPAD, `select public.create_session('zomer', '${LIJSTCODE}', 'Zomer', 'tab')`);
await as(IPAD, `update public.sessions set group_id = 'g' where id = 'zomer'`);
await as(ANDERE, `select public.create_group('h', 'Andere groep', 'ANDERX')`);
await as(ANDERE, `select public.create_session('elders', 'ELDERS', 'Elders', 'tab')`);
await as(ANDERE, `update public.sessions set group_id = 'h' where id = 'elders'`);
await db.exec(`
insert into public.session_people (id, session_id, name, note) values
  ('p1', 'zomer', 'Anne', null), ('p2', 'zomer', 'Pieter (gast)', 'Scouting Zwolle');
insert into public.session_items (id, session_id, name, price_cents, category, ledger) values
  ('i1', 'zomer', 'Pils', 150, 'drink', 'bier');
insert into public.order_entries (id, session_id, person_id, item_id, delta, device_id, price_cents, created_at)
select 'e' || lpad(n::text, 5, '0'), 'zomer', 'p1', 'i1', 1, 'dev', 150,
       timestamptz '2026-11-01 20:00:00+00' + (n / 3) * interval '1 second'   -- steeds drie met dezelfde tijd
  from generate_series(1, 2500) n;
insert into public.order_entries (id, session_id, person_id, item_id, delta, device_id, price_cents)
values ('x1', 'elders', 'p9', 'i9', 1, 'dev', 100);
`);

// -- koppelen vanuit de app
{
  const r = await as(IPHONE, `select public.invite_web_access('g', 'dennis@voorbeeld.nl', 1)`);
  check('een gewoon lid kan geen e-mailadres koppelen', Boolean(r.error));
}
{
  const r = await as(DENNIS, `select public.invite_web_access('g', 'dennis@voorbeeld.nl', 1)`);
  check('een webgebruiker kan zichzelf niet koppelen', Boolean(r.error));
}
{
  const r = await as(IPAD, `select public.invite_web_access('g', 'geen-adres', 1)`);
  check('een ongeldig adres wordt geweigerd', Boolean(r.error));
}
{
  const r = await as(IPAD, `select public.invite_web_access('g', 'dennis@voorbeeld.nl', 7)`);
  check('een onbekend recht wordt geweigerd', Boolean(r.error));
}
{
  const r = await as(IPAD, `select public.invite_web_access('h', 'dennis@voorbeeld.nl', 1)`);
  check('een groepsbeheerder kan alleen zijn eigen groep uitnodigen', Boolean(r.error));
}
{
  const r = await as(IPAD, `select public.invite_web_access('g', '  Dennis@Voorbeeld.NL ', 1)`);
  const rows = await one(`select email, level, user_id from public.group_web_access`);
  check(
    'de groepsbeheerder koppelt een adres; het wordt in kleine letters bewaard',
    !r.error && rows.length === 1 && rows[0].email === 'dennis@voorbeeld.nl' && rows[0].user_id === null,
    r.error?.message
  );
}
await as(IPAD, `select public.invite_web_access('g', 'nieuw@voorbeeld.nl', 1)`);

// -- vóór het inloggen
{
  const r = await as(DENNIS, `select * from public.web_groups()`);
  check('een gekoppeld adres ziet niets voordat het is ingelogd en geclaimd', !r.error && r.rows.length === 0, r.error?.message);
}
{
  const r = await as(IPHONE, `select public.claim_web_access()`);
  check('een anoniem toestel kan niets claimen', Boolean(r.error));
}
{
  const r = await as(ONBEVESTIGD, `select public.claim_web_access()`);
  check('een adres waarvan de link nog niet is gebruikt kan niets claimen', Boolean(r.error));
}
{
  const r = await as(VREEMD, `select public.claim_web_access()`);
  const g = await as(VREEMD, `select * from public.web_groups()`);
  check('een bevestigd adres zonder uitnodiging claimt niets en ziet niets', !r.error && r.rows[0].claim_web_access === 0 && g.rows.length === 0, r.error?.message);
}

// -- inloggen
{
  const r = await as(DENNIS, `select public.claim_web_access()`);
  check('na de link claimt het adres zijn uitnodiging (hoofdletters tellen niet)', !r.error && r.rows[0].claim_web_access === 1, r.error?.message);
  const again = await as(DENNIS, `select public.claim_web_access()`);
  check('nog een keer claimen doet niets en geeft geen fout', !again.error && again.rows[0].claim_web_access === 0);
}
{
  const r = await as(DENNIS, `select * from public.web_groups()`);
  check('hij ziet nu de groep, met recht 1', !r.error && r.rows.length === 1 && r.rows[0].id === 'g' && r.rows[0].level === 1, JSON.stringify(r.rows));
}

// -- lezen
{
  const r = await as(DENNIS, `select * from public.web_sessions('g')`);
  const keys = r.rows[0] ? Object.keys(r.rows[0]).sort().join(',') : '';
  check('hij ziet de lijsten van de groep, zonder de code van de lijst', !r.error && r.rows.length === 1 && keys === 'closed,created_at,id,kind,name', keys + ' ' + r.error?.message);
}
{
  const r = await as(DENNIS, `select * from public.web_sessions('h')`);
  check('een andere groep is dicht', Boolean(r.error));
}
{
  const r = await as(DENNIS, `select public.web_session('zomer') as s`);
  const text = JSON.stringify(r.rows[0]?.s ?? {});
  const s = r.rows[0]?.s;
  check(
    'één lijst geeft mensen en menu, en geen enkele code',
    !r.error && s.people.length === 2 && s.items.length === 1 && !text.includes(GROEPSCODE) && !text.includes(LIJSTCODE) && !('join_code' in s.session),
    r.error?.message
  );
  check('de toevoeging van een gast komt mee, zoals in de export', s?.people.some((p) => p.note === 'Scouting Zwolle'));
}
{
  const r = await as(DENNIS, `select public.web_session('elders')`);
  check('een lijst van een andere groep is dicht', Boolean(r.error));
}
{
  // Alle 2500 turven, in stukken van 1000, zonder dubbele of gemiste.
  const ids = [];
  let after = null;
  let pages = 0;
  for (;;) {
    const args = after ? `, p_after_at => '${after.created_at}', p_after_id => '${after.id}'` : '';
    const r = await as(DENNIS, `select public.web_entries(p_session_id => 'zomer', p_limit => 1000${args}) as e`);
    if (r.error) {
      check('turven in stukken ophalen', false, r.error.message);
      break;
    }
    const page = r.rows[0].e;
    pages++;
    ids.push(...page.map((e) => e.id));
    if (page.length < 1000) break;
    after = page[page.length - 1];
  }
  check(
    'alle 2500 turven komen binnen in drie stukken, zonder dubbele of gemiste (ook bij gelijke tijden)',
    ids.length === 2500 && new Set(ids).size === 2500 && pages === 3,
    `${ids.length} turven, ${new Set(ids).size} uniek, ${pages} stukken`
  );
}
{
  const r = await as(DENNIS, `select public.web_entries('elders') as e`);
  check('turven van een andere groep zijn dicht', Boolean(r.error));
}
{
  const r = await as(DENNIS, `select jsonb_array_length(public.web_entries(p_session_id => 'zomer', p_limit => 999999)) as n`);
  check('de grootte van een stuk is begrensd', !r.error && r.rows[0].n === 2000, JSON.stringify(r.rows));
}

// -- schrijven en rechtstreeks lezen: dicht
{
  const rows = [
    ['groups', await as(DENNIS, `select * from public.groups`)],
    ['sessions', await as(DENNIS, `select * from public.sessions`)],
    ['session_people', await as(DENNIS, `select * from public.session_people`)],
    ['session_items', await as(DENNIS, `select * from public.session_items`)],
    ['order_entries', await as(DENNIS, `select * from public.order_entries`)],
    ['group_web_access', await as(DENNIS, `select * from public.group_web_access`)],
    ['group_members', await as(DENNIS, `select * from public.group_members`)],
  ];
  const leaks = rows.filter(([, r]) => !r.error && r.rows.length > 0).map(([t]) => t);
  check('rechtstreeks lezen van de tabellen levert een webgebruiker niets op', leaks.length === 0, leaks.join(', '));
}
{
  const before = (await one(`select count(*)::int as n from public.order_entries`))[0].n;
  await as(DENNIS, `insert into public.order_entries (id, session_id, person_id, item_id, delta, device_id) values ('hack1', 'zomer', 'p1', 'i1', 1, 'web')`);
  await as(DENNIS, `insert into public.order_entries (id, session_id, person_id, item_id, delta, device_id) values ('hack2', 'zomer', 'p1', 'i1', -1, 'web')`);
  const after = (await one(`select count(*)::int as n from public.order_entries`))[0].n;
  check('een webgebruiker kan geen turf toevoegen en geen correctie', before === after, `${before} -> ${after}`);
}
{
  await as(DENNIS, `update public.session_people set paid_cents = 5000, name = 'Hack' where id = 'p1'`);
  await as(DENNIS, `update public.session_items set price_cents = 1 where id = 'i1'`);
  await as(DENNIS, `update public.sessions set closed = true, name = 'Hack' where id = 'zomer'`);
  await as(DENNIS, `delete from public.session_people where id = 'p2'`);
  const p = (await one(`select name, paid_cents from public.session_people where id = 'p1'`))[0];
  const i = (await one(`select price_cents from public.session_items where id = 'i1'`))[0];
  const s = (await one(`select name, closed from public.sessions where id = 'zomer'`))[0];
  const n = (await one(`select count(*)::int as n from public.session_people where id = 'p2'`))[0].n;
  check(
    'een webgebruiker kan niets wijzigen of verwijderen: naam, betaling, prijs, afsluiten',
    p.name === 'Anne' && Number(p.paid_cents) === 0 && Number(i.price_cents) === 150 && s.name === 'Zomer' && s.closed === false && n === 1,
    JSON.stringify({ p, i, s, n })
  );
}
// Bekende grens, niet getest en niet opgelost: wie de groepscode al kent kan met elk
// account meedoen (014, zo bedoeld). 024 zorgt er alleen voor dat de webpagina de
// code nooit te zien krijgt.
{
  const r = await as(DENNIS, `select public.revoke_web_access('g', 'dennis@voorbeeld.nl')`);
  check('een webgebruiker kan zichzelf geen toegang geven of ontnemen via de functies', Boolean(r.error));
}

// -- het overzicht in de app
{
  const r = await as(IPAD, `select * from public.list_web_access('g')`);
  check(
    'de groepsbeheerder ziet wie er gekoppeld is, en wie al is ingelogd',
    !r.error && r.rows.length === 2 && r.rows.find((x) => x.email === 'dennis@voorbeeld.nl').claimed === true && r.rows.find((x) => x.email === 'nieuw@voorbeeld.nl').claimed === false,
    r.error?.message
  );
}
{
  const r = await as(IPHONE, `select * from public.list_web_access('g')`);
  const d = await as(DENNIS, `select * from public.list_web_access('g')`);
  check('een gewoon lid en een webgebruiker zien dat overzicht niet', Boolean(r.error) && Boolean(d.error));
}

// -- recht aanpassen en intrekken
{
  await as(IPAD, `select public.invite_web_access('g', 'dennis@voorbeeld.nl', 2)`);
  const r = await one(`select level, user_id from public.group_web_access where email = 'dennis@voorbeeld.nl'`);
  const g = await as(DENNIS, `select * from public.web_groups()`);
  check('het recht aanpassen behoudt de koppeling met de gebruiker', r[0].level === 2 && r[0].user_id === DENNIS && g.rows[0].level === 2, JSON.stringify(r));
}
{
  const r = await as(IPAD, `select public.revoke_web_access('g', 'DENNIS@voorbeeld.nl')`);
  const g = await as(DENNIS, `select * from public.web_groups()`);
  const s = await as(DENNIS, `select public.web_session('zomer')`);
  check('na ontkoppelen is alles meteen dicht', !r.error && g.rows.length === 0 && Boolean(s.error), r.error?.message);
}
{
  const r = await as(IPAD, `select public.invite_web_access('g', 'dennis@voorbeeld.nl', 1)`);
  const g = await as(DENNIS, `select * from public.web_groups()`);
  check('opnieuw koppelen werkt pas na opnieuw inloggen (claim)', !r.error && g.rows.length === 0);
  await as(DENNIS, `select public.claim_web_access()`);
  const g2 = await as(DENNIS, `select * from public.web_groups()`);
  check('en daarna weer', g2.rows.length === 1);
}

// -- niets voor de telefoons verandert
{
  const entries = await as(IPHONE, `select count(*)::int as n from public.order_entries where session_id = 'zomer'`);
  check('een gewoon lid leest de turven nog steeds, zoals altijd', !entries.error && entries.rows[0].n === 2500);
}
{
  const r = await as(IPHONE, `select * from public.web_groups()`);
  const s = await as(IPHONE, `select public.web_session('zomer')`);
  check('maar de web-functies geven een telefoon niets', r.rows.length === 0 && Boolean(s.error));
}

// -- de stempel (025)
console.log('migratie 025');
check('draait twee keer zonder fout', true);
{
  const r = await as(DENNIS, `select public.web_session_stamp('zomer') as s`);
  const text = JSON.stringify(r.rows[0]?.s ?? {});
  check(
    'een gekoppelde webgebruiker krijgt een stempel, zonder code',
    !r.error && r.rows[0].s.entries === 2500 && !text.includes(GROEPSCODE) && !text.includes(LIJSTCODE),
    r.error?.message
  );
  const again = await as(DENNIS, `select public.web_session_stamp('zomer') as s`);
  check('dezelfde stempel zolang er niets verandert', JSON.stringify(again.rows[0].s) === text);
}
{
  const stamp = async () => JSON.stringify((await as(DENNIS, `select public.web_session_stamp('zomer') as s`)).rows[0].s);
  const base = await stamp();
  // een telefoon die dagen offline was stuurt een streep met een OUDE tijd
  await db.exec(`insert into public.order_entries (id, session_id, person_id, item_id, delta, device_id, price_cents, created_at) values ('laat1', 'zomer', 'p1', 'i1', 1, 'dev', 150, '2020-01-01 10:00:00+00')`);
  const afterLate = await stamp();
  check('een streep met een oude tijd verandert de stempel toch', afterLate !== base);
  await db.exec(`update public.session_people set paid_cents = 1234 where id = 'p1'`);
  const afterPay = await stamp();
  check('een betaling verandert de stempel', afterPay !== afterLate);
  await db.exec(`update public.session_items set price_cents = 175 where id = 'i1'`);
  const afterPrice = await stamp();
  check('een prijswijziging verandert de stempel', afterPrice !== afterPay);
  await db.exec(`update public.sessions set closed = true where id = 'zomer'`);
  const afterClose = await stamp();
  check('afsluiten verandert de stempel', afterClose !== afterPrice);
  await db.exec(`update public.sessions set closed = false where id = 'zomer'`);
}
{
  const a = await as(DENNIS, `select public.web_session_stamp('elders') as s`);
  const b = await as(IPHONE, `select public.web_session_stamp('zomer') as s`);
  const c = await as(VREEMD, `select public.web_session_stamp('zomer') as s`);
  check('een lijst van een andere groep, een telefoon en een ongekoppeld adres krijgen geen stempel', Boolean(a.error) && Boolean(b.error) && Boolean(c.error));
}

console.log(`\n${passed} gelukt, ${failed} mislukt`);
process.exit(failed === 0 ? 0 : 1);
