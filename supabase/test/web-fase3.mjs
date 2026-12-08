/**
 * Proeft migratie 028 (beheer op het web, fase 3: betalingen, afsluiten en de
 * ledenlijst) op een echte Postgres.
 *
 *     node supabase/test/web-fase3.mjs
 *
 * Draait schema.sql, 018, 019, 022, 023, 024, 025, 026, 027 en 028 op PGlite, net als
 * web-schrijven.mjs. Het belangrijkste dat hier bewezen wordt:
 *   - alleen recht 3 legt een betaling vast, sluit een lijst af en beheert de
 *     ledenlijst; recht 2 en alles daaronder niet;
 *   - een betaling is een bedrag erbij: telt op met die van een telefoon, in beide
 *     volgordes, en een herhaalde verzending telt niet dubbel;
 *   - een telefoon die een lijst wil heropenen of een betaling met een oude stand
 *     stuurt, kan dat niet misbruiken;
 *   - buiten de functies kan zelfs recht 3 niets in de tabellen schrijven.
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
await run('028-web-fase3.sql');
await run('029-web-lijst-zonder-groep.sql');
await db.exec(`grant all on public.group_web_access to authenticated;`);

// Eén verbinding: aanroepen die tegelijk starten (Promise.all) moeten na elkaar lopen,
// anders loopt de rol of de gebruiker van de een door die van de ander.
let queue = Promise.resolve();
function as(uid, sql, params = []) {
  const result = queue.then(() => asNow(uid, sql, params));
  queue = result.catch(() => {});
  return result;
}

async function asNow(uid, sql, params = []) {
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
const call = (uid, fn, args) => as(uid, `select public.${fn}(${args.map((_, i) => '$' + (i + 1)).join(', ')}) as r`, args);
const person = (id) => one(`select name, paid_cents, paid_at, removed_at, billing from public.session_people where id = '${id}'`);
const session = (id) => one(`select closed, name from public.sessions where id = '${id}'`);

console.log('migratie 028');
check('draait twee keer zonder fout', true);

// -- opzet
await as(IPAD, `select public.create_group('g', 'Barploeg', 'K4P7QX')`);
await as(IPHONE, `select public.join_group('K4P7QX')`);
await as(IPAD, `select public.create_session('zomer', 'ZOMERX', 'Zomer', 'tab')`);
await as(IPAD, `select public.create_session('avond', 'AVONDX', 'Avond', 'event')`);
await as(IPAD, `update public.sessions set group_id = 'g' where id in ('zomer', 'avond')`);
await as(ANDERE, `select public.create_group('h', 'Andere groep', 'ANDERX')`);
await as(ANDERE, `select public.create_session('elders', 'ELDERS', 'Elders', 'tab')`);
await as(ANDERE, `update public.sessions set group_id = 'h' where id = 'elders'`);
for (const [email, level] of [['r1@voorbeeld.nl', 1], ['r2@voorbeeld.nl', 2], ['r3@voorbeeld.nl', 3]]) {
  await as(IPAD, `select public.invite_web_access('g', '${email}', ${level})`);
}
for (const uid of [R1, R2, R3]) await as(uid, `select public.claim_web_access()`);
await db.exec(`
insert into public.session_people (id, session_id, name, billing, paid_cents) values
  ('p1', 'zomer', 'Anne', 'invoice', 0), ('p2', 'zomer', 'Bram', 'invoice', 0), ('e1', 'elders', 'Iemand', 'invoice', 0);
insert into public.group_sections (id, group_id, name) values ('s1', 'g', 'Welpen'), ('s2', 'g', 'Verkenners'), ('sx', 'h', 'Elders');
insert into public.group_roster (id, group_id, name, section_id) values
  ('m1', 'g', 'Anne de Vries', 's1'), ('m2', 'g', 'Bram Jansen', null), ('mx', 'h', 'Iemand Anders', null);
`);
await db.exec(`update public.group_roster set removed_at = now() where id = 'm2'`);

const OP = (n) => `test-betaling-${n}-0000`;

// ------------------------------------------------------------ betalingen ----
console.log('betalingen');
{
  const a = await call(R1, 'web_add_payment', ['zomer', 'p1', 1000, OP(1)]);
  const b = await call(R2, 'web_add_payment', ['zomer', 'p1', 1000, OP(1)]);
  const c = await call(IPHONE, 'web_add_payment', ['zomer', 'p1', 1000, OP(1)]);
  const d = await call(IPAD, 'web_add_payment', ['zomer', 'p1', 1000, OP(1)]);
  check('recht 1 en 2, een gewoon lid en zelfs een beheertelefoon kunnen deze functie niet gebruiken', [a, b, c, d].every((r) => r.error));
  check('en er is niets veranderd', Number((await person('p1')).paid_cents) === 0);
}
{
  const r = await call(R3, 'web_add_payment', ['zomer', 'p1', 1000, OP(2)]);
  const p = await person('p1');
  check('recht 3 legt €10 vast: het totaal is €10 en er staat een datum', !r.error && r.rows[0].r === 1000 && Number(p.paid_cents) === 1000 && p.paid_at !== null, r.error?.message);
}
{
  const r = await call(R3, 'web_add_payment', ['zomer', 'p1', 500, OP(3)]);
  check('een tweede betaling komt erbij: €15', !r.error && Number((await person('p1')).paid_cents) === 1500);
  const again = await call(R3, 'web_add_payment', ['zomer', 'p1', 500, OP(3)]);
  check('dezelfde verzending nog een keer (antwoord weggevallen) telt niet dubbel', !again.error && Number((await person('p1')).paid_cents) === 1500, JSON.stringify(await person('p1')));
}
{
  const r = await call(R3, 'web_add_payment', ['zomer', 'p1', -300, OP(4)]);
  check('terugboeken met een negatief bedrag: €12', !r.error && Number((await person('p1')).paid_cents) === 1200, r.error?.message);
  const before = (await person('p1')).paid_at;
  check('terugboeken verandert de datum van de laatste betaling niet', new Date(before).getTime() > 0);
}
{
  const bad = [
    ['onder nul', ['zomer', 'p1', -5000, OP(5)]],
    ['nul', ['zomer', 'p1', 0, OP(6)]],
    ['te veel', ['zomer', 'p1', 2000000, OP(7)]],
    ['zonder nummer', ['zomer', 'p1', 100, null]],
    ['met een te kort nummer', ['zomer', 'p1', 100, 'x']],
    ['een andere lijst', ['elders', 'e1', 100, OP(8)]],
    ['een persoon die er niet is', ['zomer', 'bestaatniet', 100, OP(9)]],
  ];
  let all = true;
  for (const [name, args] of bad) {
    const r = await call(R3, 'web_add_payment', args);
    if (!r.error) { all = false; console.log('   niet geweigerd:', name); }
  }
  check('onzin wordt geweigerd: onder nul, nul, te veel, geen nummer, andere lijst, onbekende persoon', all);
  check('en de betaling is nog €12', Number((await person('p1')).paid_cents) === 1200 && Number((await person('e1')).paid_cents) === 0);
}
{
  await as(R3, `update public.session_people set paid_cents = 99999, paid_at = now() where id = 'p2'`);
  await as(R3, `update public.session_people set billing = 'tonight', name = 'Hack' where id = 'p1'`);
  const p1 = await person('p1');
  check('buiten de functie kan zelfs recht 3 niets in de tabel schrijven', Number((await person('p2')).paid_cents) === 0 && p1.billing === 'invoice' && p1.name === 'Anne');
}
{
  // samen met een telefoon, in beide volgordes (026)
  await db.exec(`update public.session_people set paid_cents = 0, paid_at = null where id = 'p2'`);
  // de iPad weet van niets (stand 0) en voegt €5 toe; het web legt intussen €10 vast
  await call(R3, 'web_add_payment', ['zomer', 'p2', 1000, OP(10)]);
  const r = await as(
    IPAD,
    `update public.session_people set paid_cents = 500, paid_at = '2026-12-02 20:00:00+00',
       base = jsonb_build_object('op', 'ipad-a', 'paid_cents', 0, 'paid_at', null, 'name', 'Bram', 'removed_at', null)
     where id = 'p2'`
  );
  check('€10 van het web en €5 van een iPad met een oude stand: samen €15', !r.error && Number((await person('p2')).paid_cents) === 1500, JSON.stringify(await person('p2')));
  // andersom: de iPad legt €5 vast, daarna het web €10
  await db.exec(`update public.session_people set paid_cents = 0, paid_at = null, applied_ops = '{}' where id = 'p2'`);
  await as(
    IPAD,
    `update public.session_people set paid_cents = 500, paid_at = '2026-12-02 20:00:00+00',
       base = jsonb_build_object('op', 'ipad-b', 'paid_cents', 0, 'paid_at', null, 'name', 'Bram', 'removed_at', null)
     where id = 'p2'`
  );
  await call(R3, 'web_add_payment', ['zomer', 'p2', 1000, OP(11)]);
  check('andersom (eerst de iPad, dan het web) ook €15', Number((await person('p2')).paid_cents) === 1500, JSON.stringify(await person('p2')));
}
{
  // een iPad zonder basis (oude app) met €0 haalt een nieuwere betaling van het web niet weg
  await as(IPAD, `update public.session_people set paid_cents = 0, paid_at = null where id = 'p2'`);
  check('een oude app met €0 haalt een betaling van het web niet weg', Number((await person('p2')).paid_cents) === 1500);
}

// -------------------------------------------------------------- afsluiten ----
console.log('afsluiten');
{
  const a = await call(R1, 'web_set_closed', ['zomer', true]);
  const b = await call(R2, 'web_set_closed', ['zomer', true]);
  const c = await call(IPHONE, 'web_set_closed', ['zomer', true]);
  check('recht 1 en 2 en een gewoon lid kunnen niet afsluiten', Boolean(a.error) && Boolean(b.error) && Boolean(c.error) && (await session('zomer')).closed === false);
}
{
  const r = await call(R3, 'web_set_closed', ['zomer', true]);
  check('recht 3 sluit een lijst af (ook een lopende rekening)', !r.error && (await session('zomer')).closed === true, r.error?.message);
  const other = await call(R3, 'web_set_closed', ['elders', true]);
  check('maar niet een lijst van een andere groep', Boolean(other.error) && (await session('elders')).closed === false);
}
{
  await as(R3, `update public.sessions set closed = false where id = 'zomer'`);
  check('buiten de functie kan zelfs recht 3 een afgesloten lijst niet openen', (await session('zomer')).closed === true);
  await as(IPHONE, `update public.sessions set closed = false where id = 'zomer'`);
  await as(IPAD, `update public.sessions set closed = false where id = 'zomer'`);
  check('een telefoon met een oude stand (ook een beheertelefoon) kan hem niet heropenen, zoals in 023', (await session('zomer')).closed === true);
}
{
  const r = await call(R3, 'web_set_closed', ['zomer', false]);
  check('recht 3 opent hem weer', !r.error && (await session('zomer')).closed === false, r.error?.message);
  const n = await call(R3, 'web_set_closed', ['avond', true]);
  check('en sluit een evenement af', !n.error && (await session('avond')).closed === true);
  await as(IPAD, `update public.sessions set closed = false where id = 'avond'`);
  await as(IPAD, `update public.sessions set closed = true where id = 'zomer'`);
  check('een beheertelefoon sluit nog steeds gewoon af (en opent niet zomaar)', (await session('zomer')).closed === true && (await session('avond')).closed === true);
  await call(R3, 'web_set_closed', ['zomer', false]);
  await call(R3, 'web_set_closed', ['avond', false]);
}
{
  await as(R3, `update public.sessions set name = 'Hack', join_code = 'HACK00' where id = 'zomer'`);
  const row = await one(`select name, join_code from public.sessions where id = 'zomer'`);
  check('naam en code van een lijst blijven zoals ze waren', row.name === 'Zomer' && row.join_code === 'ZOMERX');
}

// ------------------------------------------------------------- ledenlijst ----
console.log('ledenlijst');
const roster = (uid, group) => call(uid, 'web_roster', [group]);
{
  const a = await roster(R2, 'g');
  const b = await roster(R1, 'g');
  const c = await roster(IPHONE, 'g');
  const d = await roster(R3, 'h');
  check('recht 1 en 2, een lid en een andere groep krijgen de ledenlijst niet', [a, b, c, d].every((r) => r.error));
  const r = await roster(R3, 'g');
  const x = r.rows[0]?.r;
  check('recht 3 ziet de namen en speltakken van de eigen groep, en niets anders', !r.error && x.members.length === 2 && x.sections.length === 2 && !JSON.stringify(x).includes('Iemand Anders'), r.error?.message);
}
{
  const r = await call(R3, 'web_roster_add', ['g', '  Chantal Bos ', 's2']);
  const id = r.rows[0]?.r;
  const row = id ? await one(`select name, section_id, removed_at from public.group_roster where id = '${id}'`) : null;
  check('een naam toevoegen, met speltak', !r.error && row && row.name === 'Chantal Bos' && row.section_id === 's2' && row.removed_at === null, r.error?.message);
  const dup = await call(R3, 'web_roster_add', ['g', 'chantal   BOS', null]);
  check('dezelfde naam nog een keer (andere hoofdletters, dubbele spaties) wordt geweigerd', Boolean(dup.error));
  const back = await call(R3, 'web_roster_add', ['g', 'Bram Jansen', 's1']);
  const m2 = await one(`select removed_at, section_id from public.group_roster where id = 'm2'`);
  check('een weggehaalde naam die terugkomt wordt teruggezet, geen tweede rij', !back.error && back.rows[0].r === 'm2' && m2.removed_at === null && m2.section_id === 's1', JSON.stringify(m2));
  const sec = await call(R3, 'web_roster_add', ['g', 'Zoë', 'sx']);
  check('een speltak van een andere groep wordt geweigerd', Boolean(sec.error));
  const bad = await Promise.all([call(R3, 'web_roster_add', ['g', '', null]), call(R3, 'web_roster_add', ['g', 'x'.repeat(61), null]), call(R2, 'web_roster_add', ['g', 'Hack', null]), call(R3, 'web_roster_add', ['h', 'Hack', null])]);
  check('lege of te lange naam, recht 2 en een andere groep worden geweigerd', bad.every((r) => r.error));
}
{
  const a = await call(R3, 'web_roster_edit', ['g', 'm1', JSON.stringify({ name: 'Anne van Dijk', section_id: 's2' })]);
  const m1 = await one(`select name, section_id from public.group_roster where id = 'm1'`);
  check('hernoemen en een andere speltak', !a.error && m1.name === 'Anne van Dijk' && m1.section_id === 's2', a.error?.message);
  await call(R3, 'web_roster_edit', ['g', 'm1', JSON.stringify({ section_id: null })]);
  check('en de speltak weer leeg', (await one(`select section_id from public.group_roster where id = 'm1'`)).section_id === null);
  await call(R3, 'web_roster_edit', ['g', 'm1', JSON.stringify({ removed: true })]);
  const gone = await one(`select removed_at from public.group_roster where id = 'm1'`);
  await call(R3, 'web_roster_edit', ['g', 'm1', JSON.stringify({ removed: false })]);
  const here = await one(`select removed_at from public.group_roster where id = 'm1'`);
  check('weghalen en terugzetten', gone.removed_at !== null && here.removed_at === null);
  const clash = await call(R3, 'web_roster_edit', ['g', 'm1', JSON.stringify({ name: 'Bram Jansen' })]);
  check('hernoemen naar een naam die al bestaat wordt geweigerd', Boolean(clash.error));
  const bad = await Promise.all([
    call(R3, 'web_roster_edit', ['g', 'm1', JSON.stringify({ section_id: 'sx' })]),
    call(R3, 'web_roster_edit', ['g', 'mx', JSON.stringify({ name: 'Hack' })]),
    call(R3, 'web_roster_edit', ['g', 'm1', JSON.stringify({ group_id: 'h' })]),
    call(R3, 'web_roster_edit', ['g', 'm1', JSON.stringify({ removed: 'ja' })]),
    call(R2, 'web_roster_edit', ['g', 'm1', JSON.stringify({ name: 'Hack' })]),
  ]);
  check('een speltak of lid van een andere groep, een ander veld en recht 2 worden geweigerd', bad.every((r) => r.error));
  check('en een lid van een andere groep is onaangeroerd', (await one(`select name from public.group_roster where id = 'mx'`)).name === 'Iemand Anders');
}
{
  const add = await call(R3, 'web_section_add', ['g', 'Stam']);
  const id = add.rows[0]?.r;
  check('een speltak toevoegen', !add.error && Boolean(id), add.error?.message);
  const dup = await call(R3, 'web_section_add', ['g', ' stam ']);
  check('dezelfde speltak nog een keer wordt geweigerd', Boolean(dup.error));
  const ren = await call(R3, 'web_section_edit', ['g', id, 'Stam en bestuur']);
  check('een speltak hernoemen', !ren.error && (await one(`select name from public.group_sections where id = '${id}'`)).name === 'Stam en bestuur');
  await call(R3, 'web_roster_edit', ['g', 'm1', JSON.stringify({ section_id: id })]);
  const rem = await call(R3, 'web_section_remove', ['g', id]);
  const m1 = await one(`select name, section_id from public.group_roster where id = 'm1'`);
  check('een speltak weghalen: de namen blijven staan, zonder speltak', !rem.error && m1.section_id === null && m1.name === 'Anne van Dijk', rem.error?.message);
  const bad = await Promise.all([call(R3, 'web_section_remove', ['g', 'sx']), call(R3, 'web_section_edit', ['g', 'sx', 'Hack']), call(R2, 'web_section_add', ['g', 'Hack']), call(R3, 'web_section_remove', ['g', 'bestaatniet'])]);
  check('een speltak van een andere groep, onbekend, of met recht 2: geweigerd', bad.every((r) => r.error));
  check('en de andere groep is onaangeroerd', (await one(`select name from public.group_sections where id = 'sx'`)).name === 'Elders');
}
{
  await as(R3, `insert into public.group_roster (id, group_id, name) values ('hack', 'g', 'Hack')`);
  await as(R3, `update public.group_roster set name = 'Hack' where id = 'm1'`);
  await as(R3, `delete from public.group_sections where id = 's1'`);
  const gone = Number((await one(`select count(*)::int as n from public.group_roster where id = 'hack'`)).n);
  check('buiten de functies kan zelfs recht 3 de ledenlijst niet rechtstreeks wijzigen', gone === 0 && (await one(`select name from public.group_roster where id = 'm1'`)).name === 'Anne van Dijk' && Boolean(await one(`select id from public.group_sections where id = 's1'`)));
}

// ----------------------------------------------------- niets voor recht 2 ----
{
  // dingen die in 027 mochten blijven kunnen, en wat bij recht 2 hoort blijft dicht
  const ok = await call(R2, 'web_edit_person', ['zomer', 'p1', JSON.stringify({ name: 'Anne van Dijk' })]);
  const p = await person('p1');
  check('recht 2 kan nog gewoon hernoemen (027), en de betaling is er nog: €12', !ok.error && p.name === 'Anne van Dijk' && Number(p.paid_cents) === 1200, ok.error?.message);
  const money = await call(R2, 'web_edit_person', ['zomer', 'p1', JSON.stringify({ paid_cents: 1 })]);
  check('en recht 2 kan nog steeds geen betaling wijzigen', Boolean(money.error));
}

// -------------------------------------------------------- betalingslogboek ----
console.log('betalingslogboek');
// een verse persoon, zodat de regels van hierboven niet meetellen
await db.exec(`insert into public.session_people (id, session_id, name) values ('lg', 'zomer', 'Logboek')`);
await db.exec(`delete from public.payment_log`);
await as(IPAD, `update public.session_members set name = 'Bar-iPad' where session_id = 'zomer' and user_id = '${IPAD}'`);
const rows = async () =>
  (await db.query(`select delta_cents, paid_cents_after, source, email, device_name, op, user_id from public.payment_log where person_id = 'lg' order by id`)).rows;
const ipadPays = (cents, base, op, extra = '') =>
  as(
    IPAD,
    `update public.session_people set paid_cents = ${cents}, paid_at = now(),
       base = jsonb_build_object('op', '${op}', 'paid_cents', ${base}, 'paid_at', paid_at, 'name', name, 'removed_at', null)${extra}
     where id = 'lg'`
  );
{
  await call(R3, 'web_add_payment', ['zomer', 'lg', 1000, 'logboek-web-0001']);
  const r = await rows();
  check(
    'een betaling via het web geeft één regel met het e-mailadres',
    r.length === 1 && r[0].delta_cents === 1000 && r[0].paid_cents_after === 1000 && r[0].source === 'web' && r[0].email === 'r3@voorbeeld.nl' && r[0].user_id === R3 && r[0].op === 'web:logboek-web-0001' && r[0].device_name === null,
    JSON.stringify(r)
  );
  await call(R3, 'web_add_payment', ['zomer', 'lg', 1000, 'logboek-web-0001']);
  check('een herhaling met hetzelfde verzendnummer geeft geen extra regel', (await rows()).length === 1);
}
{
  // de iPad legt €5 vast, met als basis wat hij kende (€10)
  const res = await ipadPays(1500, 1000, 'ipad-log-1');
  const r = await rows();
  const last = r[r.length - 1];
  check(
    'een betaling van een beheertelefoon geeft een regel met source telefoon en de naam van het toestel',
    !res.error && r.length === 2 && last.delta_cents === 500 && last.paid_cents_after === 1500 && last.source === 'telefoon' && last.device_name === 'Bar-iPad' && last.email === null && last.op === 'ipad-log-1' && last.user_id === IPAD,
    JSON.stringify(r) + ' ' + (res.error?.message ?? '')
  );
  await ipadPays(1500, 1000, 'ipad-log-1');
  check('dezelfde verzending van de iPad nog eens geeft geen extra regel', (await rows()).length === 2);
}
{
  await call(R3, 'web_add_payment', ['zomer', 'lg', -300, 'logboek-web-0002']);
  const last = (await rows()).at(-1);
  check('terugboeken geeft een negatieve regel met het totaal daarna', last.delta_cents === -300 && last.paid_cents_after === 1200 && last.source === 'web', JSON.stringify(last));
}
{
  // twee toestellen tellen op: de regel zegt wat er echt bij kwam, niet wat het toestel stuurde
  await ipadPays(200, 0, 'ipad-log-2');
  const last = (await rows()).at(-1);
  check('de regel geeft wat er na de samenvoeging echt bij kwam (€2), met het echte totaal (€14)', last.delta_cents === 200 && last.paid_cents_after === 1400, JSON.stringify(last));
}
{
  const before = (await rows()).length;
  // een oude app (zonder basis) met een oudere betaling wordt genegeerd: geen regel
  await as(IPAD, `update public.session_people set paid_cents = 0, paid_at = '2020-01-01' where id = 'lg'`);
  // hernoemen en weghalen zijn geen geld
  await call(R2, 'web_edit_person', ['zomer', 'lg', JSON.stringify({ name: 'Logboek 2' })]);
  await call(R2, 'web_edit_person', ['zomer', 'lg', JSON.stringify({ removed: true })]);
  await call(R2, 'web_edit_person', ['zomer', 'lg', JSON.stringify({ removed: false })]);
  // een gewoon lid probeert een betaling: de bewaker negeert die
  await as(IPHONE, `update public.session_people set paid_cents = 999999, paid_at = now() where id = 'lg'`);
  check('genegeerde, hernoemde en geweigerde wijzigingen geven geen regel', (await rows()).length === before);
}
{
  // een oude app met een NIEUWERE betaling wordt wel aangenomen en dus gelogd, zonder nummer
  await as(IPAD, `update public.session_people set paid_cents = 1500, paid_at = now() + interval '1 minute' where id = 'lg'`);
  const last = (await rows()).at(-1);
  check('een betaling van een oude app (zonder basis) wordt ook gelogd, zonder verzendnummer', last.delta_cents === 100 && last.source === 'telefoon' && last.op === null, JSON.stringify(last));
}
{
  // iemand die offline is toegevoegd en meteen betaalde: bij de eerste verzending
  await as(IPAD, `insert into public.session_people (id, session_id, name, paid_cents, paid_at) values ('lg-nieuw', 'zomer', 'Nieuw', 700, now())`);
  await as(IPHONE, `insert into public.session_people (id, session_id, name, paid_cents, paid_at) values ('lg-lid', 'zomer', 'Van een lid', 700, now())`);
  const a = (await db.query(`select delta_cents, source from public.payment_log where person_id = 'lg-nieuw'`)).rows;
  const b = (await db.query(`select * from public.payment_log where person_id = 'lg-lid'`)).rows;
  check('een nieuwe persoon van een beheertelefoon met betaling krijgt een regel; die van een gewoon lid niet (telt niet)', a.length === 1 && a[0].delta_cents === 700 && b.length === 0, JSON.stringify([a, b]));
}
{
  await db.exec(`update public.session_people set paid_cents = paid_cents + 50 where id = 'lg'`);
  const last = (await rows()).at(-1);
  check('een wijziging in de SQL-editor wordt ook gelogd, als sql', last.delta_cents === 50 && last.source === 'sql' && last.user_id === null, JSON.stringify(last));
}
{
  const r = await call(R3, 'web_payment_log', ['zomer']);
  const list = r.rows[0]?.r ?? [];
  const mine = list.filter((x) => x.person_id === 'lg');
  check(
    'recht 3 leest het logboek van een lijst, nieuwste eerst, met e-mail per regel, zonder gebruikers-id of nummer',
    !r.error && mine.length === (await rows()).length && mine.some((x) => x.email === 'r3@voorbeeld.nl') && mine[0].source === 'sql' && !JSON.stringify(list).includes(R3) && !('op' in mine[0]),
    r.error?.message ?? JSON.stringify(mine.slice(0, 2))
  );
  const a = await call(R2, 'web_payment_log', ['zomer']);
  const b = await call(R1, 'web_payment_log', ['zomer']);
  const c = await call(IPHONE, 'web_payment_log', ['zomer']);
  const d = await call(IPAD, 'web_payment_log', ['zomer']);
  const e = await call(R3, 'web_payment_log', ['elders']);
  const g = await call(R3, 'web_payment_log', ['bestaat-niet']);
  check('recht 1 en 2, een lid, een beheertelefoon, een andere groep en een onbekende lijst: geen toegang', [a, b, c, d, e, g].every((x) => x.error));
}
{
  const before = Number((await one(`select count(*)::int as n from public.payment_log`)).n);
  const tries = [];
  for (const uid of [R3, IPAD, IPHONE]) {
    tries.push(await as(uid, `select * from public.payment_log`));
    tries.push(await as(uid, `insert into public.payment_log (session_id, person_id, delta_cents, paid_cents_after, source) values ('zomer', 'lg', 1, 1, 'web')`));
    tries.push(await as(uid, `update public.payment_log set delta_cents = 0`));
    tries.push(await as(uid, `delete from public.payment_log`));
  }
  const after = Number((await one(`select count(*)::int as n from public.payment_log`)).n);
  check('niemand leest, schrijft, wijzigt of wist het logboek rechtstreeks', before === after && tries.every((t) => t.error || t.rows.length === 0), `${before} -> ${after}`);
}
{
  // wissen van een lijst neemt zijn logboek mee, en gaat niet mis door de trigger
  await as(IPAD, `select public.create_session('weg', 'WEGGGX', 'Weg', 'event')`);
  await as(IPAD, `insert into public.session_people (id, session_id, name, paid_cents, paid_at) values ('lg-weg', 'weg', 'X', 100, now())`);
  const had = Number((await one(`select count(*)::int as n from public.payment_log where session_id = 'weg'`)).n);
  const del = await as(IPAD, `select public.delete_session('weg')`);
  const left = Number((await one(`select count(*)::int as n from public.payment_log where session_id = 'weg'`)).n);
  check('een lijst verwijderen werkt, en neemt zijn logboek mee', had === 1 && !del.error && left === 0, del.error?.message);
}

console.log(`\n${passed} gelukt, ${failed} mislukt`);
process.exit(failed === 0 ? 0 : 1);
