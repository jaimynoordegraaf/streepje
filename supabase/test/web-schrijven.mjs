/**
 * Proeft migratie 027 (beheer op het web, fase 2: menu, prijzen en personen)
 * op een echte Postgres.
 *
 *     node supabase/test/web-schrijven.mjs
 *
 * Draait schema.sql, 018, 019, 022, 023, 024, 025, 026 en 027 op PGlite, net als
 * web-beheer.mjs. Het belangrijkste dat hier bewezen wordt:
 *   - een webgebruiker met recht 2 wijzigt menu en namen, en niets anders;
 *   - recht 1 en alles buiten de functies blijft dicht;
 *   - een betaling van een telefoon raakt niet kwijt door een wijziging op het web
 *     en andersom (de samenvoeging van 026);
 *   - de telefoons houden hun gedrag: zie ook EXTRA_MIGRATIONS in
 *     geen-overschrijven.mjs, dat dezelfde bewakers met 027 erbij proeft.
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
const IPHONE = '00000000-0000-0000-0000-0000000000b2'; // gewoon lid
const ANDERE = '00000000-0000-0000-0000-0000000000e5'; // andere groep
const KIJKER = '00000000-0000-0000-0000-0000000000d1'; // web, recht 1
const REDACTEUR = '00000000-0000-0000-0000-0000000000d2'; // web, recht 2
const VREEMD = '00000000-0000-0000-0000-0000000000d3'; // web, bevestigd, nooit uitgenodigd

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
  ('${KIJKER}', 'kijker@voorbeeld.nl', now(), false),
  ('${REDACTEUR}', 'redacteur@voorbeeld.nl', now(), false),
  ('${VREEMD}', 'vreemd@voorbeeld.nl', now(), false);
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
await run('027-web-schrijven.sql');
await run('029-web-lijst-zonder-groep.sql');
await db.exec(`grant all on public.group_web_access to authenticated;`);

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
const one = async (sql) => (await db.query(sql)).rows[0];
const person = (id) => one(`select name, note, paid_cents, paid_at, removed_at, removed_by, billing from public.session_people where id = '${id}'`);
const item = (id) => one(`select name, price_cents, category, ledger, hidden from public.session_items where id = '${id}'`);
const edit = (uid, fn, args) => as(uid, `select public.${fn}(${args.map((_, i) => '$' + (i + 1)).join(', ')})`, args);

console.log('migratie 027');
check('draait twee keer zonder fout', true);

// -- opzet
await as(IPAD, `select public.create_group('g', 'Barploeg', 'K4P7QX')`);
await as(IPHONE, `select public.join_group('K4P7QX')`);
await as(IPAD, `select public.create_session('zomer', 'ZOMERX', 'Zomer', 'tab')`);
await as(IPAD, `update public.sessions set group_id = 'g' where id = 'zomer'`);
await as(ANDERE, `select public.create_group('h', 'Andere groep', 'ANDERX')`);
await as(ANDERE, `select public.create_session('elders', 'ELDERS', 'Elders', 'tab')`);
await as(ANDERE, `update public.sessions set group_id = 'h' where id = 'elders'`);
await as(IPAD, `select public.invite_web_access('g', 'kijker@voorbeeld.nl', 1)`);
await as(IPAD, `select public.invite_web_access('g', 'redacteur@voorbeeld.nl', 2)`);
await as(KIJKER, `select public.claim_web_access()`);
await as(REDACTEUR, `select public.claim_web_access()`);
await db.exec(`
insert into public.session_people (id, session_id, name, note, billing, paid_cents, paid_at, paid) values
  ('p1', 'zomer', 'Anne de Vries', null, 'invoice', 2000, '2026-11-20 12:00:00+00', false),
  ('p2', 'zomer', 'Bram Jansen', 'Welpen', 'invoice', 0, null, false),
  ('e1', 'elders', 'Iemand', null, 'invoice', 0, null, false);
insert into public.session_items (id, session_id, name, price_cents, category, ledger) values
  ('i1', 'zomer', 'Pils', 150, 'drink', 'bier'),
  ('i2', 'zomer', 'Cola', 100, 'drink', 'fris'),
  ('x1', 'elders', 'Elders', 100, 'drink', 'fris');
`);

// -- recht 1 en vreemden: dicht
{
  const a = await edit(KIJKER, 'web_edit_menu_item', ['zomer', 'i1', JSON.stringify({ price_cents: 1 })]);
  const b = await edit(KIJKER, 'web_edit_person', ['zomer', 'p2', JSON.stringify({ name: 'Hack' })]);
  const c = await edit(KIJKER, 'web_add_menu_item', ['zomer', 'Hack', 100, 'drink', null]);
  check('recht 1 (kijken) mag niets wijzigen', Boolean(a.error) && Boolean(b.error) && Boolean(c.error));
  check('en er is ook echt niets veranderd', (await item('i1')).price_cents === 150 && (await person('p2')).name === 'Bram Jansen');
}
{
  const a = await edit(VREEMD, 'web_edit_menu_item', ['zomer', 'i1', JSON.stringify({ price_cents: 1 })]);
  const b = await edit(IPHONE, 'web_edit_person', ['zomer', 'p2', JSON.stringify({ name: 'Hack' })]);
  const c = await edit(IPAD, 'web_edit_menu_item', ['zomer', 'i1', JSON.stringify({ price_cents: 1 })]);
  check('een ongekoppeld adres, een gewoon lid en zelfs een beheertelefoon kunnen deze functies niet gebruiken', Boolean(a.error) && Boolean(b.error) && Boolean(c.error));
}
{
  const a = await edit(REDACTEUR, 'web_edit_menu_item', ['elders', 'x1', JSON.stringify({ price_cents: 1 })]);
  const b = await edit(REDACTEUR, 'web_edit_person', ['elders', 'e1', JSON.stringify({ name: 'Hack' })]);
  check('recht 2 geldt alleen voor de lijsten van de eigen groep', Boolean(a.error) && Boolean(b.error));
  check('en de andere groep is onaangeroerd', (await item('x1')).price_cents === 100 && (await person('e1')).name === 'Iemand');
}
{
  // rechtstreeks in de tabel schrijven, zonder de functies: niets
  await as(REDACTEUR, `update public.session_items set price_cents = 1 where id = 'i1'`);
  await as(REDACTEUR, `update public.session_people set name = 'Hack', removed_at = now() where id = 'p2'`);
  await as(REDACTEUR, `insert into public.session_items (id, session_id, name, price_cents, category) values ('hack', 'zomer', 'Hack', 1, 'drink')`);
  await as(REDACTEUR, `delete from public.session_items where id = 'i2'`);
  const none = Number((await one(`select count(*)::int as n from public.session_items where id = 'hack'`)).n);
  check(
    'buiten de functies kan zelfs recht 2 niets in de tabellen schrijven',
    (await item('i1')).price_cents === 150 && (await person('p2')).name === 'Bram Jansen' && none === 0 && Boolean(await item('i2'))
  );
}
{
  // de uitzondering blijft niet hangen na een functie
  await edit(REDACTEUR, 'web_edit_menu_item', ['zomer', 'i2', JSON.stringify({ price_cents: 110 })]);
  await as(REDACTEUR, `update public.session_items set price_cents = 1 where id = 'i1'`);
  check('de uitzondering van een functie geldt niet voor wat daarna komt', (await item('i1')).price_cents === 150);
  await edit(REDACTEUR, 'web_edit_menu_item', ['zomer', 'i2', JSON.stringify({ price_cents: 100 })]);
}

// -- menu, recht 2
console.log('menu');
{
  const r = await edit(REDACTEUR, 'web_edit_menu_item', ['zomer', 'i1', JSON.stringify({ price_cents: 175, name: 'Pils (vat)', ledger: 'bier-speciaal' })]);
  const i = await item('i1');
  check('prijs, naam en kolom wijzigen', !r.error && i.price_cents === 175 && i.name === 'Pils (vat)' && i.ledger === 'bier-speciaal', r.error?.message);
}
{
  const r = await edit(REDACTEUR, 'web_edit_menu_item', ['zomer', 'i1', JSON.stringify({ hidden: true })]);
  const i = await item('i1');
  check('een item weghalen verbergt het alleen', !r.error && i.hidden === true && i.price_cents === 175);
  await edit(REDACTEUR, 'web_edit_menu_item', ['zomer', 'i1', JSON.stringify({ hidden: false, ledger: null })]);
  check('terugzetten en de kolom leegmaken kan ook', (await item('i1')).hidden === false && (await item('i1')).ledger === null);
}
{
  const bad = [
    { id: 'andere' }, { session_id: 'elders' }, { price_cents: -5 }, { price_cents: 1.5 }, { price_cents: '12' },
    { price_cents: 999999 }, { name: '   ' }, { name: 'x'.repeat(61) }, { category: 'drug' }, { ledger: 'wijn' }, { hidden: 'ja' },
  ];
  let allRefused = true;
  for (const patch of bad) {
    const r = await edit(REDACTEUR, 'web_edit_menu_item', ['zomer', 'i2', JSON.stringify(patch)]);
    if (!r.error) { allRefused = false; console.log('   niet geweigerd:', JSON.stringify(patch)); }
  }
  check('onzin wordt geweigerd: ander veld, negatieve of kommaprijs, lege of te lange naam, onbekende soort of kolom', allRefused);
  check('en het item is onveranderd', JSON.stringify(await item('i2')) === JSON.stringify({ name: 'Cola', price_cents: 100, category: 'drink', ledger: 'fris', hidden: false }));
}
{
  const r = await edit(REDACTEUR, 'web_add_menu_item', ['zomer', '  Chips  ', 100, 'food', 'chips']);
  const id = r.rows[0]?.web_add_menu_item;
  const i = id ? await item(id) : null;
  check('een item toevoegen', !r.error && i && i.name === 'Chips' && i.price_cents === 100 && i.category === 'food' && i.ledger === 'chips', r.error?.message);
  const bad1 = await edit(REDACTEUR, 'web_add_menu_item', ['zomer', '', 100, 'food', null]);
  const bad2 = await edit(REDACTEUR, 'web_add_menu_item', ['elders', 'Hack', 100, 'food', null]);
  check('niet zonder naam, en niet in een andere groep', Boolean(bad1.error) && Boolean(bad2.error));
}

// -- personen, recht 2
console.log('personen');
{
  const r = await edit(REDACTEUR, 'web_edit_person', ['zomer', 'p1', JSON.stringify({ name: 'Anne van Dijk' })]);
  const p = await person('p1');
  check('hernoemen', !r.error && p.name === 'Anne van Dijk', r.error?.message);
  check('en haar betaling is er nog: €20, met dezelfde datum', Number(p.paid_cents) === 2000 && new Date(p.paid_at).toISOString() === '2026-11-20T12:00:00.000Z', JSON.stringify(p));
  check('en de manier van afrekenen is onaangeroerd', p.billing === 'invoice');
}
{
  const r = await edit(REDACTEUR, 'web_edit_person', ['zomer', 'p2', JSON.stringify({ note: 'Verkenners', removed: true })]);
  const p = await person('p2');
  check('een toevoeging wijzigen en iemand van de lijst halen', !r.error && p.note === 'Verkenners' && p.removed_at !== null && p.removed_by === 'Beheerpagina', r.error?.message);
  const back = await edit(REDACTEUR, 'web_edit_person', ['zomer', 'p2', JSON.stringify({ removed: false })]);
  const q = await person('p2');
  check('terugzetten werkt ook (dat kon een telefoon zonder basis niet)', !back.error && q.removed_at === null && q.removed_by === null && q.note === 'Verkenners', back.error?.message);
  const clear = await edit(REDACTEUR, 'web_edit_person', ['zomer', 'p2', JSON.stringify({ note: null })]);
  check('een toevoeging weer leegmaken', !clear.error && (await person('p2')).note === null);
}
{
  const bad = [{ paid_cents: 5000 }, { paid_at: '2026-12-01' }, { billing: 'tonight' }, { member_id: 'x' }, { name: '' }, { name: 'x'.repeat(61) }, { note: 'x'.repeat(81) }, { removed: 'ja' }, {}];
  let allRefused = true;
  for (const patch of bad) {
    const r = await edit(REDACTEUR, 'web_edit_person', ['zomer', 'p1', JSON.stringify(patch)]);
    if (!r.error && Object.keys(patch).length > 0) { allRefused = false; console.log('   niet geweigerd:', JSON.stringify(patch)); }
  }
  check('een betaling, de manier van afrekenen of onzin wordt geweigerd', allRefused);
  const p = await person('p1');
  check('en de betaling staat er nog precies zo', Number(p.paid_cents) === 2000);
}

// -- samenvoegen met een telefoon (026)
console.log('samen met de telefoon');
{
  // Het web hernoemt Bram. Intussen stuurt de iPad (met een oude stand) een betaling.
  await edit(REDACTEUR, 'web_edit_person', ['zomer', 'p2', JSON.stringify({ name: 'Bram Jansen-de Boer' })]);
  const r = await as(
    IPAD,
    `update public.session_people set name = 'Bram Jansen', paid_cents = 1000, paid_at = '2026-12-02 20:00:00+00',
       base = jsonb_build_object('op', 'ipad-1', 'name', 'Bram Jansen', 'paid_cents', 0, 'paid_at', null, 'removed_at', null)
     where id = 'p2'`
  );
  const p = await person('p2');
  check('de iPad stuurt een betaling met een oude naam: de betaling komt erbij, de nieuwe naam blijft', !r.error && Number(p.paid_cents) === 1000 && p.name === 'Bram Jansen-de Boer', JSON.stringify(p));
}
{
  // Het web haalt Bram weg. De iPad stuurt een oude stand waarin hij nog op de lijst staat.
  await edit(REDACTEUR, 'web_edit_person', ['zomer', 'p2', JSON.stringify({ removed: true })]);
  await as(
    IPAD,
    `update public.session_people set name = 'Bram Jansen-de Boer', removed_at = null, removed_by = null, paid_cents = 1000, paid_at = '2026-12-02 20:00:00+00',
       base = jsonb_build_object('op', 'ipad-2', 'name', 'Bram Jansen-de Boer', 'paid_cents', 1000, 'paid_at', '2026-12-02T20:00:00+00:00', 'removed_at', null)
     where id = 'p2'`
  );
  const p = await person('p2');
  check('de iPad met een oude stand zet iemand die het web wegnam niet terug', p.removed_at !== null && Number(p.paid_cents) === 1000, JSON.stringify(p));
}
{
  // Een iPad wijzigt een prijs; het web wijzigt intussen de naam van hetzelfde item.
  await edit(REDACTEUR, 'web_edit_menu_item', ['zomer', 'i2', JSON.stringify({ name: 'Cola Zero' })]);
  await as(
    IPAD,
    `update public.session_items set name = 'Cola', price_cents = 125,
       base = jsonb_build_object('op', 'ipad-3', 'name', 'Cola', 'price_cents', 100, 'category', 'drink', 'hidden', false, 'ledger', 'fris')
     where id = 'i2'`
  );
  const i = await item('i2');
  check('de iPad wijzigt de prijs, het web de naam: allebei blijven staan', i.name === 'Cola Zero' && i.price_cents === 125, JSON.stringify(i));
}
{
  // Een gewoon lid (iPhone) kan nog steeds geen prijs of betaling wijzigen
  await as(IPHONE, `update public.session_items set price_cents = 1 where id = 'i2'`);
  await as(IPHONE, `update public.session_people set paid_cents = 9999, paid_at = now() where id = 'p1'`);
  check('een gewoon lid kan nog steeds niets aan prijs of betaling, zoals altijd', (await item('i2')).price_cents === 125 && Number((await person('p1')).paid_cents) === 2000);
}

// -- de stempel ziet de wijzigingen
{
  const stamp = async () => JSON.stringify((await as(KIJKER, `select public.web_session_stamp('zomer') as s`)).rows[0]?.s ?? null);
  const before = await stamp();
  await edit(REDACTEUR, 'web_edit_menu_item', ['zomer', 'i2', JSON.stringify({ price_cents: 130 })]);
  check('een wijziging op het web verandert de stempel, dus andere kijkers verversen', (await stamp()) !== before);
}

console.log(`\n${passed} gelukt, ${failed} mislukt`);
process.exit(failed === 0 ? 0 : 1);
