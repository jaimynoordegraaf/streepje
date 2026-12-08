/**
 * Proeft migratie 031 (de voorraad van de groep) op een echte Postgres.
 *
 *     node supabase/test/voorraad.mjs
 *
 * Draait schema.sql en 018 tot en met 029 op PGlite, en dan 031 twee keer. Het
 * belangrijkste dat hier bewezen wordt:
 *   - alleen een groepsbeheerder en recht 2 of 3 op het web schrijven; recht 1
 *     leest; een gewoon lid, een andere groep en anon krijgen niets;
 *   - de tabellen zijn rechtstreeks voor niemand te lezen of te schrijven;
 *   - een regel twee keer sturen geeft één regel; een foute regel houdt de rest
 *     niet tegen; een regel van een andere groep is niet te raken;
 *   - een product aanpassen gaat per veld;
 *   - het overzicht telt de streepjes per kolom, binnen de grenzen, met de prijs
 *     van het moment van turven, en alleen van de eigen groep.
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

const IPAD = '00000000-0000-0000-0000-0000000000a1'; // groepsbeheerder
const IPHONE = '00000000-0000-0000-0000-0000000000b2'; // gewoon lid
const ANDERE = '00000000-0000-0000-0000-0000000000e5'; // beheerder van een andere groep
const VREEMD = '00000000-0000-0000-0000-0000000000f6'; // nergens lid
const R1 = '00000000-0000-0000-0000-0000000000d1'; // web, recht 1
const R2 = '00000000-0000-0000-0000-0000000000d2'; // web, recht 2
const R3 = '00000000-0000-0000-0000-0000000000d3'; // web, recht 3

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
  ('${IPAD}', null, null, true), ('${IPHONE}', null, null, true), ('${ANDERE}', null, null, true),
  ('${VREEMD}', null, null, true),
  ('${R1}', 'r1@voorbeeld.nl', now(), false),
  ('${R2}', 'r2@voorbeeld.nl', now(), false),
  ('${R3}', 'r3@voorbeeld.nl', now(), false);
`);

const run = (file) => db.exec(readFileSync(join(here, '..', file), 'utf8'));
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
await db.exec(`grant all on public.group_web_access to authenticated;`);
await run('031-voorraad.sql');
// Supabase geeft nieuwe tabellen en functies standaard aan iedereen. Doe dat hier
// na, en draai 031 opnieuw: dan moet hij het zelf weer dichtzetten.
await db.exec(`
grant all on public.stock_products, public.stock_moves to anon, authenticated;
grant execute on all functions in schema public to anon, authenticated;
`);
await run('031-voorraad.sql');

let queue = Promise.resolve();
function as(uid, sql, params = [], role = 'authenticated') {
  const result = queue.then(() => asNow(uid, sql, params, role));
  queue = result.catch(() => {});
  return result;
}
async function asNow(uid, sql, params, role) {
  await db.exec(`set role ${role}; select set_config('test.uid', '${uid ?? ''}', false);`);
  try {
    const res = await db.query(sql, params);
    return { rows: res.rows, error: null };
  } catch (error) {
    return { rows: [], error };
  } finally {
    await db.exec(`reset role; select set_config('test.uid', '', false);`);
  }
}
const one = async (sql) => (await db.query(sql)).rows[0];
const call = (uid, fn, args, role) =>
  as(uid, `select public.${fn}(${args.map((_, i) => '$' + (i + 1)).join(', ')}) as r`, args, role);
const add = (uid, group, rows) => call(uid, 'stock_add', [group, JSON.stringify(rows)]);
const save = (uid, group, id, patch) => call(uid, 'stock_save_product', [group, id, JSON.stringify(patch)]);
const msg = (res) => String(res.error?.message ?? '');

console.log('migratie 031');
check('draait twee keer zonder fout', true);

// -- opzet
await as(IPAD, `select public.create_group('g', 'Stambar', 'K4P7QX')`);
await as(IPHONE, `select public.join_group('K4P7QX')`);
await as(ANDERE, `select public.create_group('h', 'Andere groep', 'ANDERX')`);
for (const [email, level] of [['r1@voorbeeld.nl', 1], ['r2@voorbeeld.nl', 2], ['r3@voorbeeld.nl', 3]]) {
  await as(IPAD, `select public.invite_web_access('g', '${email}', ${level})`);
}
for (const uid of [R1, R2, R3]) await as(uid, `select public.claim_web_access()`);

// ------------------------------------------------------------- het recht ----
console.log('recht');
{
  const level = async (uid) => (await as(uid, `select public.stock_read('g') as r`)).rows[0]?.r?.level ?? 0;
  check('groepsbeheerder: recht 2', (await level(IPAD)) === 2);
  check('web recht 1: recht 1', (await level(R1)) === 1);
  check('web recht 2: recht 2', (await level(R2)) === 2);
  check('web recht 3: recht 2', (await level(R3)) === 2);
  for (const [name, uid] of [['gewoon lid', IPHONE], ['andere groep', ANDERE], ['vreemde', VREEMD]]) {
    const res = await call(uid, 'stock_read', ['g']);
    check(`${name} leest niets`, /No access/.test(msg(res)), msg(res));
  }
  const none = await call(null, 'stock_read', ['g']);
  check('zonder gebruiker leest niets', /No access/.test(msg(none)), msg(none));
  const anon = await call(null, 'stock_read', ['g'], 'anon');
  check('anon mag de functie niet aanroepen', /permission denied/.test(msg(anon)), msg(anon));
  const missing = await call(IPAD, 'stock_read', ['bestaat-niet']);
  check('een groep die niet bestaat: geen toegang (geen NULL-lek)', /No access/.test(msg(missing)), msg(missing));
  const helper = await call(IPAD, 'stock_level', ['g']);
  check('stock_level is niet rechtstreeks aan te roepen', /permission denied/.test(msg(helper)), msg(helper));
  const r1other = await call(R1, 'stock_read', ['h']);
  check('recht 1 in de ene groep leest de andere niet', /No access/.test(msg(r1other)), msg(r1other));
}

// ------------------------------------------------------------- producten ----
console.log('producten');
{
  const p = await save(IPAD, 'g', 'prod-pils-0001', { name: 'Pils', ledger: 'bier', unit: 'flesje', pack_name: 'krat', pack_size: 24 });
  check('groepsbeheerder maakt een product', p.rows[0]?.r?.name === 'Pils', msg(p));
  const tap = await save(R2, 'g', 'prod-tap-00001', { name: 'Tapbier', ledger: 'bier', unit: 'glas', pack_name: 'fust', pack_size: 75, halves: true });
  check('recht 2 maakt een product', tap.rows[0]?.r?.halves === true, msg(tap));
  await save(IPAD, 'g', 'prod-cola-0001', { name: 'Cola', ledger: 'fris', unit: 'glas', pack_name: 'fles', pack_size: 6.5, halves: true });
  for (const [name, uid] of [['recht 1', R1], ['gewoon lid', IPHONE], ['andere groep', ANDERE]]) {
    const res = await save(uid, 'g', 'prod-nope-0001', { name: 'Nee', ledger: 'fris' });
    check(`${name} maakt geen product`, /No access/.test(msg(res)), msg(res));
  }
  const overig = await save(IPAD, 'g', 'prod-bbq-00001', { name: 'BBQ', ledger: 'overig' });
  check('Overig kan geen product zijn', overig.error !== null);
  const noName = await save(IPAD, 'g', 'prod-leeg-0001', { ledger: 'fris' });
  check('zonder naam geen product', noName.error !== null);

  // Per veld: de app hernoemt, het web past tegelijk het aantal aan.
  await save(IPAD, 'g', 'prod-tap-00001', { name: 'Tapbier (Hertog Jan)' });
  await save(R3, 'g', 'prod-tap-00001', { pack_size: 72 });
  const t = await one(`select name, pack_size, halves, unit from public.stock_products where id = 'prod-tap-00001'`);
  check('per veld: naam van de app en aantal van het web blijven allebei', t.name === 'Tapbier (Hertog Jan)' && Number(t.pack_size) === 72 && t.halves === true && t.unit === 'glas', JSON.stringify(t));

  await save(IPAD, 'g', 'prod-cola-0001', { removed: true });
  check('weghalen zet removed_at', (await one(`select removed_at from public.stock_products where id = 'prod-cola-0001'`)).removed_at !== null);
  await save(IPAD, 'g', 'prod-cola-0001', { removed: false });
  check('terugzetten maakt removed_at leeg', (await one(`select removed_at from public.stock_products where id = 'prod-cola-0001'`)).removed_at === null);

  await save(ANDERE, 'h', 'prod-elders-01', { name: 'Elders', ledger: 'bier' });
  const steal = await save(ANDERE, 'h', 'prod-pils-0001', { name: 'Van mij' });
  check('een product van een andere groep is niet te raken', /Unknown product/.test(msg(steal)), msg(steal));
  check('en heet nog steeds Pils', (await one(`select name from public.stock_products where id = 'prod-pils-0001'`)).name === 'Pils');
}

// ------------------------------------------------------------- regels ----
console.log('regels');
{
  const T1 = '2026-09-01T20:00:00Z';
  const rows = [
    { id: 'tel1-pils-0001', kind: 'count', product_id: 'prod-pils-0001', quantity: 77, count_id: 'telling-00001', at: T1, who: 'Bar-iPad' },
    { id: 'tel1-tap-00001', kind: 'count', product_id: 'prod-tap-00001', quantity: 37.5, count_id: 'telling-00001', at: T1, who: 'Bar-iPad' },
    { id: 'in-pils-000001', kind: 'in', product_id: 'prod-pils-0001', quantity: 240, cost_cents: 15600, at: '2026-09-12T10:00:00Z', who: 'Bar-iPad' },
    { id: 'out-pils-00001', kind: 'out', product_id: 'prod-pils-0001', quantity: 4, note: 'krat gevallen', at: '2026-10-20T21:00:00Z', who: 'Bar-iPad' },
    { id: 'out-zonder-001', kind: 'out', product_id: 'prod-pils-0001', quantity: 2, at: '2026-10-20T21:00:00Z' },
    { id: 'in-elders-0001', kind: 'in', product_id: 'prod-elders-01', quantity: 1, at: '2026-10-20T21:00:00Z' },
    { id: 'in-toekomst-01', kind: 'in', product_id: 'prod-pils-0001', quantity: 1, at: '2031-01-01T00:00:00Z' },
    { id: 'in-nul-0000001', kind: 'in', product_id: 'prod-pils-0001', quantity: 0, at: T1 },
    { id: 'tel-zonder-id1', kind: 'count', product_id: 'prod-pils-0001', quantity: 3, at: T1 },
    { id: 'raar-00000001', kind: 'weg', product_id: 'prod-pils-0001', quantity: 3, at: T1 },
    { id: 'in-tekst-00001', kind: 'in', product_id: 'prod-pils-0001', quantity: 'veel', at: T1 },
  ];
  const res = await add(IPAD, 'g', rows);
  const out = res.rows[0]?.r ?? {};
  check('de groepsbeheerder voegt regels toe', Array.isArray(out.done) && out.done.length === 4, JSON.stringify(out) + msg(res));
  check('eraf zonder reden wordt geweigerd', out.refused?.includes('out-zonder-001'));
  check('een product van een andere groep wordt geweigerd', out.refused?.includes('in-elders-0001'));
  check('een moment ver in de toekomst wordt geweigerd', out.refused?.includes('in-toekomst-01'));
  check('inkoop van nul wordt geweigerd', out.refused?.includes('in-nul-0000001'));
  check('een telling zonder telling-id wordt geweigerd', out.refused?.includes('tel-zonder-id1'));
  check('een onbekende soort wordt geweigerd', out.refused?.includes('raar-00000001'));
  check('tekst als aantal wordt geweigerd', out.refused?.includes('in-tekst-00001'));
  check('een half fust blijft een half', Number((await one(`select quantity from public.stock_moves where id = 'tel1-tap-00001'`)).quantity) === 37.5);
  const app = await one(`select who, source from public.stock_moves where id = 'in-pils-000001'`);
  check('vanuit de app: de naam van het toestel, bron app', app.who === 'Bar-iPad' && app.source === 'app', JSON.stringify(app));

  const again = await add(IPAD, 'g', rows.slice(0, 3));
  check('nog een keer sturen: alles gedaan', again.rows[0]?.r?.done?.length === 3, JSON.stringify(again.rows[0]?.r));
  check('en niets dubbel', Number((await one(`select count(*) as n from public.stock_moves where group_id = 'g'`)).n) === 4);

  const web = await add(R2, 'g', [{ id: 'in-web-0000001', kind: 'in', product_id: 'prod-cola-0001', quantity: 39, cost_cents: 2400, at: '2026-11-07T12:00:00Z', who: 'verzonnen' }]);
  check('recht 2 voegt een regel toe', web.rows[0]?.r?.done?.length === 1, msg(web));
  const w = await one(`select who, source from public.stock_moves where id = 'in-web-0000001'`);
  check('vanaf het web: het e-mailadres, bron web, niet wat de pagina stuurde', w.who === 'r2@voorbeeld.nl' && w.source === 'web', JSON.stringify(w));

  for (const [name, uid] of [['recht 1', R1], ['gewoon lid', IPHONE], ['andere groep', ANDERE], ['vreemde', VREEMD]]) {
    const r = await add(uid, 'g', [{ id: 'in-mag-niet-01', kind: 'in', product_id: 'prod-pils-0001', quantity: 1, at: T1 }]);
    check(`${name} voegt niets toe`, /No access/.test(msg(r)), msg(r));
  }
  const anon = await as(null, `select public.stock_add('g', '[]'::jsonb)`, [], 'anon');
  check('anon mag stock_add niet aanroepen', /permission denied/.test(msg(anon)), msg(anon));

  // Wegstrepen
  const v = await add(IPAD, 'g', [{ id: 'void-out-00001', kind: 'void', voids: 'out-pils-00001', at: '2026-10-21T10:00:00Z' }]);
  check('een regel wegstrepen', v.rows[0]?.r?.done?.includes('void-out-00001'), JSON.stringify(v.rows[0]?.r));
  const vv = await add(IPAD, 'g', [{ id: 'void-void-0001', kind: 'void', voids: 'void-out-00001', at: '2026-10-21T10:00:00Z' }]);
  check('een wegstreping wegstrepen kan niet', vv.rows[0]?.r?.refused?.includes('void-void-0001'));
  await add(ANDERE, 'h', [{ id: 'in-h-00000001', kind: 'in', product_id: 'prod-elders-01', quantity: 1, at: T1 }]);
  const cross = await add(IPAD, 'g', [{ id: 'void-h-000001', kind: 'void', voids: 'in-h-00000001', at: T1 }]);
  check('een regel van een andere groep wegstrepen kan niet', cross.rows[0]?.r?.refused?.includes('void-h-000001'));
  const clash = await add(IPAD, 'g', [{ id: 'in-h-00000001', kind: 'in', product_id: 'prod-pils-0001', quantity: 1, at: T1 }]);
  check('een id dat al in een andere groep staat: geweigerd, niet overgenomen', clash.rows[0]?.r?.refused?.includes('in-h-00000001'));
  check('en die regel is nog van de andere groep', (await one(`select group_id from public.stock_moves where id = 'in-h-00000001'`)).group_id === 'h');

  const read = (await call(R1, 'stock_read', ['g'])).rows[0]?.r;
  check('recht 1 leest de producten en de regels', read?.products?.length === 3 && read?.moves?.length === 6, JSON.stringify({ p: read?.products?.length, m: read?.moves?.length }));
  check('de regels van een andere groep staan er niet bij', !read?.moves?.some((m) => m.id === 'in-h-00000001'));
  check('er staat geen gebruikers-id in', !JSON.stringify(read).includes(IPAD));

  const tooMany = await add(IPAD, 'g', Array.from({ length: 501 }, (_, i) => ({ id: `veel-${String(i).padStart(8, '0')}` })));
  check('meer dan 500 regels tegelijk wordt geweigerd', tooMany.error !== null);
}

// ------------------------------------------------------- rechtstreeks ----
console.log('rechtstreeks in de tabellen');
{
  for (const [name, uid] of [['groepsbeheerder', IPAD], ['recht 3', R3], ['gewoon lid', IPHONE]]) {
    const r = await as(uid, `select * from public.stock_moves`);
    check(`${name} leest stock_moves niet rechtstreeks`, r.error !== null, `${r.rows.length} rijen`);
    const w = await as(uid, `insert into public.stock_moves (id, group_id, kind, product_id, quantity, at, source) values ('direct-0000001', 'g', 'in', 'prod-pils-0001', 1, now(), 'app')`);
    check(`${name} schrijft stock_moves niet rechtstreeks`, w.error !== null);
    const u = await as(uid, `update public.stock_products set name = 'Gehackt'`);
    check(`${name} past stock_products niet rechtstreeks aan`, u.error !== null);
  }
  const a = await as(null, `select * from public.stock_products`, [], 'anon');
  check('anon leest stock_products niet', a.error !== null);
}

// ------------------------------------------------------------ overzicht ----
console.log('overzicht');
{
  await db.exec(`
    insert into public.sessions (id, join_code, name, kind, group_id, host_id) values
      ('tab', 'TABTAB', 'Lopende rekening', 'tab', 'g', '${IPAD}'),
      ('bbq', 'BBQBBQ', 'Bonte avond', 'event', 'g', '${IPAD}'),
      ('los', 'LOSLOS', 'Zonder groep', 'event', null, '${IPAD}'),
      ('ver', 'VERVER', 'Andere groep', 'tab', 'h', '${ANDERE}');
    insert into public.session_items (id, session_id, name, price_cents, category, ledger) values
      ('i-pils', 'tab', 'Pils', 110, 'drink', 'bier'),
      ('i-cola', 'tab', 'Cola', 90, 'drink', 'fris'),
      ('i-bbq', 'tab', 'BBQ', 1200, 'food', 'overig'),
      ('i-geen', 'tab', 'Iets', 100, 'drink', null),
      ('b-bier', 'bbq', 'Biertje', 150, 'drink', 'bier'),
      ('l-bier', 'los', 'Bier', 100, 'drink', 'bier'),
      ('v-bier', 'ver', 'Bier', 100, 'drink', 'bier');
  `);
  const e = (id, s, item, delta, at, price) =>
    `('${id}', '${s}', 'p', '${item}', ${delta}, 'dev', ${price ?? 'null'}, '${at}')`;
  await db.exec(`alter table public.order_entries disable trigger user;`);
  await db.exec(`insert into public.order_entries (id, session_id, person_id, item_id, delta, device_id, price_cents, created_at) values
    ${[
      e('e1', 'tab', 'i-pils', 3, '2026-09-02T20:00:00Z', 100),
      e('e2', 'tab', 'i-pils', -1, '2026-09-02T20:01:00Z', 120),
      e('e3', 'tab', 'i-pils', 2, '2026-10-02T20:00:00Z', null),
      e('e4', 'tab', 'i-cola', 4, '2026-10-02T20:00:00Z', 90),
      e('e5', 'tab', 'i-bbq', 1, '2026-10-02T20:00:00Z', 1200),
      e('e6', 'tab', 'i-geen', 5, '2026-10-02T20:00:00Z', 100),
      e('e7', 'bbq', 'b-bier', 10, '2026-11-02T20:00:00Z', 150),
      e('e8', 'los', 'l-bier', 50, '2026-10-02T20:00:00Z', 100),
      e('e9', 'ver', 'v-bier', 70, '2026-10-02T20:00:00Z', 100),
      e('e10', 'tab', 'i-pils', 9, '2026-08-31T20:00:00Z', 100),
      e('e11', 'tab', 'i-pils', 1, '2026-12-08T20:00:00Z', 100),
    ].join(',\n')};`);
  await db.exec(`alter table public.order_entries enable trigger user;`);

  const bounds = ['2026-09-01T20:00:00Z', '2026-10-15T00:00:00Z', '2026-12-08T20:00:00Z'];
  const r = await as(R1, `select public.stock_overview('g', $1::timestamptz[]) as r`, [bounds]);
  const periods = r.rows[0]?.r ?? [];
  check('twee perioden uit drie grenzen', periods.length === 2, msg(r));
  const col = (p, ledger) => periods[p]?.columns?.find((c) => c.ledger === ledger);
  check('bier periode 1: 3 - 1 + 2 = 4', col(0, 'bier')?.count === 4, JSON.stringify(periods[0]?.columns));
  check('met de prijs van het moment, en de menuprijs als die ontbreekt: 300 - 120 + 220 = 400', Number(col(0, 'bier')?.cents) === 400, JSON.stringify(col(0, 'bier')));
  check('fris periode 1: 4 voor 360', col(0, 'fris')?.count === 4 && Number(col(0, 'fris')?.cents) === 360);
  check('Overig en items zonder kolom tellen niet', !col(0, 'overig') && periods[0].columns.length === 2, JSON.stringify(periods[0].columns));
  check('een lijst zonder groep en een andere groep tellen niet', col(0, 'bier')?.count === 4);
  check('periode 2: het evenement van de groep telt mee', col(1, 'bier')?.count === 10 && Number(col(1, 'bier')?.cents) === 1500, JSON.stringify(periods[1]?.columns));
  check('vóór de eerste grens en op de laatste grens telt niet', !periods.some((p) => p.columns.some((c) => c.count === 9 || c.count === 1)));
  check('per periode de lijsten waaruit het komt', periods[0].lists.length === 1 && periods[0].lists[0].name === 'Lopende rekening' && periods[1].lists[0].name === 'Bonte avond', JSON.stringify(periods.map((p) => p.lists)));

  for (const [name, uid] of [['gewoon lid', IPHONE], ['andere groep', ANDERE]]) {
    const no = await as(uid, `select public.stock_overview('g', $1::timestamptz[]) as r`, [bounds]);
    check(`${name} ziet het overzicht niet`, /No access/.test(msg(no)), msg(no));
  }
  const empty = await as(IPAD, `select public.stock_overview('g', $1::timestamptz[]) as r`, [[bounds[0]]]);
  check('één grens: geen perioden, wel een lege lijst', Array.isArray(empty.rows[0]?.r) && empty.rows[0].r.length === 0, msg(empty));
  const nulls = await as(IPAD, `select public.stock_overview('g', null) as r`);
  check('geen grenzen: een lege lijst', Array.isArray(nulls.rows[0]?.r) && nulls.rows[0].r.length === 0, msg(nulls));
}

console.log(`\n${passed} goed, ${failed} fout`);
process.exit(failed ? 1 : 0);
