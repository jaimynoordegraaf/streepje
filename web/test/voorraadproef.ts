/**
 * Proeft de voorraadpagina: de functies van migratie 031 op een echte Postgres,
 * door de code van de site heen (src/voorraad.ts), naar de gedeelde rekencode
 * (src/lib/stock.ts) en de export.
 *
 *     cd web
 *     npm test
 *
 * Een groepsbeheerder telt in de app, Dennis voert met recht 3 inkoop in op het
 * web, en het overzicht moet dan precies uitkomen op wat er in de lijsten van de
 * groep gestreept is. Wat niet bewezen wordt: de browser en Supabase zelf.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type { Rpc } from '../src/event';
import { addStock, fetchStock, fetchStockOverview, saveProduct, webMove } from '../src/voorraad';
import { buildStockCsv, computePeriod, overviewBounds, overviewFor, periodsOf, tellingenOf } from '../../src/lib/stock';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const pgliteDir =
  process.env.PGLITE ??
  join('C:', 'Users', 'jaimy', 'Desktop', 'Claude', 'scoutingapp', 'node_modules', '@electric-sql', 'pglite');
const { PGlite } = await import(pathToFileURL(join(pgliteDir, 'dist', 'index.js')).href);

const db = new PGlite();
let passed = 0;
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? '  ok ' : ' FAIL'}  ${name}${ok ? '' : extra ? '  -> ' + extra : ''}`);
};

const IPAD = '00000000-0000-0000-0000-0000000000a1';
const DENNIS = '00000000-0000-0000-0000-0000000000d1';
const KIJKER = '00000000-0000-0000-0000-0000000000d2';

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
  ('${IPAD}', null, null, true),
  ('${DENNIS}', 'dennis@voorbeeld.nl', now(), false),
  ('${KIJKER}', 'kijker@voorbeeld.nl', now(), false);
`);
const run = (file: string) => db.exec(readFileSync(join(root, 'supabase', file), 'utf8'));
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

/** Een rpc zoals supabase-js hem doet, maar dan als deze gebruiker op PGlite. */
let queue: Promise<unknown> = Promise.resolve();
function rpcAs(uid: string): Rpc {
  return (fn, args) => {
    const result = queue.then(async () => {
      await db.exec(`set role authenticated; select set_config('test.uid', '${uid}', false);`);
      try {
        const names = Object.keys(args);
        const casts: Record<string, string> = { p_rows: '::jsonb', p_patch: '::jsonb', p_bounds: '::timestamptz[]' };
        const sql = `select public.${fn}(${names.map((name, i) => `${name} => $${i + 1}${casts[name] ?? ''}`).join(', ')}) as r`;
        const values = names.map((name) =>
          name === 'p_rows' || name === 'p_patch' ? JSON.stringify(args[name]) : args[name]
        );
        const res = await db.query(sql, values);
        return { data: (res.rows[0] as { r: unknown }).r, error: null };
      } catch (error) {
        return { data: null, error };
      } finally {
        await db.exec(`reset role; select set_config('test.uid', '', false);`);
      }
    });
    queue = result.catch(() => {});
    return result as Promise<{ data: unknown; error: unknown }>;
  };
}
const ipad = rpcAs(IPAD);
const dennis = rpcAs(DENNIS);
const kijker = rpcAs(KIJKER);

async function as(uid: string, sql: string) {
  await db.exec(`set role authenticated; select set_config('test.uid', '${uid}', false);`);
  try {
    return await db.query(sql);
  } finally {
    await db.exec(`reset role; select set_config('test.uid', '', false);`);
  }
}

// -- opzet: Stambar, met een lopende rekening en een evenement
await as(IPAD, `select public.create_group('g', 'Stambar', 'K4P7QX')`);
await as(IPAD, `select public.invite_web_access('g', 'dennis@voorbeeld.nl', 3)`);
await as(IPAD, `select public.invite_web_access('g', 'kijker@voorbeeld.nl', 1)`);
await as(DENNIS, `select public.claim_web_access()`);
await as(KIJKER, `select public.claim_web_access()`);
await db.exec(`
insert into public.sessions (id, join_code, name, kind, group_id, host_id) values
  ('tab', 'TABTAB', 'Lopende rekening sep–dec 2026', 'tab', 'g', '${IPAD}'),
  ('bonte', 'BONTEX', 'Bonte avond', 'event', 'g', '${IPAD}');
insert into public.session_items (id, session_id, name, price_cents, category, ledger) values
  ('t-tap', 'tab', 'Tapbier', 110, 'drink', 'bier'),
  ('t-fris', 'tab', 'Fris', 90, 'drink', 'fris'),
  ('b-bier', 'bonte', 'Biertje', 150, 'drink', 'bier');
`);
await db.exec(`alter table public.order_entries disable trigger user;`);
await db.exec(`
insert into public.order_entries (id, session_id, person_id, item_id, delta, device_id, price_cents, created_at)
select 'tap' || n, 'tab', 'p', 't-tap', 1, 'dev', 110, timestamptz '2026-09-05 20:00:00+00' + n * interval '1 hour' from generate_series(1, 120) n;
insert into public.order_entries (id, session_id, person_id, item_id, delta, device_id, price_cents, created_at)
select 'fris' || n, 'tab', 'p', 't-fris', 1, 'dev', 90, timestamptz '2026-09-05 20:00:00+00' + n * interval '1 hour' from generate_series(1, 40) n;
insert into public.order_entries (id, session_id, person_id, item_id, delta, device_id, price_cents, created_at)
select 'bonte' || n, 'bonte', 'p', 'b-bier', 1, 'dev', 150, timestamptz '2026-10-10 19:00:00+00' + n * interval '1 minute' from generate_series(1, 30) n;
`);
await db.exec(`alter table public.order_entries enable trigger user;`);

console.log('producten en regels');
const tap = await saveProduct(ipad, 'g', 'product-tap-01', { name: 'Tapbier', ledger: 'bier', unit: 'glazen', pack_name: 'fust', pack_size: 75, halves: true });
check('de app maakt een product', tap.packSize === 75 && tap.halves);
const fris = await saveProduct(dennis, 'g', 'product-fris-1', { name: 'Cola', ledger: 'fris', unit: 'glazen', pack_name: 'fles', pack_size: 6 });
check('Dennis (recht 3) maakt een product op het web', fris.ledger === 'fris');
let refused = '';
try {
  await saveProduct(kijker, 'g', 'product-nee-01', { name: 'Nee', ledger: 'fris' });
} catch (error) {
  refused = String((error as { message?: string }).message);
}
check('recht 1 maakt geen product', /No access/.test(refused), refused);

const A = Date.parse('2026-09-01T20:00:00Z');
const B = Date.parse('2026-12-08T22:00:00Z');
const count = (productId: string, quantity: number, countId: string, at: number) => ({
  id: `${countId}-${productId}`,
  who: 'Bar-iPad',
  source: 'app' as const,
  kind: 'count' as const,
  productId,
  quantity,
  costCents: null,
  countId,
  voids: null,
  note: null,
  at,
});
await addStock(ipad, 'g', [count('product-tap-01', 75, 'telling-a-001', A), count('product-fris-1', 12, 'telling-a-001', A)]);
await addStock(dennis, 'g', [
  webMove({ kind: 'in', productId: 'product-tap-01', quantity: 150, costCents: 30000, countId: null, voids: null, note: 'Makro', at: Date.parse('2026-09-20T12:00:00Z') }),
  webMove({ kind: 'in', productId: 'product-fris-1', quantity: 48, costCents: 1200, countId: null, voids: null, note: null, at: Date.parse('2026-09-20T12:00:00Z') }),
  webMove({ kind: 'out', productId: 'product-fris-1', quantity: 6, costCents: null, countId: null, voids: null, note: 'over de datum', at: Date.parse('2026-11-01T12:00:00Z') }),
]);
const wrong = webMove({ kind: 'in', productId: 'product-tap-01', quantity: 750, costCents: null, countId: null, voids: null, note: 'tikfout', at: Date.parse('2026-09-21T12:00:00Z') });
await addStock(dennis, 'g', [wrong]);
await addStock(dennis, 'g', [webMove({ kind: 'void', productId: null, quantity: null, costCents: null, countId: null, voids: wrong.id, note: null, at: Date.now() })]);
await addStock(ipad, 'g', [count('product-tap-01', 37.5, 'telling-b-001', B), count('product-fris-1', 14, 'telling-b-001', B)]);

let badRow = '';
try {
  await addStock(dennis, 'g', [webMove({ kind: 'out', productId: 'product-fris-1', quantity: 1, costCents: null, countId: null, voids: null, note: null, at: Date.now() })]);
} catch (error) {
  badRow = String((error as Error).message);
}
check('eraf zonder reden: de pagina krijgt een fout', /refused/.test(badRow), badRow);

const data = await fetchStock(kijker, 'g');
check('recht 1 leest alles: 2 producten, 9 regels', data.level === 1 && data.products.length === 2 && data.moves.length === 9, `${data.level} ${data.products.length} ${data.moves.length}`);
const web = data.moves.find((move) => move.note === 'Makro');
check('een regel van het web draagt het e-mailadres', web?.who === 'dennis@voorbeeld.nl' && web.source === 'web', JSON.stringify(web));

console.log('overzicht');
const tellingen = tellingenOf(data.moves);
check('twee tellingen', tellingen.length === 2);
const overview = await fetchStockOverview(kijker, 'g', overviewBounds(tellingen));
check('één periode van de server', overview.length === 1);
const [period] = periodsOf(tellingen);
const result = computePeriod(data.products, data.moves, period.from, period.to, overviewFor(overview, period.from.at, period.to.at));
const bier = result.columns.find((column) => column.ledger === 'bier')!;
const frisCol = result.columns.find((column) => column.ledger === 'fris')!;
check('tapbier op: 75 + 150 - 37,5 = 187,5 (de tikfout is weggestreept)', bier.used === 187.5, String(bier.used));
check('bier gestreept uit beide lijsten: 120 + 30 = 150', bier.striped === 150, String(bier.striped));
check('bier niet gestreept: 37,5', bier.diff === 37.5);
check('tegen de gemiddelde turfprijs: (120*110 + 30*150) / 150 = 118 cent, 37,5 * 118 = 4425', bier.diffCents === 4425, String(bier.diffCents));
check('fris op: 12 + 48 - 6 - 14 = 40, gestreept 40, klopt', frisCol.used === 40 && frisCol.diff === 0, JSON.stringify([frisCol.used, frisCol.diff]));
check('inkoop tap: 300 euro voor 150 glazen = 2 euro per glas', bier.products[0].unitCostCents === 200);
check('marge bier: 17700 - 187,5 * 200 = -19800', bier.marginCents === 17700 - 37500, String(bier.marginCents));
check('lijsten waaruit het komt', result.lists.map((list) => list.name).sort().join('|') === 'Bonte avond|Lopende rekening sep–dec 2026');
const csv = buildStockCsv('Stambar', result, Date.parse('2026-12-09T10:00:00Z'));
check('export: een regel voor Bier B met verschil en euro', csv.includes('Bier B,75,150,0,37.5,187.5,150,37.5,44.25,177.00,375.00,-198.00'), csv.split('\n').find((line) => line.startsWith('Bier B')) ?? '');
check('export: Snoep zonder product, wel 0 gestreept', csv.includes('Snoep,,,,,,0,,,0.00,,geen product'));

console.log(`\n${passed} goed, ${failed} fout`);
process.exit(failed ? 1 : 0);
