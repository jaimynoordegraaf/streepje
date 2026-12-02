/**
 * Proeft migratie 023 (een lopende rekening kan dicht, heropenen alleen via
 * reopen_session) op een echte Postgres.
 *
 *     node supabase/test/lijst-afsluiten.mjs
 *
 * Draait schema.sql, 019, 022 en 023 op PGlite (Postgres in WebAssembly, geen
 * Docker, geen netwerk), net als roster.mjs, en probeert als echte telefoons wat
 * wel en niet mag. Zie roster.mjs voor hoe Supabase hier is nagebouwd, en voor
 * de omgevingsvariabele PGLITE.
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

const IPAD = '00000000-0000-0000-0000-0000000000a1'; // maakt de lijsten, dus beheerder
const LID = '00000000-0000-0000-0000-0000000000b2'; // doet mee, geen beheerder
const VREEMD = '00000000-0000-0000-0000-0000000000d4'; // doet niet mee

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
`);

const run = (file) => db.exec(readFileSync(join(here, '..', file), 'utf8'));
await run('schema.sql');
await run('018-rondjes.sql');
await run('019-group-roster.sql');
await run('022-groep-beheer.sql');

// Eerst de oude regel terugzetten, zodat ook de migratie zelf iets te doen heeft.
const old014 = readFileSync(join(here, '..', '014-groups.sql'), 'utf8');
const oldGuard = old014.slice(
  old014.indexOf('create or replace function public.guard_session()'),
  old014.indexOf('-- ------------------------------------------------------------- policies')
);
await db.exec(oldGuard);
await db.exec(`grant all on all tables in schema public to authenticated; grant execute on all functions in schema public to authenticated;`);
await db.exec(`insert into auth.users (id) values ('${IPAD}'), ('${LID}'), ('${VREEMD}');`);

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

const closed = async (id) =>
  (await db.query(`select closed from public.sessions where id = '${id}'`)).rows[0].closed;

console.log('migratie 023');

await as(IPAD, `select public.create_session('tab', 'AAAAAA', 'Streeplijst', 'tab')`);
await as(IPAD, `select public.create_session('feest', 'BBBBBB', 'Feest', 'event')`);
await as(LID, `select public.join_session('AAAAAA')`);
await as(LID, `select public.join_session('BBBBBB')`);

await as(IPAD, `update public.sessions set closed = true where id = 'tab'`);
check('voor 023: een rekening blijft altijd open', (await closed('tab')) === false);

await run('023-lijst-afsluiten.sql');
await run('023-lijst-afsluiten.sql');
// Voor wie meer migraties ná 023 wil meeproeven, bijvoorbeeld de bewaker van 028:
//   EXTRA_MIGRATIONS=024-web-beheer.sql,026-geen-overschrijven.sql,027-web-schrijven.sql,028-web-fase3.sql
for (const name of (process.env.EXTRA_MIGRATIONS ?? '').split(',').map((n) => n.trim()).filter(Boolean)) await run(name);
check('023 draait twee keer zonder fout', true);
check('023 zet zelf niets dicht', (await closed('tab')) === false && (await closed('feest')) === false);

for (const id of ['tab', 'feest']) {
  await as(LID, `update public.sessions set closed = true where id = '${id}'`);
  check(`${id}: gewoon lid kan niet afsluiten`, (await closed(id)) === false);

  await as(IPAD, `update public.sessions set closed = true where id = '${id}'`);
  check(`${id}: beheerder sluit af`, (await closed(id)) === true);

  await as(IPAD, `update public.sessions set closed = false, name = 'Nieuwe naam' where id = '${id}'`);
  check(`${id}: gewone wijziging van een beheerder heropent niet`, (await closed(id)) === true);
  const name = (await db.query(`select name from public.sessions where id = '${id}'`)).rows[0].name;
  check(`${id}: de rest van die wijziging komt wel aan`, name === 'Nieuwe naam', name);

  const memberTry = await as(LID, `select public.reopen_session('${id}')`);
  check(`${id}: gewoon lid mag niet heropenen`, memberTry.error !== null && (await closed(id)) === true);

  const strangerTry = await as(VREEMD, `select public.reopen_session('${id}')`);
  check(`${id}: vreemde mag niet heropenen`, strangerTry.error !== null && (await closed(id)) === true);

  const late = await as(
    LID,
    `insert into public.order_entries (id, session_id, person_id, item_id, delta, device_id)
     values ('laat-${id}', '${id}', 'p', 'i', 1, 'x') returning id`
  );
  check(`${id}: een turf van een offline toestel komt nog aan`, late.rows.length === 1, late.error?.message);

  const reopen = await as(IPAD, `select public.reopen_session('${id}')`);
  check(`${id}: beheerder heropent`, reopen.error === null && (await closed(id)) === false, reopen.error?.message);
}

// Het seintje van reopen_session mag niet blijven hangen.
await as(IPAD, `update public.sessions set closed = true where id = 'tab'`);
await as(IPAD, `select public.reopen_session('tab')`);
await as(IPAD, `update public.sessions set closed = true where id = 'tab'`);
await as(IPAD, `update public.sessions set closed = false where id = 'tab'`);
check('na een heropening beschermt het slot weer', (await closed('tab')) === true);

// Ook binnen dezelfde transactie, en alleen voor de gevraagde lijst.
await as(IPAD, `update public.sessions set closed = true where id = 'feest'`);
await db.exec(`set role authenticated; select set_config('test.uid', '${IPAD}', false);`);
await db.exec(`begin; select public.reopen_session('tab'); update public.sessions set closed = false where id = 'feest'; commit;`);
await db.exec(`reset role; select set_config('test.uid', '', false);`);
check('heropenen van de ene lijst opent de andere niet', (await closed('feest')) === true && (await closed('tab')) === false);

const schema = readFileSync(join(here, '..', 'schema.sql'), 'utf8');
await db.exec(schema.slice(schema.indexOf('create or replace function public.guard_session()'), schema.indexOf('grant execute on function public.reopen_session(text) to authenticated;')));
await as(IPAD, `update public.sessions set closed = false where id = 'feest'`);
check('schema.sql heeft hetzelfde slot', (await closed('feest')) === true);

console.log(`\n${passed} goed, ${failed} fout`);
process.exit(failed === 0 ? 0 : 1);
