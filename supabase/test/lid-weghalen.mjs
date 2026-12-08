/**
 * Proeft migratie 032 (een ander toestel uit de groep halen) op een echte Postgres.
 *
 *     node supabase/test/lid-weghalen.mjs
 *
 * Draait schema.sql, 019, 022 en 032 op PGlite, net als groep-beheer.mjs. Het
 * geval waar het om gaat: de iPhone krijgt een nieuwe anonieme aanmelding, doet
 * opnieuw mee, en het oude account (dat niemand meer heeft) moet eruit.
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

const IPAD = '00000000-0000-0000-0000-0000000000a1'; // maakt de groep, groepsbeheerder
const IPHONE_OUD = '00000000-0000-0000-0000-0000000000b2'; // groepsbeheerder, aanmelding kwijt
const IPHONE_NIEUW = '00000000-0000-0000-0000-0000000000b3'; // hetzelfde toestel, nieuw account
const ANDROID = '00000000-0000-0000-0000-0000000000c3'; // gewoon lid
const VREEMD = '00000000-0000-0000-0000-0000000000d4'; // niet in de groep

await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema auth;
create table auth.users (id uuid primary key);
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('test.uid', true), '')::uuid;
$$;
grant usage on schema auth to anon, authenticated;
grant usage on schema public to anon, authenticated;
create publication supabase_realtime;
`);

const run = (file) => db.exec(readFileSync(join(here, '..', file), 'utf8'));
await run('schema.sql');
await run('019-group-roster.sql');
await run('022-groep-beheer.sql');
await run('032-lid-weghalen.sql');
await run('032-lid-weghalen.sql');
await db.exec(`grant all on all tables in schema public to authenticated;`);
// Bewust geen "grant execute on all functions": de grant in 032 zelf moet volstaan.
await db.exec(`grant execute on function public.create_group(text, text, text), public.join_group(text),
  public.add_group_admin(text, uuid), public.create_session(text, text, text, text) to authenticated;`);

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

const members = async () =>
  (await db.query(`select user_id from public.group_members where group_id = 'g' order by user_id`)).rows.map(
    (r) => r.user_id
  );
const admins = async () =>
  (await db.query(`select user_id from public.group_admins where group_id = 'g' order by user_id`)).rows.map(
    (r) => r.user_id
  );
const sessionMember = async (session, uid) =>
  (await db.query(`select 1 from public.session_members where session_id = '${session}' and user_id = '${uid}'`))
    .rows.length === 1;
const sessionAdmin = async (session, uid) =>
  (await db.query(`select 1 from public.session_admins where session_id = '${session}' and user_id = '${uid}'`))
    .rows.length === 1;

console.log('migratie 032');
check('draait twee keer zonder fout', true);

// -- opzet: de iPad maakt de groep, de oude iPhone wordt groepsbeheerder
await as(IPAD, `select public.create_group('g', 'Barploeg', 'K4P7QX')`);
await as(IPHONE_OUD, `select public.join_group('K4P7QX')`);
await as(ANDROID, `select public.join_group('K4P7QX')`);
await as(IPAD, `select public.add_group_admin('g', '${IPHONE_OUD}')`);

// Een lijst van de iPad en een van de oude iPhone, allebei in de groep. De oude
// iPhone heeft zich ook bij de lijst van de iPad aangemeld (ophalen).
await as(IPAD, `select public.create_session('zomer', 'ZOMERX', 'Zomer', 'event')`);
await as(IPHONE_OUD, `select public.create_session('kamp', 'KAMPXX', 'Kamp', 'event')`);
await db.exec(`update public.sessions set group_id = 'g' where id in ('zomer', 'kamp')`);
await db.exec(`insert into public.session_members (session_id, user_id) values ('zomer', '${IPHONE_OUD}') on conflict do nothing`);

// De iPhone raakt zijn aanmelding kwijt en doet opnieuw mee.
await as(IPHONE_NIEUW, `select public.join_group('K4P7QX')`);
check('na opnieuw meedoen staat de iPhone er twee keer in', (await members()).length === 4);

// -- wie mag het
{
  const r = await as(ANDROID, `select public.remove_group_member('g', '${IPHONE_OUD}')`);
  check('een gewoon lid kan niemand weghalen', r.error && (await members()).includes(IPHONE_OUD));
}
{
  const r = await as(IPHONE_NIEUW, `select public.remove_group_member('g', '${IPHONE_OUD}')`);
  check(
    'de nieuwe iPhone (nog geen beheerder) kan zijn oude account ook niet weghalen',
    r.error && (await members()).includes(IPHONE_OUD)
  );
}
{
  const r = await as(VREEMD, `select public.remove_group_member('g', '${ANDROID}')`);
  check('een vreemde ook niet', r.error && (await members()).includes(ANDROID));
}
{
  const r = await as(IPAD, `select public.remove_group_member('g', '${IPAD}')`);
  check(
    'een beheerder kan zichzelf niet weghalen (daarvoor is groep verlaten)',
    r.error && (await members()).includes(IPAD) && (await admins()).includes(IPAD)
  );
}
{
  const r = await as(IPAD, `select public.remove_group_member('g', '${VREEMD}')`);
  check('een toestel dat niet in de groep zit: een fout, geen stilte', Boolean(r.error));
}

// -- het oude account weghalen
{
  const r = await as(IPAD, `select public.remove_group_member('g', '${IPHONE_OUD}')`);
  check(
    'de groepsbeheerder haalt het oude account weg, ook als het groepsbeheerder was',
    !r.error && !(await members()).includes(IPHONE_OUD) && !(await admins()).includes(IPHONE_OUD),
    r.error?.message
  );
}
check(
  'zijn aanmelding bij een lijst van de groep is weg',
  !(await sessionMember('zomer', IPHONE_OUD))
);
check(
  'maar bij de eigen lijst blijft hij beheerder: een lijst blijft niet zonder beheerder',
  (await sessionAdmin('kamp', IPHONE_OUD)) && (await sessionMember('kamp', IPHONE_OUD))
);
check(
  'de anderen staan er nog: iPad, nieuwe iPhone, Android',
  JSON.stringify(await members()) === JSON.stringify([IPAD, IPHONE_NIEUW, ANDROID].sort())
);
{
  const r = await as(IPHONE_OUD, `select 1 from public.sessions where id = 'zomer'`);
  check('het oude account ziet de lijst van de groep niet meer', !r.error && r.rows.length === 0);
}
{
  const r = await as(IPAD, `select public.add_group_admin('g', '${IPHONE_NIEUW}')`);
  check('de nieuwe iPhone wordt weer groepsbeheerder', !r.error && (await admins()).includes(IPHONE_NIEUW), r.error?.message);
}

// -- twee beheerders halen elkaar weg: de tweede is dan al geen beheerder meer
{
  await as(IPHONE_NIEUW, `select public.remove_group_member('g', '${IPAD}')`);
  const r = await as(IPAD, `select public.remove_group_member('g', '${IPHONE_NIEUW}')`);
  check(
    'wie net is weggehaald, kan de ander niet meer weghalen; de groep houdt een beheerder',
    r.error && JSON.stringify(await admins()) === JSON.stringify([IPHONE_NIEUW]),
    JSON.stringify(await admins())
  );
}
{
  const r = await as(IPAD, `select public.join_group('K4P7QX')`);
  check('een weggehaald toestel kan met de groepscode weer meedoen', !r.error && (await members()).includes(IPAD), r.error?.message);
}

console.log(`\n${passed} gelukt, ${failed} mislukt`);
process.exit(failed === 0 ? 0 : 1);
