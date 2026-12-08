/**
 * De voorraad van de groep naast de streepjes: de rekenkant.
 *
 * Streepje begon omdat er bij evenementen een groot verschil zat tussen wat er
 * op was en wat er gestreept was. Hier staat hoe dat verschil berekend wordt.
 * Tussen twee tellingen is
 *
 *     op = begin + erbij - eraf - eind
 *
 * per product, en dat telt per kolom van de penningmeester op (Bier B, Fris, ...).
 * Daarnaast komen de streepjes uit alle lijsten van de groep in dezelfde tijd, die
 * de server telt (stock_overview in supabase/031-voorraad.sql). Het verschil staat
 * er in stuks en in euro's bij, tegen de gemiddelde turfprijs van die kolom. Met
 * de inkoopprijs erbij komt er ook een marge uit.
 *
 * Alles is een regel die alleen wordt toegevoegd: een telling, erbij, eraf, of het
 * wegstrepen van een eerdere regel. Niets wordt aangepast; zie 031.
 *
 * Bewust zonder Expo of React, zodat dit in gewone Node te proberen is.
 */

import { csvRow, formatDate, formatDateTime } from './csv';
import { ledgerLabel } from './ledger';
import { centsToPlainNumber } from './money';
import { tertaalLabel, tertaalOf } from './periods';
import type { LedgerCategory } from './types';

/** De kolommen die geteld kunnen worden. Overig niet: dat is geld. */
export type StockLedger = Exclude<LedgerCategory, 'overig'>;
export const STOCK_LEDGERS: StockLedger[] = ['bier', 'bier-speciaal', 'fris', 'energie', 'chips', 'snoep'];

export type StockProduct = {
  id: string;
  name: string;
  ledger: StockLedger;
  /** Wat één streepje is, in het meervoud: flesjes, glazen, blikjes. */
  unit: string;
  /** Een verpakking om sneller te tellen (krat, fust, fles), of niets. */
  packName: string | null;
  /** Hoeveel eenheden erin gaan. Bij een fust of een fles fris een schatting. */
  packSize: number | null;
  sort: number;
  removedAt: number | null;
  createdAt: number;
};

export type StockMoveKind = 'count' | 'in' | 'out' | 'void';

export type StockMove = {
  id: string;
  kind: StockMoveKind;
  productId: string | null;
  /** In de eenheid van het product. */
  quantity: number | null;
  /** Bij inkoop: wat de hele regel kostte. */
  costCents: number | null;
  /** Bij een telling: welke telling. */
  countId: string | null;
  /** Bij wegstrepen: welke regel. */
  voids: string | null;
  note: string | null;
  at: number;
  /** Toestelnaam, of het e-mailadres op het web. */
  who: string | null;
  source: 'app' | 'web';
  /** Staat alleen nog op dit toestel. */
  pending?: boolean;
};

/** Wat de server telde, per periode tussen twee grenzen. */
export type StockOverviewPeriod = {
  from: number;
  to: number;
  columns: { ledger: string; count: number; cents: number }[];
  lists: { id: string; name: string; count: number }[];
};

// ------------------------------------------------------------- tellingen ----

/** De regels die gelden: zonder wegstrepingen en zonder wat weggestreept is. */
export function liveMoves(moves: StockMove[]): StockMove[] {
  const voided = new Set(moves.filter((move) => move.kind === 'void' && move.voids).map((move) => move.voids));
  return moves.filter((move) => move.kind !== 'void' && !voided.has(move.id));
}

/** Wie een regel wegstreepte, als iemand dat deed. */
export function voidOf(moves: StockMove[], id: string): StockMove | undefined {
  return moves.find((move) => move.kind === 'void' && move.voids === id);
}

export type Telling = {
  id: string;
  at: number;
  who: string | null;
  pending: boolean;
  /** Per product: het aantal, en de regel waar het in staat. */
  rows: Map<string, { moveId: string; quantity: number }>;
};

/** De tellingen, oudste eerst. Een telling waarvan alles is weggestreept, telt niet. */
export function tellingenOf(moves: StockMove[]): Telling[] {
  const byId = new Map<string, Telling>();
  for (const move of liveMoves(moves)) {
    if (move.kind !== 'count' || !move.countId || !move.productId || move.quantity === null) continue;
    let telling = byId.get(move.countId);
    if (!telling) {
      telling = { id: move.countId, at: move.at, who: move.who, pending: false, rows: new Map() };
      byId.set(move.countId, telling);
    }
    telling.at = Math.min(telling.at, move.at);
    telling.pending = telling.pending || Boolean(move.pending);
    telling.rows.set(move.productId, { moveId: move.id, quantity: move.quantity });
  }
  return [...byId.values()].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

/** De perioden van telling tot telling, nieuwste eerst. */
export function periodsOf(tellingen: Telling[]): { from: Telling; to: Telling }[] {
  const periods: { from: Telling; to: Telling }[] = [];
  for (let i = 1; i < tellingen.length; i++) periods.push({ from: tellingen[i - 1], to: tellingen[i] });
  return periods.reverse();
}

/** De grenzen voor stock_overview: het moment van elke telling. */
export function overviewBounds(tellingen: Telling[]): number[] {
  return [...new Set(tellingen.map((telling) => telling.at))].sort((a, b) => a - b);
}

// ------------------------------------------------------------- rekenen ----

export type ProductResult = {
  product: StockProduct;
  /** Null: niet geteld aan dat eind. */
  begin: number | null;
  in: number;
  out: number;
  end: number | null;
  used: number | null;
  /** Wat één eenheid kostte bij inkoop, gemiddeld. Null zonder prijs. */
  unitCostCents: number | null;
};

export type ColumnResult = {
  ledger: StockLedger;
  label: string;
  products: ProductResult[];
  /** Producten in deze kolom die aan een van de twee einden niet geteld zijn. */
  missing: string[];
  /** Of er iets te vergelijken is: er zijn producten, en ze zijn allemaal geteld. */
  complete: boolean;
  begin: number;
  in: number;
  out: number;
  end: number;
  used: number;
  /** Uit de streepjes. Null zolang het overzicht er niet is. */
  striped: number | null;
  stripedCents: number | null;
  /** Op min gestreept: meer dan nul is niet gestreept. */
  diff: number | null;
  /** Het verschil tegen de gemiddelde turfprijs van deze kolom in deze periode. */
  diffCents: number | null;
  /** Wat het verbruik bij inkoop kostte. Null als een prijs ontbreekt. */
  costCents: number | null;
  /** Wat er gestreept is, min wat het verbruik kostte. */
  marginCents: number | null;
};

export type PeriodResult = {
  from: number;
  to: number;
  columns: ColumnResult[];
  lists: { id: string; name: string; count: number }[];
  /** Of de streepjes er zijn (het overzicht van de server). */
  hasStripes: boolean;
  /** Alles wat op is en niet gestreept, in euro's. */
  missingCents: number;
  revenueCents: number;
  costCents: number | null;
  marginCents: number | null;
};

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Wat één eenheid kostte. Eerst de inkoop met een prijs in deze periode; is die
 * er niet, dan de laatste inkoop met een prijs daarvoor.
 */
function unitCost(moves: StockMove[], productId: string, from: number, to: number): number | null {
  const priced = moves.filter(
    (move) => move.kind === 'in' && move.productId === productId && move.costCents !== null && move.quantity
  );
  const inPeriod = priced.filter((move) => move.at >= from && move.at < to);
  const use = inPeriod.length > 0 ? inPeriod : priced.filter((move) => move.at < from).sort((a, b) => b.at - a.at).slice(0, 1);
  const quantity = use.reduce((sum, move) => sum + (move.quantity ?? 0), 0);
  if (quantity <= 0) return null;
  return use.reduce((sum, move) => sum + (move.costCents ?? 0), 0) / quantity;
}

export function computePeriod(
  products: StockProduct[],
  allMoves: StockMove[],
  from: Telling,
  to: Telling,
  overview: StockOverviewPeriod | null
): PeriodResult {
  const moves = liveMoves(allMoves);
  // Alleen wat er in deze periode bestond: niet een product dat pas na het eind
  // kwam, en niet een product dat al voor het begin weg was.
  const relevant = products.filter(
    (product) =>
      (product.createdAt < to.at || from.rows.has(product.id) || to.rows.has(product.id)) &&
      (product.removedAt === null || product.removedAt > from.at || from.rows.has(product.id))
  );

  const results: ProductResult[] = relevant.map((product) => {
    const own = moves.filter((move) => move.productId === product.id && move.at >= from.at && move.at < to.at);
    const sum = (kind: StockMoveKind) =>
      round2(own.filter((move) => move.kind === kind).reduce((total, move) => total + (move.quantity ?? 0), 0));
    // Een tapbier dat er bij de eerste telling nog niet was, begon op nul. Een
    // product dat voor de tweede telling is weggehaald en daar niet meer geteld
    // is, eindigde op nul.
    const begin = from.rows.get(product.id)?.quantity ?? (product.createdAt > from.at ? 0 : null);
    const end =
      to.rows.get(product.id)?.quantity ??
      (product.removedAt !== null && product.removedAt <= to.at ? 0 : null);
    const inn = sum('in');
    const out = sum('out');
    return {
      product,
      begin,
      in: inn,
      out,
      end,
      used: begin === null || end === null ? null : round2(begin + inn - out - end),
      unitCostCents: unitCost(moves, product.id, from.at, to.at),
    };
  });

  const columns: ColumnResult[] = STOCK_LEDGERS.map((ledger) => {
    const own = results.filter((result) => result.product.ledger === ledger);
    const missing = own.filter((result) => result.used === null).map((result) => result.product.name);
    const complete = own.length > 0 && missing.length === 0;
    const total = (pick: (result: ProductResult) => number | null) =>
      round2(own.reduce((sum, result) => sum + (pick(result) ?? 0), 0));
    const column = overview?.columns.find((entry) => entry.ledger === ledger);
    const striped = overview ? (column?.count ?? 0) : null;
    const stripedCents = overview ? Number(column?.cents ?? 0) : null;
    const used = total((result) => result.used);
    const diff = complete && striped !== null ? round2(used - striped) : null;
    const average = striped && stripedCents !== null && striped > 0 ? stripedCents / striped : null;
    const diffCents = diff !== null && average !== null ? Math.round(diff * average) : null;
    const costKnown = complete && own.every((result) => (result.used ?? 0) <= 0 || result.unitCostCents !== null);
    const costCents = costKnown
      ? Math.round(own.reduce((sum, result) => sum + (result.used ?? 0) * (result.unitCostCents ?? 0), 0))
      : null;
    return {
      ledger,
      label: ledgerLabel(ledger),
      products: own,
      missing,
      complete,
      begin: total((result) => result.begin),
      in: total((result) => result.in),
      out: total((result) => result.out),
      end: total((result) => result.end),
      used,
      striped,
      stripedCents,
      diff,
      diffCents,
      costCents,
      marginCents: costCents !== null && stripedCents !== null ? stripedCents - costCents : null,
    };
  });

  const counted = columns.filter((column) => column.complete);
  const costs = counted.map((column) => column.costCents);
  const costCents = counted.length > 0 && costs.every((cost) => cost !== null)
    ? costs.reduce<number>((sum, cost) => sum + (cost ?? 0), 0)
    : null;
  const revenueCents = counted.reduce((sum, column) => sum + (column.stripedCents ?? 0), 0);
  return {
    from: from.at,
    to: to.at,
    columns,
    lists: overview?.lists ?? [],
    hasStripes: overview !== null,
    missingCents: columns.reduce((sum, column) => sum + Math.max(0, column.diffCents ?? 0), 0),
    revenueCents,
    costCents,
    marginCents: costCents !== null && overview ? revenueCents - costCents : null,
  };
}

/** Het overzicht van de server dat bij deze periode hoort, als het er is. */
export function overviewFor(
  periods: StockOverviewPeriod[] | undefined,
  from: number,
  to: number
): StockOverviewPeriod | null {
  // Een seconde speling: de server geeft de grens terug zoals Postgres hem bewaart.
  const near = (a: number, b: number) => Math.abs(a - b) < 1000;
  return periods?.find((period) => near(period.from, from) && near(period.to, to)) ?? null;
}

// ------------------------------------------------------------- eenheden ----

/** 37.5 -> "37,5" */
export function formatQuantity(value: number): string {
  return String(round2(value)).replace('.', ',');
}

/** Een aantal in verpakkingen en losse: 59 flesjes = 2 kratten + 11. */
export function splitQuantity(product: StockProduct, quantity: number): { packs: number; loose: number } {
  if (!product.packSize) return { packs: 0, loose: round2(quantity) };
  // Hele verpakkingen en losse; precies een halve erbij (een half fust) blijft een halve.
  const whole = Math.floor(quantity / product.packSize + 1e-9);
  const rest = round2(quantity - whole * product.packSize);
  if (rest > 0 && Math.abs(rest * 2 - product.packSize) < 1e-6) return { packs: whole + 0.5, loose: 0 };
  return { packs: whole, loose: rest };
}

/** Verpakkingen tel je hel of half: 2 kratten, 1,5 fust. */
export function isPackCount(packs: number): boolean {
  return Math.abs(packs * 2 - Math.round(packs * 2)) < 1e-9;
}

export function joinQuantity(product: StockProduct, packs: number, loose: number): number {
  return round2(packs * (product.packSize ?? 0) + loose);
}

/** "59 flesjes (2 × krat + 11)" */
export function describeQuantity(product: StockProduct, quantity: number): string {
  const text = `${formatQuantity(quantity)} ${product.unit}`;
  if (!product.packSize || !product.packName) return text;
  const { packs, loose } = splitQuantity(product, quantity);
  if (packs === 0) return text;
  return `${text} (${formatQuantity(packs)} × ${product.packName}${loose ? ` + ${formatQuantity(loose)}` : ''})`;
}

/** Tekst die iemand intypt als getal: "2,5" en "2.5" mogen allebei. Null als het geen getal is. */
export function parseQuantity(text: string): number | null {
  const cleaned = text.trim().replace(',', '.');
  if (cleaned === '') return 0;
  if (!/^\d*\.?\d*$/.test(cleaned) || cleaned === '.') return null;
  return round2(Number(cleaned));
}

// ------------------------------------------------------------ herinnering ----

const DAY = 24 * 60 * 60 * 1000;
/** Zoveel dagen voor en na het eind van een tertaal hoort er een telling te zijn. */
export const REMIND_DAYS = 14;

function tertaalStarts(now: number): number[] {
  const year = new Date(now).getFullYear();
  const starts: number[] = [];
  for (const y of [year - 1, year, year + 1]) for (const month of [0, 4, 8]) starts.push(new Date(y, month, 1).getTime());
  return starts;
}

/**
 * Of het tijd is om te tellen: binnen twee weken voor of na het eind van een
 * tertaal, en er is in die tijd nog niet geteld. Zo valt een periode samen met de
 * factuur van de penningmeester. Geeft ook het eind waar het om gaat.
 */
export function countDue(tellingen: Telling[], now: number): { due: boolean; boundary: number } {
  const boundary = tertaalStarts(now).reduce((best, start) =>
    Math.abs(start - now) < Math.abs(best - now) ? start : best
  );
  const near = Math.abs(now - boundary) <= REMIND_DAYS * DAY;
  const counted = tellingen.some((telling) => telling.at >= boundary - REMIND_DAYS * DAY);
  return { due: near && !counted, boundary };
}

/** Hele dagen tot (positief) of sinds (negatief) een moment. */
export function daysUntil(moment: number, now: number): number {
  return Math.round((moment - now) / DAY);
}

/** Het tertaal waar een periode het meest in valt, voor het vakje Periode. */
export function periodTertaal(from: number, to: number): { label: string; tertaal: number } {
  const middle = from + (to - from) / 2;
  return { label: tertaalLabel(new Date(middle).getFullYear(), tertaalOf(middle)), tertaal: tertaalOf(middle) };
}

// --------------------------------------------------------------- export ----

const plain = (value: number | null) => (value === null ? '' : String(round2(value)));
const money = (cents: number | null) => (cents === null ? '' : centsToPlainNumber(cents));

/** Het voorraadbestand van één periode, voor de penningmeester. */
export function buildStockCsv(groupName: string, result: PeriodResult, now = Date.now()): string {
  const rows: string[] = [];
  rows.push(csvRow(['Voorraad', groupName]));
  rows.push(csvRow(['Van', formatDateTime(result.from)]));
  rows.push(csvRow(['Tot', formatDateTime(result.to)]));
  rows.push(csvRow(['Periode', periodTertaal(result.from, result.to).tertaal]));
  rows.push(csvRow(['Streepjes uit', result.lists.map((list) => list.name).join(', ')]));
  rows.push(csvRow(['Geëxporteerd', formatDateTime(now)]));
  rows.push('');

  rows.push(
    csvRow([
      'Kolom', 'Begin', 'Erbij', 'Eraf', 'Eind', 'Op', 'Gestreept', 'Verschil',
      'Verschil in euro', 'Gestreept in euro', 'Inkoopwaarde', 'Marge',
    ])
  );
  for (const column of result.columns) {
    if (!column.complete) {
      rows.push(
        csvRow([
          column.label, '', '', '', '', '', plain(column.striped), '', '', money(column.stripedCents), '',
          column.products.length === 0 ? 'geen product' : `niet geteld: ${column.missing.join(', ')}`,
        ])
      );
      continue;
    }
    rows.push(
      csvRow([
        column.label, plain(column.begin), plain(column.in), plain(column.out), plain(column.end),
        plain(column.used), plain(column.striped), plain(column.diff), money(column.diffCents),
        money(column.stripedCents), money(column.costCents), money(column.marginCents),
      ])
    );
  }
  rows.push(
    csvRow([
      'Totaal', '', '', '', '', '', '', '', money(result.missingCents), money(result.revenueCents),
      money(result.costCents), money(result.marginCents),
    ])
  );

  rows.push('');
  rows.push(
    csvRow([
      'Product', 'Kolom', 'Eenheid', 'Begin', 'Erbij', 'Eraf', 'Eind', 'Op',
      'Inkoopprijs per eenheid', 'Inkoopwaarde',
    ])
  );
  for (const column of result.columns) {
    for (const entry of column.products) {
      rows.push(
        csvRow([
          entry.product.name, column.label, entry.product.unit, plain(entry.begin), plain(entry.in),
          plain(entry.out), plain(entry.end), plain(entry.used), money(entry.unitCostCents),
          money(entry.used !== null && entry.unitCostCents !== null ? entry.used * entry.unitCostCents : null),
        ])
      );
    }
  }

  rows.push('');
  rows.push(csvRow(['Verschil: meer dan nul is op en niet gestreept, tegen de gemiddelde turfprijs van die kolom.']));
  rows.push(csvRow(['Marge: wat er gestreept is, min wat het verbruik bij inkoop kostte.']));
  return rows.join('\n');
}

/** De bestandsnaam: "voorraad-stambar-2026-09-01-tot-2026-12-08.csv". */
export function stockCsvName(groupName: string, result: PeriodResult): string {
  const slug = groupName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'groep';
  return `voorraad-${slug}-${formatDate(result.from)}-tot-${formatDate(result.to)}.csv`;
}

// ------------------------------------------------------------ van de server ----

/** Een product zoals stock_read en stock_save_product het geven. */
export function productFromRow(row: Record<string, unknown>): StockProduct {
  return {
    id: String(row.id),
    name: String(row.name ?? ''),
    ledger: row.ledger as StockLedger,
    unit: String(row.unit ?? 'stuk'),
    packName: (row.pack_name as string | null) ?? null,
    packSize: row.pack_size === null || row.pack_size === undefined ? null : Number(row.pack_size),
    sort: Number(row.sort ?? 0),
    removedAt: row.removed_at ? Date.parse(String(row.removed_at)) : null,
    createdAt: row.created_at ? Date.parse(String(row.created_at)) : 0,
  };
}

export function moveFromRow(row: Record<string, unknown>): StockMove {
  return {
    id: String(row.id),
    kind: row.kind as StockMoveKind,
    productId: (row.product_id as string | null) ?? null,
    quantity: row.quantity === null || row.quantity === undefined ? null : Number(row.quantity),
    costCents: row.cost_cents === null || row.cost_cents === undefined ? null : Number(row.cost_cents),
    countId: (row.count_id as string | null) ?? null,
    voids: (row.voids as string | null) ?? null,
    note: (row.note as string | null) ?? null,
    at: Date.parse(String(row.at)),
    who: (row.who as string | null) ?? null,
    source: row.source === 'web' ? 'web' : 'app',
  };
}

export function moveToRow(move: StockMove): Record<string, unknown> {
  return {
    id: move.id,
    kind: move.kind,
    product_id: move.productId,
    quantity: move.quantity,
    cost_cents: move.costCents,
    count_id: move.countId,
    voids: move.voids,
    note: move.note,
    at: new Date(move.at).toISOString(),
    who: move.who,
  };
}

export function overviewFromRows(rows: unknown): StockOverviewPeriod[] {
  if (!Array.isArray(rows)) return [];
  return rows.map((row: any) => ({
    from: Date.parse(row.from),
    to: Date.parse(row.to),
    columns: (row.columns ?? []).map((column: any) => ({
      ledger: String(column.ledger),
      count: Number(column.count ?? 0),
      cents: Number(column.cents ?? 0),
    })),
    lists: (row.lists ?? []).map((list: any) => ({ id: String(list.id), name: String(list.name), count: Number(list.count ?? 0) })),
  }));
}

/** De regels van de server en die van dit toestel samen, op id, op tijd. */
export function mergeMoves(server: StockMove[], local: StockMove[]): StockMove[] {
  const known = new Set(server.map((move) => move.id));
  return [...server, ...local.filter((move) => !known.has(move.id)).map((move) => ({ ...move, pending: true }))].sort(
    (a, b) => a.at - b.at || a.id.localeCompare(b.id)
  );
}

/** Op kolom, dan op de eigen volgorde, dan op naam. */
export function sortProducts(products: StockProduct[]): StockProduct[] {
  return [...products].sort(
    (a, b) =>
      STOCK_LEDGERS.indexOf(a.ledger) - STOCK_LEDGERS.indexOf(b.ledger) ||
      a.sort - b.sort ||
      a.name.localeCompare(b.name, 'nl')
  );
}
