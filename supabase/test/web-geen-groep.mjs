/**
 * Proeft migratie 029: een lijst zonder groep is voor de web_*-functies dicht.
 *
 *     node supabase/test/web-geen-groep.mjs
 *
 * Eerst het gat zoals het met 024 tot en met 027 bestond (zodat de proef laat zien
 * dat hij het echt ziet), daarna 029, en dan moet alles dicht zijn terwijl lijsten
 * in een groep gewoon blijven werken. PGlite, net als web-beheer.mjs.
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

const HOST = '00000000-0000-0000-0000-0000000000a1'; // maakt de lijsten en de groep
const LID = '00000000-0000-0000-0000-0000000000b2'; // gewoon lid van de losse lijst
const VREEMD = '00000000-0000-0000-0000-0000000000d4'; // kent alleen het lijst-id
const REDACTEUR = '00000000-0000-0000-0000-0000000000d2'; // web, recht 2 in de groep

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
  ('${HOST}', null, null, true), ('${LID}', null, null, true), ('${VREEMD}', null, null, true),
  ('${REDACTEUR}', 'r@voorbeeld.nl', now(), false);
`);

const run = (file) => db.exec(readFileSync(join(here, '..', file), 'utf8'));
for (const f of ['schema.sql', '018-rondjes.sql', '019-group-roster.sql', '022-groep-beheer.sql', '023-lijst-afsluiten.sql']) await run(f);
await db.exec(`grant all on all tables in schema public to authenticated; grant execute on all functions in schema public to authenticated;`);
for (const f of ['024-web-beheer.sql', '025-web-stempel.sql', '026-geen-overschrijven.sql', '027-web-schrijven.sql']) await run(f);

async function as(uid, sql) {
  await db.exec(`set role authenticated; select set_config('test.uid', '${uid}', false);`);
  try {
    return { rows: (await db.query(sql)).rows, error: null };
  } catch (error) {
    return { rows: [], error };
  } finally {
    await db.exec(`reset role; select set_config('test.uid', '', false);`);
  }
}
const one = async (sql) => (await db.query(sql)).rows[0];

await as(HOST, `select public.create_session('los', 'LOSSEX', 'Losse lijst', 'event')`);
await as(LID, `select public.join_session('LOSSEX')`);
await as(HOST, `select public.create_group('g', 'Barploeg', 'K4P7QX')`);
await as(HOST, `select public.create_session('ingroep', 'GROEPX', 'In de groep', 'tab')`);
await as(HOST, `update public.sessions set group_id = 'g' where id = 'ingroep'`);
await as(HOST, `select public.invite_web_access('g', 'r@voorbeeld.nl', 2)`);
await as(REDACTEUR, `select public.claim_web_access()`);
await db.exec(`
insert into public.session_people (id, session_id, name) values ('p1', 'los', 'Anne'), ('p2', 'ingroep', 'Bram');
insert into public.session_items (id, session_id, name, price_cents, category) values ('i1', 'los', 'Pils', 150, 'drink');
`);

const calls = (uid) => ({
  lijst: as(uid, `select public.web_session('los')`),
  turven: as(uid, `select public.web_entries('los')`),
  stempel: as(uid, `select public.web_session_stamp('los')`),
});

console.log('het gat, zoals met 024 t/m 027');
{
  const level = (await one(`select public.web_session_level('los') as n`)).n;
  check('web_session_level gaf voor een lijst zonder groep geen 0 maar niets', level === null, String(level));
  const r = await as(VREEMD, `select public.web_session('los') as s`);
  check('een vreemde kon de lijst lezen', !r.error && r.rows[0].s.people[0].name === 'Anne');
  await as(VREEMD, `select public.web_edit_person('los', 'p1', '{"name": "Gewijzigd"}')`);
  check('en een naam wijzigen', (await one(`select name from public.session_people where id = 'p1'`)).name === 'Gewijzigd');
}
await db.exec(`update public.session_people set name = 'Anne' where id = 'p1'`);

console.log('na 029');
await run('029-web-lijst-zonder-groep.sql');
await run('029-web-lijst-zonder-groep.sql');
check('029 draait twee keer zonder fout', true);
{
  const level = (await one(`select public.web_session_level('los') as n`)).n;
  const none = (await one(`select public.web_session_level('bestaat-niet') as n`)).n;
  check('web_session_level geeft 0 voor een lijst zonder groep en voor een onbekende lijst', level === 0 && none === 0, `${level} ${none}`);
}
for (const [wie, uid] of [['een vreemde', VREEMD], ['een gewoon lid van die lijst', LID], ['de maker', HOST], ['een webgebruiker van een groep', REDACTEUR]]) {
  const c = calls(uid);
  const results = [await c.lijst, await c.turven, await c.stempel];
  results.push(await as(uid, `select public.web_edit_person('los', 'p1', '{"name": "Gewijzigd"}')`));
  results.push(await as(uid, `select public.web_edit_menu_item('los', 'i1', '{"price_cents": 1}')`));
  results.push(await as(uid, `select public.web_add_menu_item('los', 'x', 100, 'drink', null)`));
  check(`${wie} krijgt bij een lijst zonder groep overal "geen toegang"`, results.every((r) => r.error && /No access/.test(r.error.message)), results.map((r) => r.error?.message ?? 'GELUKT').join(' | '));
}
check('en er is niets veranderd', (await one(`select name from public.session_people where id = 'p1'`)).name === 'Anne' && (await one(`select price_cents from public.session_items where id = 'i1'`)).price_cents === 150);
{
  const read = await as(REDACTEUR, `select public.web_session('ingroep') as s`);
  const edit = await as(REDACTEUR, `select public.web_edit_person('ingroep', 'p2', '{"name": "Bram Jansen"}')`);
  check('een lijst in de groep werkt gewoon door: lezen en (recht 2) wijzigen', !read.error && !edit.error && (await one(`select name from public.session_people where id = 'p2'`)).name === 'Bram Jansen', edit.error?.message);
  const stranger = await as(VREEMD, `select public.web_session('ingroep')`);
  check('en blijft dicht voor wie niet gekoppeld is, zoals het al was', Boolean(stranger.error));
}
{
  const r = await as(LID, `select count(*)::int as n from public.session_people where session_id = 'los'`);
  check('de app zelf verandert niet: het lid leest zijn lijst nog gewoon', !r.error && r.rows[0].n === 1);
}

console.log(`\n${passed} gelukt, ${failed} mislukt`);
process.exit(failed === 0 ? 0 : 1);
