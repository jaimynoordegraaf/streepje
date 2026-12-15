/**
 * Proeft migratie 026 (een betaling van een ander toestel blijft staan) op een
 * echte Postgres.
 *
 *     node supabase/test/geen-overschrijven.mjs
 *
 * Draait schema.sql, 018, 019, 022, 023 en 026 op PGlite, net als
 * lijst-afsluiten.mjs. Versturen gaat zoals PostgREST een upsert van
 * supabase-js uitvoert: insert ... on conflict (id) do update, met de kolommen
 * die in de verzending voorkomen.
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

const IPAD = '00000000-0000-0000-0000-0000000000a1'; // maakt de lijsten
const ANDROID = '00000000-0000-0000-0000-0000000000a2'; // tweede beheerder
const IPHONE = '00000000-0000-0000-0000-0000000000a3'; // derde beheerder
const LID = '00000000-0000-0000-0000-0000000000b2'; // doet mee, geen beheerder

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
await run('023-lijst-afsluiten.sql');
await db.exec(`grant all on all tables in schema public to authenticated; grant execute on all functions in schema public to authenticated;`);
await db.exec(`insert into auth.users (id) values ('${IPAD}'), ('${ANDROID}'), ('${IPHONE}'), ('${LID}');`);

async function as(uid, sql, params = []) {
  await db.exec(`set role authenticated; select set_config('test.uid', '${uid}', false);`);
  try {
    const res = await db.query(sql, params);
    return { rows: res.rows, error: null };
  } catch (error) {
    return { rows: [], error };
  } finally {
    await db.exec(`reset role; select set_config('test.uid', '', false);`);
  }
}

/** Zoals PostgREST een upsert van supabase-js uitvoert. */
async function upsert(uid, table, rows) {
  const cols = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const list = cols.join(', ');
  const set = cols.filter((c) => c !== 'id').map((c) => `${c} = excluded.${c}`).join(', ');
  const result = await as(
    uid,
    `insert into public.${table} (${list})
     select ${list} from jsonb_populate_recordset(null::public.${table}, $1::jsonb)
     on conflict (id) do update set ${set}
     returning *`,
    [JSON.stringify(rows)]
  );
  if (result.error) console.log('        fout:', result.error.message);
  return result;
}

/** Een persoon zoals de app hem verstuurt (fromPerson in src/lib/sync.ts). */
const person = (session, id, name, over = {}) => ({
  id,
  session_id: session,
  name,
  note: null,
  paid: false,
  paid_cents: 0,
  paid_at: null,
  removed_at: null,
  removed_by: null,
  member_id: null,
  billing: 'tonight',
  guest_of: null,
  roster_id: null,
  ...over,
});
const item = (session, id, name, price, over = {}) => ({
  id,
  session_id: session,
  name,
  price_cents: price,
  category: 'drink',
  hidden: false,
  ledger: null,
  ...over,
});
/** Met basis: zo stuurt de nieuwe app. De basis is de rij zoals de server hem gaf. */
const withBase = (row, base, op) => ({ ...row, base: { ...base, op } });
const withoutSession = ({ session_id, ...rest }) => rest;
let opCounter = 0;
const nextOp = () => `op-${++opCounter}`;

const get = async (table, id) => (await db.query(`select * from public.${table} where id = $1`, [id])).rows[0];
const asBase = (row) => {
  const { base, applied_ops, session_id, ...rest } = row;
  return {
    ...rest,
    paid_at: rest.paid_at ? new Date(rest.paid_at).toISOString() : null,
    removed_at: rest.removed_at ? new Date(rest.removed_at).toISOString() : null,
  };
};

async function newList(id, code) {
  await as(IPAD, `select public.create_session('${id}', '${code}', 'Lijst ${id}', 'event')`);
  // In een groep, zoals de app het doet: sinds 033 geeft de code van een lijst zelf
  // geen toegang meer. Rechtstreeks gezet, want om de groep gaat het hier niet.
  await db.exec(`
    insert into public.groups (id, name, join_code) values ('ploeg', 'Ploeg', 'PLOEGX') on conflict do nothing;
    insert into public.group_members (group_id, user_id)
      select 'ploeg', u::uuid from unnest(array['${IPAD}', '${ANDROID}', '${IPHONE}', '${LID}']) u on conflict do nothing;
    update public.sessions set group_id = 'ploeg' where id = '${id}';
  `);
  for (const phone of [ANDROID, IPHONE, LID]) await as(phone, `select public.join_session('${code}')`);
  await as(IPAD, `select public.add_admin('${id}', '${ANDROID}')`);
  await as(IPAD, `select public.add_admin('${id}', '${IPHONE}')`);
  await upsert(IPAD, 'session_people', [
    withBase(person(id, `${id}-jan`, 'Jan'), {}, nextOp()),
    withBase(person(id, `${id}-piet`, 'Piet'), {}, nextOp()),
    withBase(person(id, `${id}-kees`, 'Kees'), {}, nextOp()),
  ]);
}

const T = (hhmm, day = '2026-11-29') => new Date(`${day}T${hhmm}:00.000Z`).toISOString();

// Voor wie meer migraties ná 026 wil meeproeven, bijvoorbeeld de bewakers van 027:
//   EXTRA_MIGRATIONS=024-web-beheer.sql,027-web-schrijven.sql node supabase/test/geen-overschrijven.mjs
const extra = (process.env.EXTRA_MIGRATIONS ?? '').split(',').map((name) => name.trim()).filter(Boolean);

console.log('migratie 026');
await run('026-geen-overschrijven.sql');
await run('026-geen-overschrijven.sql');
for (const name of extra) await run(name);
check('026 draait twee keer zonder fout', true);

// ------------------------------------------------- scenario 1, oude app ----
await newList('s1', 'SSSSS1');
{
  const stale = await Promise.all(['jan', 'piet', 'kees'].map(async (n) => asBase(await get('session_people', `s1-${n}`))));
  const jan = await get('session_people', 's1-jan');
  await upsert(IPAD, 'session_people', [
    withBase(person('s1', 's1-jan', 'Jan', { paid: true, paid_cents: 2000, paid_at: T('21:00') }), asBase(jan), nextOp()),
  ]);
  check('iPad legt €20 vast voor Jan', (await get('session_people', 's1-jan')).paid_cents === 2000);

  // De Android was een week dicht en draait nog de oude app: hele lijst, oude stand, geen basis.
  const r = await upsert(ANDROID, 'session_people', stale.map((row) => ({ ...row, session_id: 's1' })));
  check('oude app stuurt zijn oude stand zonder fout', r.error === null);
  let now = await get('session_people', 's1-jan');
  check('scenario 1, oude app: de €20 van Jan blijft staan', now.paid_cents === 2000 && now.paid === true, JSON.stringify(now));

  await upsert(ANDROID, 'session_people', [person('s1', 's1-jan', 'Jan', { paid_cents: 500, paid_at: T('20:00') })]);
  now = await get('session_people', 's1-jan');
  check('een oudere betaling (€5 om 20:00) laat de nieuwere €20 staan', now.paid_cents === 2000, now.paid_cents);

  await upsert(ANDROID, 'session_people', [person('s1', 's1-jan', 'Jan', { paid: true, paid_cents: 2500, paid_at: T('22:00') })]);
  now = await get('session_people', 's1-jan');
  check('oude app legt een nieuwe betaling vast: die wint', now.paid_cents === 2500, now.paid_cents);

  await upsert(ANDROID, 'session_people', [person('s1', 's1-jan', 'Jan', { paid_cents: 0, paid_at: null })]);
  check('oude app kan een betaling niet naar €0 zetten', (await get('session_people', 's1-jan')).paid_cents === 2500);

  const piet = await get('session_people', 's1-piet');
  await upsert(IPAD, 'session_people', [
    withBase(person('s1', 's1-piet', 'Piet', { removed_at: T('21:30'), removed_by: 'iPad' }), asBase(piet), nextOp()),
  ]);
  await upsert(ANDROID, 'session_people', [person('s1', 's1-piet', 'Piet')]);
  now = await get('session_people', 's1-piet');
  check('oude app: wie weggehaald is blijft weggehaald', now.removed_at !== null && now.removed_by === 'iPad');

  await upsert(ANDROID, 'session_people', [person('s1', 's1-kees', 'Kees de B.', { removed_at: T('22:10'), removed_by: 'Android' })]);
  now = await get('session_people', 's1-kees');
  check('oude app kan nog iemand weghalen', now.removed_at !== null && now.removed_by === 'Android');
  check('oude app: andere velden werken zoals altijd (naam)', now.name === 'Kees de B.', now.name);
}

// --------------------------------------- scenario 2, twee keer offline ----
for (const [label, order] of [
  ['iPad eerst', ['ipad', 'iphone']],
  ['iPhone eerst', ['iphone', 'ipad']],
]) {
  const id = order[0] === 'ipad' ? 's2a' : 's2b';
  await newList(id, id === 's2a' ? 'SSSS2A' : 'SSSS2B');
  const base = {
    jan: asBase(await get('session_people', `${id}-jan`)),
    piet: asBase(await get('session_people', `${id}-piet`)),
    kees: asBase(await get('session_people', `${id}-kees`)),
  };
  const sends = {
    ipad: () =>
      upsert(IPAD, 'session_people', [
        withBase(person(id, `${id}-jan`, 'Jan', { paid_cents: 1000, paid_at: T('20:00') }), base.jan, nextOp()),
        withBase(person(id, `${id}-piet`, 'Piet', { removed_at: T('20:01'), removed_by: 'iPad' }), base.piet, nextOp()),
      ]),
    iphone: () =>
      upsert(IPHONE, 'session_people', [
        withBase(person(id, `${id}-jan`, 'Jan', { paid: true, paid_cents: 500, paid_at: T('20:30') }), base.jan, nextOp()),
        withBase(person(id, `${id}-kees`, 'Kees de B.'), base.kees, nextOp()),
      ]),
  };
  for (const phone of order) await sends[phone]();
  const jan = await get('session_people', `${id}-jan`);
  const piet = await get('session_people', `${id}-piet`);
  const kees = await get('session_people', `${id}-kees`);
  check(`scenario 2 (${label}): Jan heeft €15 betaald`, jan.paid_cents === 1500, jan.paid_cents);
  check(`scenario 2 (${label}): betaald om 20:30`, new Date(jan.paid_at).toISOString() === T('20:30'));
  check(`scenario 2 (${label}): Piet is weggehaald`, piet.removed_at !== null && piet.name === 'Piet');
  check(`scenario 2 (${label}): Kees heet "Kees de B." en is niet weggehaald`, kees.name === 'Kees de B.' && kees.removed_at === null);
}

// ------------------------------------------------------ terugdraaien ----
{
  // Op s2a staat Jan op €15: €10 van de iPad, €5 van de iPhone. De iPad kent
  // na zijn eigen verzending €10 als basis en draait die terug.
  const ipadBase = { ...asBase(await get('session_people', 's2a-jan')), paid_cents: 1000, paid_at: T('20:00') };
  await upsert(IPAD, 'session_people', [withBase(person('s2a', 's2a-jan', 'Jan'), ipadBase, nextOp())]);
  let jan = await get('session_people', 's2a-jan');
  check('terugdraaien met basis haalt alleen het eigen deel eraf', jan.paid_cents === 500 && jan.paid_at !== null, jan.paid_cents);

  const iphoneBase = asBase(jan);
  await upsert(IPHONE, 'session_people', [withBase(person('s2a', 's2a-jan', 'Jan'), iphoneBase, nextOp())]);
  jan = await get('session_people', 's2a-jan');
  check('alles terugdraaien geeft €0 en geen tijdstip', jan.paid_cents === 0 && jan.paid_at === null, JSON.stringify(jan));

  await upsert(IPHONE, 'session_people', [withBase(person('s2a', 's2a-jan', 'Jan', { paid_cents: 100, paid_at: T('23:00') }), { ...asBase(jan), paid_cents: 1000 }, nextOp())]);
  jan = await get('session_people', 's2a-jan');
  check('betaald bedrag wordt nooit negatief', jan.paid_cents === 0, jan.paid_cents);
}

// --------------------------------------------- hetzelfde veld, twee keer ----
{
  const base = asBase(await get('session_people', 's2b-piet'));
  const a = await upsert(IPAD, 'session_people', [withBase(person('s2b', 's2b-piet', 'Piet J.', { removed_at: base.removed_at, removed_by: base.removed_by }), base, nextOp())]);
  const b = await upsert(IPHONE, 'session_people', [withBase(person('s2b', 's2b-piet', 'Piet K.', { removed_at: base.removed_at, removed_by: base.removed_by }), base, nextOp())]);
  const piet = await get('session_people', 's2b-piet');
  check('hetzelfde veld op twee toestellen: de laatste wint, zonder fout', a.error === null && b.error === null && piet.name === 'Piet K.', piet.name);
}

// ---------------------------------------------------------- twee keer ----
{
  await newList('s3', 'SSSSS3');
  const base = asBase(await get('session_people', 's3-jan'));
  const row = withBase(person('s3', 's3-jan', 'Jan', { paid_cents: 1000, paid_at: T('20:00') }), base, 'zelfde-op');
  await upsert(IPAD, 'session_people', [row]);
  await upsert(IPAD, 'session_people', [row]);
  check('dezelfde verzending twee keer telt één keer', (await get('session_people', 's3-jan')).paid_cents === 1000);

  // Tussendoor een ander toestel; de herhaling telt nog steeds niet mee.
  const other = asBase(await get('session_people', 's3-jan'));
  await upsert(IPHONE, 'session_people', [withBase(person('s3', 's3-jan', 'Jan', { paid_cents: 1500, paid_at: T('20:10') }), other, nextOp())]);
  const again = await upsert(IPAD, 'session_people', [row]);
  const jan = await get('session_people', 's3-jan');
  check('ook na een wijziging van een ander toestel telt de herhaling niet', jan.paid_cents === 1500, jan.paid_cents);
  check('de herhaling geeft de rij van de server terug', again.rows.length === 1 && again.rows[0].paid_cents === 1500);
  check('er worden hooguit tien verzendingen per rij onthouden', jan.applied_ops.length <= 10 && jan.applied_ops.includes('zelfde-op'));
}

// ------------------------------------------------------------- gewoon lid ----
{
  const base = asBase(await get('session_people', 's3-kees'));
  await upsert(LID, 'session_people', [
    withBase(person('s3', 's3-kees', 'Kees L.', { paid: true, paid_cents: 9999, paid_at: T('23:00'), removed_at: T('23:00'), removed_by: 'lid' }), base, nextOp()),
  ]);
  const kees = await get('session_people', 's3-kees');
  check('gewoon lid met basis legt geen betaling vast', kees.paid_cents === 0 && kees.paid === false);
  check('gewoon lid met basis haalt niemand weg', kees.removed_at === null);
  check('gewoon lid mag wel een naam aanpassen', kees.name === 'Kees L.', kees.name);

  const add = await upsert(LID, 'session_people', [withBase(person('s3', 's3-gast', 'Gast', { paid_cents: 500, paid_at: T('23:00') }), {}, nextOp())]);
  const gast = await get('session_people', 's3-gast');
  check('gewoon lid voegt iemand toe, zonder betaling', add.error === null && gast && gast.paid_cents === 0);
}

// ------------------------------------------------------------------ menu ----
{
  await upsert(IPAD, 'session_items', [
    withBase(item('s3', 's3-bier', 'Bier', 250), {}, nextOp()),
    withBase(item('s3', 's3-cola', 'Cola', 200), {}, nextOp()),
  ]);
  const stale = { bier: asBase(await get('session_items', 's3-bier')), cola: asBase(await get('session_items', 's3-cola')) };
  await upsert(IPAD, 'session_items', [withBase(item('s3', 's3-bier', 'Bier', 300), stale.bier, nextOp())]);
  await upsert(ANDROID, 'session_items', [
    withBase(item('s3', 's3-bier', 'Bier', 250), stale.bier, nextOp()),
    withBase(item('s3', 's3-cola', 'Cola', 220), stale.cola, nextOp()),
  ]);
  check('menu met basis: een verouderd toestel laat de nieuwe bierprijs staan', (await get('session_items', 's3-bier')).price_cents === 300);
  check('menu met basis: zijn eigen wijziging (cola) komt aan', (await get('session_items', 's3-cola')).price_cents === 220);

  await upsert(LID, 'session_items', [withBase(item('s3', 's3-cola', 'Cola', 1), asBase(await get('session_items', 's3-cola')), nextOp())]);
  check('gewoon lid wijzigt geen prijs, ook niet met basis', (await get('session_items', 's3-cola')).price_cents === 220);
  await upsert(LID, 'session_items', [withBase(item('s3', 's3-wijn', 'Wijn', 1), {}, nextOp())]);
  check('gewoon lid voegt geen menu-item toe', (await get('session_items', 's3-wijn')) === undefined);

  await upsert(ANDROID, 'session_items', [item('s3', 's3-bier', 'Bier', 250)]);
  check('menu zonder basis (oude app): de laatste wint, zoals altijd', (await get('session_items', 's3-bier')).price_cents === 250);
}

// --------------------------------------------------------------- overig ----
{
  const withBaseLeft = await db.query(
    `select (select count(*) from public.session_people where base is not null)
          + (select count(*) from public.session_items where base is not null) as n`
  );
  check('base staat na elke schrijfactie leeg in de tabel', Number(withBaseLeft.rows[0].n) === 0);

  const plain = await upsert(IPAD, 'session_people', [person('s3', 's3-oud', 'Toegevoegd door een oude app')]);
  check('een nieuwe rij zonder basis werkt', plain.error === null && (await get('session_people', 's3-oud')) !== undefined);

  await db.exec(`update public.session_people set paid_cents = 4242, base = '{"op":"x","paid_cents":0}' where id = 's3-oud'`);
  const sqlEditor = await get('session_people', 's3-oud');
  check('vanuit de SQL-editor gaat een wijziging gewoon door', sqlEditor.paid_cents === 4242 && sqlEditor.base === null);

  const before = (await db.query(`select id, paid_cents, name, removed_at from public.session_people order by id`)).rows;
  await run('026-geen-overschrijven.sql');
  for (const name of extra) await run(name);
  const after = (await db.query(`select id, paid_cents, name, removed_at from public.session_people order by id`)).rows;
  check('026 opnieuw draaien verandert niets aan de gegevens', JSON.stringify(before) === JSON.stringify(after));

  const del = await as(LID, `delete from public.session_people where id = 's3-jan'`);
  check('gewoon lid wist nog steeds niemand', del.error === null && (await get('session_people', 's3-jan')) !== undefined);
}

console.log(`\n${passed} goed, ${failed} fout`);
process.exit(failed === 0 ? 0 : 1);
