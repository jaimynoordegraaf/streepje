/**
 * Proeft de vraag waar het slot op Beheer van afhangt: "zit dit toestel nog in
 * de groep, en is het groepsbeheerder?" (fetchGroupStanding in src/lib/sync.ts).
 *
 *     node supabase/test/beheer-slot.mjs
 *
 * Geen migratie: dit leest alleen group_admins, zoals de app het doet, als
 * echte telefoons. Draait schema.sql, 019 en 022 op PGlite, net als
 * groep-beheer.mjs; zie roster.mjs voor hoe Supabase hier is nagebouwd.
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

const IPAD = '00000000-0000-0000-0000-0000000000a1'; // maakt de groep: groepsbeheerder
const IPHONE = '00000000-0000-0000-0000-0000000000b2'; // doet mee, gewoon lid
const ANDROID = '00000000-0000-0000-0000-0000000000c3'; // doet mee, wordt groepsbeheerder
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
await db.exec(`grant all on all tables in schema public to authenticated; grant execute on all functions in schema public to authenticated;`);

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

/** Precies de vragen van fetchGroupStanding: de eigen rij in group_admins en in group_members. */
async function amAdmin(uid, group = 'g') {
  const r = await as(
    uid,
    `select user_id from public.group_admins where group_id = '${group}' and user_id = '${uid}' limit 1`
  );
  if (r.error) throw r.error;
  return r.rows.length > 0;
}
async function amMember(uid, group = 'g') {
  const r = await as(
    uid,
    `select user_id from public.group_members where group_id = '${group}' and user_id = '${uid}' limit 1`
  );
  if (r.error) throw r.error;
  return r.rows.length > 0;
}

await as(IPAD, `select public.create_group('g', 'Testgroep', 'K4P7QX')`);
await as(IPHONE, `select public.join_group('K4P7QX')`);
await as(ANDROID, `select public.join_group('K4P7QX')`);
await as(VREEMD, `select public.create_group('h', 'Andere groep', 'Z9Z9Z9')`);

console.log('is dit toestel groepsbeheerder?');
check('wie de groep maakte: ja', await amAdmin(IPAD));
check('een gewoon lid: nee', !(await amAdmin(IPHONE)));
check('niet in de groep: nee', !(await amAdmin(VREEMD)));
check('lid: een lid ziet zichzelf in group_members', await amMember(IPHONE));
check('lid: wie er niet in zit, ziet niets (zoals na een andere aanmelding)', !(await amMember(VREEMD)));
check('groepsbeheerder van een andere groep telt hier niet', !(await amAdmin(VREEMD, 'g')) && (await amAdmin(VREEMD, 'h')));

{
  const r = await as(IPHONE, `insert into public.group_admins (group_id, user_id) values ('g', '${IPHONE}')`);
  check('een lid kan zichzelf niet groepsbeheerder maken', Boolean(r.error) && !(await amAdmin(IPHONE)));
}
{
  const r = await as(IPHONE, `select public.add_group_admin('g', '${IPHONE}')`);
  check('ook niet via de functie', Boolean(r.error) && !(await amAdmin(IPHONE)));
}
{
  await as(IPAD, `select public.add_group_admin('g', '${ANDROID}')`);
  check('na Maak beheerder: ja', await amAdmin(ANDROID));
}
{
  await as(IPAD, `select public.remove_group_admin('g', '${ANDROID}')`);
  check('na Intrekken: weer nee', !(await amAdmin(ANDROID)));
}
{
  await as(IPAD, `select public.add_group_admin('g', '${ANDROID}')`);
  await as(ANDROID, `select public.leave_group('g')`);
  check('wie de groep verliet: nee', !(await amAdmin(ANDROID)) && !(await amMember(ANDROID)));
}

console.log(`\n${passed} gelukt, ${failed} mislukt`);
process.exit(failed === 0 ? 0 : 1);
