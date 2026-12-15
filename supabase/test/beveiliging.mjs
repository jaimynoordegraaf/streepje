/**
 * Proeft migratie 033 (reparaties uit de beveiligingsaudit) op een echte Postgres.
 *
 *     node supabase/test/beveiliging.mjs
 *
 * Elke aanval draait twee keer: op een database tot en met 032, waar hij moet
 * LUKKEN, en op dezelfde database met 033 erbij, waar hij geblokkeerd moet zijn.
 * Zonder die eerste helft zou een proef die niets aanvalt ook groen zijn. Daarna
 * volgt het gewone gebruik, want dat moet blijven werken.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pgliteDir =
  process.env.PGLITE ??
  join('C:', 'Users', 'jaimy', 'Desktop', 'Claude', 'scoutingapp', 'node_modules', '@electric-sql', 'pglite');
const { PGlite } = await import(pathToFileURL(join(pgliteDir, 'dist', 'index.js')).href);

let passed = 0;
let failed = 0;
const check = (name, ok, extra = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? '  ok ' : ' FAIL'}  ${name}${ok ? '' : extra ? '  -> ' + extra : ''}`);
};

const IPAD = '00000000-0000-0000-0000-0000000000a1'; // maakt de groep, groepsbeheerder
const IPHONE = '00000000-0000-0000-0000-0000000000b2'; // lid, beheerder van zijn eigen lijst
const ANDROID = '00000000-0000-0000-0000-0000000000c3'; // gewoon lid
const AANVALLER = '00000000-0000-0000-0000-0000000000d4'; // anoniem account van buiten

const MIGRATIES = [
  'schema.sql',
  '019-group-roster.sql',
  '022-groep-beheer.sql',
  '023-lijst-afsluiten.sql',
  '024-web-beheer.sql',
  '025-web-stempel.sql',
  '026-geen-overschrijven.sql',
  '027-web-schrijven.sql',
  '028-web-fase3.sql',
  '029-web-lijst-zonder-groep.sql',
  '031-voorraad.sql',
  '032-lid-weghalen.sql',
];

/** Een verse database met de groep, drie lijsten en hun toestellen. */
async function setup(met033) {
  const db = new PGlite();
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
    -- Zoals Supabase het zelf instelt: wat nieuw is, mag iedereen tot een migratie het afneemt.
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
  `);
  const run = (file) => db.exec(readFileSync(join(here, '..', file), 'utf8'));
  for (const file of MIGRATIES) await run(file);

  const as = async (uid, sql) => {
    await db.exec(`set role ${uid ? 'authenticated' : 'anon'}; select set_config('test.uid', '${uid ?? ''}', false);`);
    try {
      const res = await db.query(sql);
      return { rows: res.rows, error: null };
    } catch (error) {
      return { rows: [], error };
    } finally {
      await db.exec(`reset role; select set_config('test.uid', '', false);`);
    }
  };
  const rows = async (sql) => (await db.query(sql)).rows;
  const must = async (uid, sql) => {
    const r = await as(uid, sql);
    if (r.error) throw r.error;
    return r.rows;
  };

  await must(IPAD, `select public.create_group('stam', 'Testgroep', 'K4P7QX')`);
  await must(IPHONE, `select public.join_group('K4P7QX')`);
  await must(ANDROID, `select public.join_group('K4P7QX')`);
  await must(IPAD, `update public.group_members set name = 'Bar-iPad' where user_id = '${IPAD}'`);
  // zomer: van de iPad, met de iPhone als tweede beheerder. kamp: alleen van de iPhone.
  await must(IPAD, `select public.create_session('zomer', 'ZOMERX', 'Zomer', 'event')`);
  await must(IPHONE, `select public.create_session('kamp', 'KAMPXX', 'Kamp', 'event')`);
  await must(IPAD, `update public.sessions set group_id = 'stam' where id = 'zomer'`);
  await must(IPHONE, `update public.sessions set group_id = 'stam' where id = 'kamp'`);
  await must(IPHONE, `select public.join_session('ZOMERX')`);
  await must(IPAD, `select public.add_admin('zomer', '${IPHONE}')`);
  await must(IPAD, `insert into public.session_items (id, session_id, name, price_cents, category) values ('bier', 'zomer', 'Bier', 250, 'drink')`);
  // los: een oude lijst zonder groep.
  await must(IPAD, `select public.create_session('los', 'LOSLOS', 'Oude lijst', 'event')`);

  if (met033) {
    await run('033-beveiliging.sql');
    await run('033-beveiliging.sql');
    // 034 (onderhoud) mag niets van 033 breken: alle proeven hieronder draaien
    // er dus ook mee. Twee keer, want het moet veilig opnieuw kunnen.
    await run('034-onderhoud.sql');
    await run('034-onderhoud.sql');
  }
  return { db, run, as, rows, must };
}

const entry = (id, session, item, delta, price = 'null') =>
  `insert into public.order_entries (id, session_id, person_id, item_id, delta, device_id, price_cents)
   values ('${id}', '${session}', 'p1', '${item}', ${delta}, 'toestel', ${price}) on conflict (id) do nothing`;

/** Voert elke aanval uit en zegt of hij lukte. */
async function aanvallen(met033) {
  const uit = {};
  let s = await setup(met033);

  // 1. Een eigen groep maken, en de eigen rij daarna op het id van de andere groep zetten.
  // Zonder filter. Met een filter op een kolom moet Postgres de rij ook lezen, en dan
  // toetst hij de nieuwe rij aan de leesregel: die weigert, want de aanvaller is nog
  // geen lid. Zonder filter leest hij niets en geldt alleen de regel "je eigen rij".
  await s.must(AANVALLER, `select public.create_group('van-mij', 'x', 'AAAAAA')`);
  const verhuis = await s.as(AANVALLER, `update public.group_members set group_id = 'stam'`);
  uit.groep = (await s.as(AANVALLER, `select 1 from public.sessions where id = 'zomer'`)).rows.length === 1;
  uit.groepFout = verhuis.error?.message ?? '';
  await s.must(AANVALLER, `select public.create_session('val', 'VALVAL', 'x', 'event')`);
  await s.as(AANVALLER, `update public.session_members set session_id = 'los'`);
  uit.lijst = (await s.as(AANVALLER, `select 1 from public.sessions where id = 'los'`)).rows.length === 1;

  // 2. Turven als gewoon lid.
  await s.as(ANDROID, entry('veel', 'zomer', 'bier', 100000));
  uit.veel = (await s.rows(`select 1 from public.order_entries where id = 'veel'`)).length === 1;
  await s.as(ANDROID, entry('min', 'zomer', 'bestaat-niet', 1, -5000));
  uit.negatief = (await s.rows(`select price_cents from public.order_entries where id = 'min'`))[0]?.price_cents === -5000;

  // 3. Raden: vijftig verkeerde codes, dan de goede. En een lijst zonder groep met zijn code.
  for (let i = 0; i < 50; i++) await s.as(AANVALLER, `select public.join_group('FOUT${String(i).padStart(2, '0')}')`);
  await s.as(AANVALLER, `select public.join_group('K4P7QX')`);
  uit.raden =
    (await s.rows(`select 1 from public.group_members where group_id = 'stam' and user_id = '${AANVALLER}'`)).length === 1;
  s = await setup(met033);
  await s.as(AANVALLER, `select public.join_session('LOSLOS')`);
  uit.losseLijst = (await s.as(AANVALLER, `select 1 from public.sessions where id = 'los'`)).rows.length === 1;
  // Raden door groepen te maken: de fout verraadt dat een code bestaat.
  for (let i = 0; i < 30; i++) await s.as(AANVALLER, `select public.create_group('r${i}', 'x', 'RAAD${String(i).padStart(2, '0')}')`);
  const orakel = await s.as(AANVALLER, `select public.create_group('r99', 'x', 'K4P7QX')`);
  uit.orakel = /groups_join_code_key/.test(orakel.error?.message ?? '');

  // 4. De iPhone is weggehaald, of vertrekt zelf, en blijft beheerder van zijn lijsten.
  s = await setup(met033);
  await s.must(IPAD, `select public.remove_group_member('stam', '${IPHONE}')`);
  uit.weg = (await s.rows(`select session_id from public.session_admins where user_id = '${IPHONE}'`)).length > 0;
  s = await setup(met033);
  await s.must(IPHONE, `select public.leave_group('stam')`);
  uit.vertrokken = (await s.rows(`select session_id from public.session_admins where user_id = '${IPHONE}'`)).length > 0;
  return uit;
}

const NAMEN = {
  groep: 'lid van een andere groep worden door de eigen rij te verplaatsen',
  lijst: 'lid van een andere lijst worden door de eigen rij te verplaatsen',
  veel: '100000 turven in één regel',
  negatief: 'een onbekend item met een negatieve prijs',
  raden: 'de groepscode vinden na vijftig verkeerde pogingen',
  losseLijst: 'met de code van een losse lijst die lijst lezen',
  orakel: 'codes raden door groepen te maken',
  weg: 'weggehaald uit de groep en toch lijstbeheerder blijven',
  vertrokken: 'zelf vertrokken en toch lijstbeheerder blijven',
};

console.log('zonder 033: de aanvallen lukken');
const voor = await aanvallen(false);
for (const [key, name] of Object.entries(NAMEN)) check(name, voor[key] === true);

console.log('\nmet 033 (twee keer gedraaid): de aanvallen zijn geblokkeerd');
const na = await aanvallen(true);
for (const [key, name] of Object.entries(NAMEN)) check(name, na[key] === false);
check('en de reden bij verplaatsen is het recht op de kolom', /permission denied/.test(na.groepFout), na.groepFout);

console.log('\nmet 033: gewoon gebruik werkt nog');
{
  const s = await setup(true);
  const een = async (sql) => (await s.rows(sql))[0];

  // -- namen en lidmaatschap
  await s.must(ANDROID, `update public.group_members set name = 'Galaxy' where group_id = 'stam' and user_id = '${ANDROID}'`);
  await s.must(ANDROID, `select public.join_session('zomerx ')`);
  await s.must(ANDROID, `update public.session_members set name = 'Galaxy' where session_id = 'zomer' and user_id = '${ANDROID}'`);
  check(
    'een toestel kan zijn naam nog zetten, in de groep en bij een lijst',
    (await een(`select name from public.group_members where user_id = '${ANDROID}'`)).name === 'Galaxy' &&
      (await een(`select name from public.session_members where session_id = 'zomer' and user_id = '${ANDROID}'`)).name === 'Galaxy'
  );
  await s.as(ANDROID, `update public.group_members set name = 'Gekaapt' where user_id = '${IPAD}'`);
  check('maar niet die van een ander', (await een(`select name from public.group_members where user_id = '${IPAD}'`)).name === 'Bar-iPad');
  const terug = await s.as(IPAD, `select public.join_session('LOSLOS') as id`);
  check('een toestel dat al bij een losse lijst hoort, mag zich daar opnieuw melden', terug.rows[0]?.id === 'los', terug.error?.message);

  // -- turven
  await s.must(ANDROID, entry('t1', 'zomer', 'bier', 1, 1));
  check('de prijs komt van het menu, niet van de telefoon', (await een(`select price_cents from public.order_entries where id = 't1'`)).price_cents === 250);
  await s.must(ANDROID, entry('t100', 'zomer', 'bier', 100));
  check('100 in één regel mag', Boolean(await een(`select 1 as x from public.order_entries where id = 't100'`)));
  const batch = await s.as(
    ANDROID,
    `insert into public.order_entries (id, session_id, person_id, item_id, delta, device_id) values
       ('b1', 'zomer', 'p1', 'bier', 101, 't'), ('b2', 'zomer', 'p1', 'bier', 0, 't'),
       ('b3', 'zomer', 'p1', 'bier', -1, 't'), ('b4', 'zomer', 'p1', 'bier', 2, 't') on conflict (id) do nothing`
  );
  const bewaard = (await s.rows(`select id from public.order_entries where id like 'b_' order by id`)).map((r) => r.id);
  check('een verzending met foute regels geeft geen fout, en de goede regel komt aan', !batch.error && bewaard.join() === 'b4', bewaard.join());
  await s.must(IPAD, entry('m1', 'zomer', 'bier', -1));
  await s.must(IPAD, entry('m101', 'zomer', 'bier', -101));
  check(
    'een beheerder haalt er 1 af, maar geen 101',
    Boolean(await een(`select 1 as x from public.order_entries where id = 'm1'`)) && !(await een(`select 1 as x from public.order_entries where id = 'm101'`))
  );

  // -- een item dat later aankomt dan zijn turf
  await s.must(ANDROID, entry('vroeg', 'zomer', 'cola', 1, 9999));
  check('turf op een onbekend item: de prijs blijft leeg', (await een(`select price_cents from public.order_entries where id = 'vroeg'`)).price_cents === null);
  const cola = (price) =>
    `insert into public.session_items (id, session_id, name, price_cents, category) values ('cola', 'zomer', 'Cola', ${price}, 'drink')
     on conflict (id) do update set price_cents = excluded.price_cents`;
  await s.must(IPAD, cola(150));
  check('komt het item alsnog, dan krijgt de turf die prijs', (await een(`select price_cents from public.order_entries where id = 'vroeg'`)).price_cents === 150);
  await s.must(IPAD, cola(200));
  check(
    'een latere prijswijziging verschuift hem niet meer',
    (await een(`select price_cents from public.session_items where id = 'cola'`)).price_cents === 200 &&
      (await een(`select price_cents from public.order_entries where id = 'vroeg'`)).price_cents === 150
  );
  await s.must(IPAD, `insert into public.session_items (id, session_id, name, price_cents, category) values ('raar', 'zomer', 'Raar', -300, 'drink')`);
  await s.must(ANDROID, entry('raar1', 'zomer', 'raar', 1));
  check('ook een negatieve menuprijs maakt geen negatieve turf', (await een(`select price_cents from public.order_entries where id = 'raar1'`)).price_cents === 0);
}

{
  // -- pogingen
  const s = await setup(true);
  const fout = await s.as(AANVALLER, `select public.join_group('FOUTFO') as id`);
  check('een verkeerde code geeft een leeg antwoord, geen fout', !fout.error && fout.rows[0]?.id === null, fout.error?.message);
  for (let i = 0; i < 8; i++) await s.as(AANVALLER, `select public.join_group('FOUTFO')`);
  const goed = await s.as(AANVALLER, `select public.join_group('k4p7qx ') as id`);
  check('na negen typfouten lukt de goede code nog, ook in kleine letters', goed.rows[0]?.id === 'stam', goed.error?.message);

  const X = '00000000-0000-0000-0000-0000000000e5';
  for (let i = 0; i < 10; i++) await s.as(X, `select public.join_group('FOUTFO')`);
  const dicht = await s.as(X, `select public.join_group('K4P7QX') as id`);
  check('na tien is het dicht, met een eigen melding', /Too many attempts/.test(dicht.error?.message ?? ''), dicht.error?.message);
  const ander = await s.as('00000000-0000-0000-0000-0000000000f6', `select public.join_group('K4P7QX') as id`);
  check('een ander toestel merkt daar niets van', ander.rows[0]?.id === 'stam', ander.error?.message);
  await s.db.exec(`update public.join_attempts set at = at - interval '61 minutes'`);
  const weer = await s.as(X, `select public.join_group('K4P7QX') as id`);
  check('na een uur mag het weer, en de oude pogingen zijn opgeruimd', weer.rows[0]?.id === 'stam' && (await s.rows(`select 1 from public.join_attempts`)).length === 0);

  const lees = await s.as(X, `select * from public.join_attempts`);
  const wis = await s.as(X, `delete from public.join_attempts`);
  check('niemand leest of wist de pogingen rechtstreeks', Boolean(lees.error) && Boolean(wis.error));
  const a = await s.as(AANVALLER, `select public.join_session('BESTAATNIET')`);
  await s.db.exec(`delete from public.group_members where user_id = '${AANVALLER}'`);
  const b = await s.as(AANVALLER, `select public.join_session('ZOMERX')`);
  check('join_session verraadt niet of een code bestaat', a.error && b.error && a.error.message === b.error.message);
  const anon = await s.as(null, `select public.join_group('K4P7QX')`);
  check('zonder aanmelding kan het helemaal niet', /permission denied/.test(anon.error?.message ?? ''), anon.error?.message);
  const intern = await s.as(AANVALLER, `select public.drop_from_group_lists('stam', '${IPAD}', '${AANVALLER}')`);
  check('de hulpfunctie is niet van buiten aan te roepen', /permission denied/.test(intern.error?.message ?? ''), intern.error?.message);
}

{
  // -- weghalen: wie neemt het over
  const s = await setup(true);
  const beheer = async (id) => (await s.rows(`select user_id from public.session_admins where session_id = '${id}' order by user_id`)).map((r) => r.user_id);
  await s.must(IPHONE, `select public.create_session('thuis', 'THUISX', 'Eigen lijst', 'event')`);
  const lid = await s.as(ANDROID, `select public.remove_group_member('stam', '${IPHONE}')`);
  check('een gewoon lid haalt nog steeds niemand weg', Boolean(lid.error) && (await beheer('kamp')).join() === IPHONE);

  await s.must(IPAD, `select public.remove_group_member('stam', '${IPHONE}')`);
  check('lijst met nog een beheerder: alleen die blijft over', (await beheer('zomer')).join() === IPAD);
  check('lijst zonder andere beheerder: wie weghaalde neemt hem over', (await beheer('kamp')).join() === IPAD);
  const rij = await s.rows(`select name from public.session_members where session_id = 'kamp' and user_id = '${IPAD}'`);
  check('en staat daar met zijn naam tussen de telefoons', rij[0]?.name === 'Bar-iPad');
  check('het weggehaalde toestel ziet geen lijst van de groep meer', (await s.as(IPHONE, `select id from public.sessions where group_id = 'stam'`)).rows.length === 0);
  check('zijn lijst buiten de groep blijft van hem', (await beheer('thuis')).join() === IPHONE);
  const turf = await s.as(IPHONE, entry('stiekem', 'kamp', 'bier', 1));
  check('en turven in de groep kan het niet meer', Boolean(turf.error));
}

{
  // -- zelf vertrekken
  const s = await setup(true);
  const beheer = async (id) => (await s.rows(`select user_id from public.session_admins where session_id = '${id}' order by user_id`)).map((r) => r.user_id);
  const laatste = await s.as(IPAD, `select public.leave_group('stam')`);
  check('de laatste groepsbeheerder kan nog steeds niet weg', /last admin of this group/.test(laatste.error?.message ?? ''));
  await s.must(IPHONE, `select public.leave_group('stam')`);
  check('vertrekt de enige lijstbeheerder, dan neemt de groepsbeheerder het over', (await beheer('kamp')).join() === IPAD);
  const daarna = await s.as(IPHONE, `select public.leave_session('kamp')`);
  check('de app meldt zich daarna nog per lijst af: dat geeft geen fout', !daarna.error, daarna.error?.message);
  await s.must(ANDROID, `select public.leave_group('stam')`);
  await s.must(IPAD, `select public.leave_group('stam')`);
  check('het allerlaatste toestel mag weg, en zijn lijsten houden een beheerder', (await beheer('kamp')).join() === IPAD);
}

{
  // -- waarschuwingen van Supabase: anon roept niets meer aan, behalve via de leesregels
  console.log('\nmet 033: rechten op functies');
  const s = await setup(true);
  const anonRpc = await s.as(null, `select public.create_session('x', 'ANONXX', 'x', 'event')`);
  check('zonder aanmelding geen lijst maken', /permission denied/.test(anonRpc.error?.message ?? ''), anonRpc.error?.message);
  const wekker = await s.as(null, `select id from public.sessions limit 1`);
  check('de wekker (anon) leest nog steeds, en krijgt een lege lijst', !wekker.error && wekker.rows.length === 0, wekker.error?.message);
  const trig = await s.as(ANDROID, `select public.guard_entry()`);
  check('een triggerfunctie is niet rechtstreeks aan te roepen', /permission denied/.test(trig.error?.message ?? ''), trig.error?.message);
  await s.must(ANDROID, entry('na5', 'zomer', 'bier', 1));
  const prijs = (await s.rows(`select price_cents from public.order_entries where id = 'na5'`))[0]?.price_cents;
  check('en de triggers gaan nog af bij een turf', prijs === 250, String(prijs));
  const pad = await s.rows(`select proname from pg_proc where proname in ('base_has', 'remember_op', 'web_edit_level') and proconfig is null`);
  check('base_has, remember_op en web_edit_level hebben een vaste search_path', pad.length === 0, pad.map((r) => r.proname).join());
}

{
  // -- 034: anon schrijft niets meer, en wat aangemeld kan blijft kunnen
  console.log('\nmet 034: onderhoud');
  const s = await setup(true);
  const anonTurf = await s.as(null, entry('anon1', 'zomer', 'bier', 1));
  check('zonder aanmelding geen turf, ook niet langs de leesregel', /permission denied/.test(anonTurf.error?.message ?? ''), anonTurf.error?.message);
  const anonNaam = await s.as(null, `update public.group_members set name = 'x'`);
  check('zonder aanmelding geen naam wijzigen', /permission denied/.test(anonNaam.error?.message ?? ''), anonNaam.error?.message);
  const wekker = await s.as(null, `select id from public.sessions limit 1`);
  check('de wekker leest nog', !wekker.error, wekker.error?.message);
  await s.must(ANDROID, `update public.group_members set name = 'Android' where user_id = '${ANDROID}'`);
  const naam = (await s.rows(`select name from public.group_members where user_id = '${ANDROID}'`))[0]?.name;
  check('een toestel wijzigt nog zijn eigen naam', naam === 'Android', String(naam));
  await s.must(ANDROID, `update public.group_members set name = 'Overgenomen' where user_id = '${IPAD}'`);
  const ander = (await s.rows(`select name from public.group_members where user_id = '${IPAD}'`))[0]?.name;
  check('en nog steeds niet die van een ander', ander === 'Bar-iPad', String(ander));
  await s.must(ANDROID, `insert into public.ideas (id, body, created_by, group_id) values ('i1', 'Meer bier', '${ANDROID}', 'stam')`);
  const leest = await s.must(IPHONE, `select id from public.ideas`);
  check('een idee insturen en lezen in de groep werkt nog', leest.length === 1, String(leest.length));
  const vreemd = await s.as(ANDROID, `insert into public.ideas (id, body, created_by) values ('i2', 'x', '${IPAD}')`);
  check('een idee op naam van een ander kan nog steeds niet', !!vreemd.error, 'ging door');
  const idx = await s.rows(`select indexname from pg_indexes where indexname in
    ('session_items_session_idx','session_people_session_idx','group_roster_section_idx','stock_moves_product_idx','stock_moves_voids_idx')`);
  check('de vijf indexen staan er', idx.length === 5, idx.map((r) => r.indexname).join());
  await s.must(ANDROID, entry('na034', 'zomer', 'bier', 1));
  const prijs = (await s.rows(`select price_cents from public.order_entries where id = 'na034'`))[0]?.price_cents;
  check('turven gaat nog, tegen de menuprijs', prijs === 250, String(prijs));
}

console.log(`\n${passed} gelukt, ${failed} mislukt`);
process.exit(failed === 0 ? 0 : 1);
