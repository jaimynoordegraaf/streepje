import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';

import { errorText, loadStock, loadStockOverview, stockAdd, stockSaveProduct, type WebGroup } from './api';
import { download } from './download';
import { Feedback, useAction } from './Editors';
import { newStockId, webMove, type StockData } from './voorraad';
import { formatDateTime } from '../../src/lib/csv';
import { ledgerLabel } from '../../src/lib/ledger';
import { formatCents, parsePrice } from '../../src/lib/money';
import {
  buildStockCsv,
  computePeriod,
  describeQuantity,
  formatQuantity,
  joinQuantity,
  overviewBounds,
  overviewFor,
  parseQuantity,
  periodsOf,
  sortProducts,
  STOCK_LEDGERS,
  stockCsvName,
  tellingenOf,
  voidOf,
  type StockLedger,
  type StockMove,
  type StockOverviewPeriod,
  type StockProduct,
} from '../../src/lib/stock';

const money = (cents: number | null) => (cents === null ? '–' : formatCents(cents));
const qty = (value: number | null) => (value === null ? '–' : formatQuantity(value));
const shortDate = (at: number) => new Date(at).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' });
/** Een datum uit een datumveld, om twaalf uur 's middags: dan valt hij niet op een telling van die avond. */
const middayOf = (value: string) => new Date(`${value}T12:00:00`).getTime();
const todayValue = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const nowValue = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);

/**
 * De voorraad van de groep: verbruik tegen gestreept per periode tussen twee
 * tellingen, met de export voor de penningmeester. Met recht 2 of 3 ook tellen,
 * inkoop en afboekingen invoeren, regels wegstrepen en producten beheren. Zie
 * supabase/031-voorraad.sql; de server controleert het recht nog eens.
 */
export function Stock({ group, onBack }: { group: WebGroup; onBack: () => void }) {
  const [data, setData] = useState<StockData | null>(null);
  const [overview, setOverview] = useState<StockOverviewPeriod[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const [chosen, setChosen] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const fresh = await loadStock(group.id);
      setData(fresh);
      setOverview(await loadStockOverview(group.id, overviewBounds(tellingenOf(fresh.moves))));
      setFailed(null);
    } catch (error) {
      setFailed(errorText(error));
    }
  }, [group.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const changed = async (done: string) => {
    setNotice(done);
    await load();
  };

  const tellingen = useMemo(() => tellingenOf(data?.moves ?? []), [data]);
  const periods = useMemo(() => periodsOf(tellingen), [tellingen]);
  const period = periods[Math.min(chosen, Math.max(0, periods.length - 1))];
  const result = useMemo(
    () =>
      data && period
        ? computePeriod(data.products, data.moves, period.from, period.to, overviewFor(overview, period.from.at, period.to.at))
        : null,
    [data, period, overview]
  );
  const mayEdit = (data?.level ?? 0) >= 2;
  const active = sortProducts((data?.products ?? []).filter((product) => product.removedAt === null));

  return (
    <>
      <p className="crumbs">
        <button className="link" onClick={onBack}>
          Groepen
        </button>{' '}
        › {group.name} › Voorraad
      </p>
      <h2>Voorraad</h2>
      <p className="dim small">
        Wat er op is tegenover wat er gestreept is, van telling tot telling, uit alle lijsten van de groep. Per kolom
        van de penningmeester: op = begin + erbij − eraf − eind. Het verschil in euro's is tegen de gemiddelde
        turfprijs van die kolom; de marge is wat er gestreept is min wat het verbruik bij inkoop kostte.
      </p>

      {failed ? (
        <div className="card gapTop">
          <p className="alert">{failed}</p>
          <button className="btn" onClick={() => void load()}>
            Opnieuw proberen
          </button>
        </div>
      ) : data === null ? (
        <p className="dim gapTop">De voorraad ophalen…</p>
      ) : (
        <>
          {notice ? (
            <p className="notice" role="status">
              ✓ {notice}
            </p>
          ) : null}

          {periods.length === 0 ? (
            <div className="card gapTop">
              <p>
                {tellingen.length === 0 ? 'Er is nog niet geteld.' : 'Er is één telling.'} Het verbruik loopt van telling
                tot telling, dus er zijn er minstens twee nodig.
              </p>
            </div>
          ) : (
            <>
              <div className="tools">
                <div>
                  <label className="small dim" htmlFor="stock-period">
                    Periode
                  </label>
                  <select id="stock-period" value={chosen} onChange={(event) => setChosen(Number(event.target.value))}>
                    {periods.map((entry, index) => (
                      <option key={`${entry.from.id}-${entry.to.id}`} value={index}>
                        {`${shortDate(entry.from.at)} → ${shortDate(entry.to.at)}`}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="shrink">
                  <button
                    className="btn primary"
                    disabled={!result}
                    onClick={() =>
                      result &&
                      download(stockCsvName(group.name, result), `﻿${buildStockCsv(group.name, result)}`, 'text/csv;charset=utf-8')
                    }>
                    Exporteren (CSV)
                  </button>
                </div>
              </div>

              {result ? (
                <>
                  <div className="cards">
                    <div className="card stat">
                      <div className="k">Niet gestreept</div>
                      <div className="v">{result.hasStripes ? formatCents(result.missingCents) : '–'}</div>
                    </div>
                    <div className="card stat">
                      <div className="k">Gestreept (getelde kolommen)</div>
                      <div className="v">{formatCents(result.revenueCents)}</div>
                    </div>
                    <div className="card stat">
                      <div className="k">Inkoopwaarde verbruik</div>
                      <div className="v">{money(result.costCents)}</div>
                    </div>
                    <div className="card stat">
                      <div className="k">Marge</div>
                      <div className="v">{money(result.marginCents)}</div>
                    </div>
                  </div>
                  <p className="dim small">
                    Streepjes uit: {result.lists.map((list) => list.name).join(', ') || 'geen lijsten'}.
                    {result.costCents === null ? ' Marge: vul bij Erbij in wat de inkoop kostte.' : ''}
                  </p>

                  <div className="tablewrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Kolom</th>
                          <th className="num">Begin</th>
                          <th className="num">Erbij</th>
                          <th className="num">Eraf</th>
                          <th className="num">Eind</th>
                          <th className="num">Op</th>
                          <th className="num">Gestreept</th>
                          <th className="num">Verschil</th>
                          <th className="num">Verschil €</th>
                          <th className="num">Marge</th>
                        </tr>
                      </thead>
                      <tbody>
                        {result.columns.map((column) => (
                          <Fragment key={column.ledger}>
                            <tr>
                              <td>
                                {column.products.length > 0 ? (
                                  <button className="link name" onClick={() => setOpen(open === column.ledger ? null : column.ledger)}>
                                    {open === column.ledger ? '▾' : '▸'} {column.label}
                                  </button>
                                ) : (
                                  column.label
                                )}
                              </td>
                              {column.complete ? (
                                <>
                                  <td className="num">{qty(column.begin)}</td>
                                  <td className="num">{qty(column.in)}</td>
                                  <td className="num">{qty(column.out)}</td>
                                  <td className="num">{qty(column.end)}</td>
                                  <td className="num">{qty(column.used)}</td>
                                </>
                              ) : (
                                <td className="num dim" colSpan={5}>
                                  {column.products.length === 0 ? 'geen product' : `niet geteld: ${column.missing.join(', ')}`}
                                </td>
                              )}
                              <td className="num">{column.striped ?? '–'}</td>
                              <td className={`num ${column.diff !== null && column.diff > 0 ? 'alert' : ''}`}>{qty(column.diff)}</td>
                              <td className={`num ${column.diff !== null && column.diff > 0 ? 'alert' : ''}`}>{money(column.diffCents)}</td>
                              <td className="num">{money(column.marginCents)}</td>
                            </tr>
                            {open === column.ledger
                              ? column.products.map((entry) => (
                                  <tr key={entry.product.id} className="dim small">
                                    <td style={{ paddingLeft: 28 }}>
                                      {entry.product.name} ({entry.product.unit})
                                    </td>
                                    <td className="num">{qty(entry.begin)}</td>
                                    <td className="num">{qty(entry.in)}</td>
                                    <td className="num">{qty(entry.out)}</td>
                                    <td className="num">{qty(entry.end)}</td>
                                    <td className="num">{qty(entry.used)}</td>
                                    <td colSpan={3}>
                                      {entry.unitCostCents !== null ? `inkoop ${formatCents(entry.unitCostCents)} per eenheid` : ''}
                                    </td>
                                    <td />
                                  </tr>
                                ))
                              : null}
                          </Fragment>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {!result.hasStripes ? <p className="alert small">De streepjes van deze periode zijn niet opgehaald.</p> : null}
                </>
              ) : null}
            </>
          )}

          {mayEdit ? (
            <>
              <MoveForm group={group} products={active} onChanged={changed} />
              <CountForm group={group} products={active} tellingen={tellingen} onChanged={changed} />
              <Products group={group} products={data.products} onChanged={changed} />
            </>
          ) : (
            <p className="lock">Tellen, inkoop invoeren en producten aanpassen kan met recht 2 of 3, of in de app.</p>
          )}

          <Moves group={group} data={data} mayEdit={mayEdit} onChanged={changed} />
        </>
      )}
    </>
  );
}

/** Verpakkingen en losse naast elkaar, of alleen losse zonder verpakking. */
function QuantityCells({
  product,
  packs,
  loose,
  onPacks,
  onLoose,
}: {
  product: StockProduct | undefined;
  packs: string;
  loose: string;
  onPacks: (value: string) => void;
  onLoose: (value: string) => void;
}) {
  return (
    <>
      {product?.packSize && product.packName ? (
        <div className="narrow">
          <label className="small dim">
            {product.packName} ({formatQuantity(product.packSize)})
          </label>
          <input className="cell" inputMode="decimal" value={packs} onChange={(event) => onPacks(event.target.value)} />
        </div>
      ) : null}
      <div className="narrow">
        <label className="small dim">{product ? `losse ${product.unit}` : 'aantal'}</label>
        <input className="cell" inputMode="decimal" value={loose} onChange={(event) => onLoose(event.target.value)} />
      </div>
    </>
  );
}

/** Het totaal in de eenheid, of null als het geen geldig getal is (een halve alleen waar dat mag). */
function totalOf(product: StockProduct | undefined, packs: string, loose: string): number | null {
  if (!product) return null;
  const p = product.packSize ? parseQuantity(packs) : 0;
  const l = parseQuantity(loose);
  if (p === null || l === null) return null;
  if (product.packSize && (product.halves ? (p * 2) % 1 !== 0 : p % 1 !== 0)) return null;
  return joinQuantity(product, p, l);
}

function MoveForm({
  group,
  products,
  onChanged,
}: {
  group: WebGroup;
  products: StockProduct[];
  onChanged: (done: string) => Promise<void>;
}) {
  const { busy, message, run } = useAction(onChanged);
  const [kind, setKind] = useState<'in' | 'out'>('in');
  const [productId, setProductId] = useState('');
  const [packs, setPacks] = useState('');
  const [loose, setLoose] = useState('');
  const [day, setDay] = useState(todayValue);
  const [cost, setCost] = useState('');
  const [note, setNote] = useState('');
  const product = products.find((candidate) => candidate.id === productId);
  const total = totalOf(product, packs, loose);
  const costCents = cost.trim() === '' ? null : parsePrice(cost);
  const valid =
    product !== undefined &&
    total !== null &&
    total > 0 &&
    (cost.trim() === '' || costCents !== null) &&
    (kind === 'in' || note.trim() !== '') &&
    day !== '';

  if (products.length === 0) return null;
  return (
    <>
      <h3>Erbij of eraf</h3>
      <div className="card">
        <div className="tools">
          <div className="shrink">
            <label className="small dim">Soort</label>
            <select className="cell auto" value={kind} onChange={(event) => setKind(event.target.value as 'in' | 'out')}>
              <option value="in">Erbij (inkoop)</option>
              <option value="out">Eraf (kapot, weg)</option>
            </select>
          </div>
          <div>
            <label className="small dim">Product</label>
            <select className="cell" value={productId} onChange={(event) => setProductId(event.target.value)}>
              <option value="">Kies…</option>
              {products.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.name}
                </option>
              ))}
            </select>
          </div>
          <QuantityCells product={product} packs={packs} loose={loose} onPacks={setPacks} onLoose={setLoose} />
          <div className="shrink">
            <label className="small dim">Datum</label>
            <input className="cell" type="date" value={day} onChange={(event) => setDay(event.target.value)} />
          </div>
          {kind === 'in' ? (
            <div className="narrow">
              <label className="small dim">Kostte (€, mag leeg)</label>
              <input className="cell price" inputMode="decimal" value={cost} onChange={(event) => setCost(event.target.value)} />
            </div>
          ) : null}
          <div>
            <label className="small dim">{kind === 'in' ? 'Opmerking (mag leeg)' : 'Reden'}</label>
            <input className="cell" value={note} maxLength={200} onChange={(event) => setNote(event.target.value)} />
          </div>
          <div className="shrink">
            <button
              className="btn primary"
              disabled={!valid || busy}
              onClick={() =>
                product &&
                total !== null &&
                void run(async () => {
                  await stockAdd(group.id, [
                    webMove({
                      kind,
                      productId: product.id,
                      quantity: total,
                      costCents: kind === 'in' ? costCents : null,
                      countId: null,
                      voids: null,
                      note: note.trim() || null,
                      at: day === todayValue() ? Date.now() : middayOf(day),
                    }),
                  ]);
                  setPacks('');
                  setLoose('');
                  setCost('');
                  setNote('');
                }, `${kind === 'in' ? 'Erbij' : 'Eraf'}: ${describeQuantity(product, total)} ${product.name}`)
              }>
              Opslaan
            </button>
          </div>
        </div>
        {total !== null && product ? <p className="dim small">= {describeQuantity(product, total)}</p> : null}
        <Feedback message={message} />
      </div>
    </>
  );
}

function CountForm({
  group,
  products,
  tellingen,
  onChanged,
}: {
  group: WebGroup;
  products: StockProduct[];
  tellingen: ReturnType<typeof tellingenOf>;
  onChanged: (done: string) => Promise<void>;
}) {
  const { busy, message, run } = useAction(onChanged);
  const [when, setWhen] = useState(nowValue);
  const [fields, setFields] = useState<Record<string, { packs: string; loose: string }>>({});
  const previous = tellingen.length > 0 ? tellingen[tellingen.length - 1] : null;
  const filled = products.filter((product) => {
    const field = fields[product.id];
    return field && (field.packs.trim() !== '' || field.loose.trim() !== '');
  });
  const totals = filled.map((product) => totalOf(product, fields[product.id].packs, fields[product.id].loose));
  const valid = filled.length > 0 && totals.every((total) => total !== null) && when !== '';

  if (products.length === 0) return null;
  const set = (id: string, key: 'packs' | 'loose', value: string) =>
    setFields((before) => ({ ...before, [id]: { ...(before[id] ?? { packs: '', loose: '' }), [key]: value } }));

  return (
    <>
      <h3>Telling invoeren</h3>
      <div className="card">
        <p className="dim small">
          Wat er stond op het moment van tellen, koelkast en opslag samen. Een product dat je leeg laat, is niet geteld.
        </p>
        <div className="tools">
          <div className="shrink">
            <label className="small dim">Moment van tellen</label>
            <input className="cell" type="datetime-local" value={when} onChange={(event) => setWhen(event.target.value)} />
          </div>
        </div>
        <div className="tablewrap">
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th>Verpakkingen</th>
                <th>Losse</th>
                <th className="num">Totaal</th>
                <th className="num">Vorige telling</th>
              </tr>
            </thead>
            <tbody>
              {products.map((product) => {
                const field = fields[product.id] ?? { packs: '', loose: '' };
                const empty = field.packs.trim() === '' && field.loose.trim() === '';
                const total = empty ? null : totalOf(product, field.packs, field.loose);
                const before = previous?.rows.get(product.id)?.quantity;
                return (
                  <tr key={product.id}>
                    <td>
                      {product.name} <span className="dim small">({ledgerLabel(product.ledger)})</span>
                    </td>
                    <td>
                      {product.packSize && product.packName ? (
                        <input
                          className="cell price"
                          inputMode="decimal"
                          aria-label={`${product.name}: ${product.packName}`}
                          value={field.packs}
                          onChange={(event) => set(product.id, 'packs', event.target.value)}
                        />
                      ) : (
                        <span className="dim">–</span>
                      )}{' '}
                      <span className="dim small">{product.packName ?? ''}</span>
                    </td>
                    <td>
                      <input
                        className="cell price"
                        inputMode="decimal"
                        aria-label={`${product.name}: losse ${product.unit}`}
                        value={field.loose}
                        onChange={(event) => set(product.id, 'loose', event.target.value)}
                      />{' '}
                      <span className="dim small">{product.unit}</span>
                    </td>
                    <td className={`num ${!empty && total === null ? 'alert' : ''}`}>
                      {empty ? '' : total === null ? 'geen getal' : formatQuantity(total)}
                    </td>
                    <td className="num dim">{before === undefined ? '–' : formatQuantity(before)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="gapTop">
          <button
            className="btn primary"
            disabled={!valid || busy}
            onClick={() =>
              void run(async () => {
                const countId = newStockId();
                const at = new Date(when).getTime();
                await stockAdd(
                  group.id,
                  filled.map((product, index) =>
                    webMove({
                      kind: 'count',
                      productId: product.id,
                      quantity: totals[index] ?? 0,
                      costCents: null,
                      countId,
                      voids: null,
                      note: null,
                      at,
                    })
                  )
                );
                setFields({});
              }, `Telling opgeslagen (${filled.length} ${filled.length === 1 ? 'product' : 'producten'})`)
            }>
            Telling opslaan ({filled.length} van {products.length})
          </button>{' '}
          <Feedback message={message} />
        </p>
      </div>
    </>
  );
}

function Products({
  group,
  products,
  onChanged,
}: {
  group: WebGroup;
  products: StockProduct[];
  onChanged: (done: string) => Promise<void>;
}) {
  const { busy, message, run } = useAction(onChanged);
  const [editing, setEditing] = useState<string>('');
  const current = products.find((product) => product.id === editing) ?? null;
  const [name, setName] = useState('');
  const [ledger, setLedger] = useState<StockLedger>('bier');
  const [unit, setUnit] = useState('');
  const [packName, setPackName] = useState('');
  const [packSize, setPackSize] = useState('');
  const [halves, setHalves] = useState(false);

  useEffect(() => {
    setName(current?.name ?? '');
    setLedger(current?.ledger ?? 'bier');
    setUnit(current?.unit ?? '');
    setPackName(current?.packName ?? '');
    setPackSize(current?.packSize ? formatQuantity(current.packSize) : '');
    setHalves(current?.halves ?? false);
  }, [current]);

  const size = packSize.trim() === '' ? null : parseQuantity(packSize);
  const valid =
    name.trim() !== '' &&
    unit.trim() !== '' &&
    (packName.trim() === '') === (packSize.trim() === '') &&
    (packSize.trim() === '' || (size !== null && size > 0));

  const save = () => {
    const next: Record<string, unknown> = {
      name: name.trim(),
      ledger,
      unit: unit.trim(),
      pack_name: packName.trim() || null,
      pack_size: packName.trim() ? size : null,
      halves: Boolean(packName.trim()) && halves,
    };
    // Bij aanpassen alleen wat anders is: per veld, zoals de server samenvoegt (031).
    if (current) {
      const before: Record<string, unknown> = {
        name: current.name,
        ledger: current.ledger,
        unit: current.unit,
        pack_name: current.packName,
        pack_size: current.packSize,
        halves: current.halves,
      };
      for (const key of Object.keys(next)) if (next[key] === before[key]) delete next[key];
    } else {
      next.sort = products.length;
    }
    void run(async () => {
      await stockSaveProduct(group.id, current?.id ?? newStockId(), next);
      if (!current) setEditing('');
      setName('');
    }, current ? `${name.trim()} aangepast` : `${name.trim()} toegevoegd`);
  };

  const sorted = sortProducts(products);
  return (
    <>
      <h3>Producten</h3>
      <div className="tablewrap">
        <table>
          <thead>
            <tr>
              <th>Product</th>
              <th>Kolom</th>
              <th>Eenheid</th>
              <th>Verpakking</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {sorted.map((product) => (
              <tr key={product.id} className={product.removedAt ? 'dim' : ''}>
                <td>{product.name}</td>
                <td>{ledgerLabel(product.ledger)}</td>
                <td>{product.unit}</td>
                <td>
                  {product.packName && product.packSize
                    ? `${product.packName} = ${formatQuantity(product.packSize)}${product.halves ? ', in halven' : ''}`
                    : '–'}
                </td>
                <td className="actions">
                  {product.removedAt ? (
                    <button
                      className="btn small"
                      disabled={busy}
                      onClick={() => void run(() => stockSaveProduct(group.id, product.id, { removed: false }).then(() => {}), `${product.name} teruggezet`)}>
                      Terugzetten
                    </button>
                  ) : (
                    <>
                      <button className="btn small" onClick={() => setEditing(product.id)}>
                        Aanpassen
                      </button>
                      <button
                        className="btn small"
                        disabled={busy}
                        onClick={() => void run(() => stockSaveProduct(group.id, product.id, { removed: true }).then(() => {}), `${product.name} weggehaald`)}>
                        Weghalen
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="card gapTop">
        <p>
          <b>{current ? `${current.name} aanpassen` : 'Nieuw product'}</b>
          {current ? (
            <>
              {' '}
              <button className="link" onClick={() => setEditing('')}>
                (of een nieuw product)
              </button>
            </>
          ) : null}
        </p>
        <div className="tools">
          <div>
            <label className="small dim">Naam</label>
            <input className="cell" value={name} maxLength={60} onChange={(event) => setName(event.target.value)} />
          </div>
          <div>
            <label className="small dim">Kolom</label>
            <select className="cell" value={ledger} onChange={(event) => setLedger(event.target.value as StockLedger)}>
              {STOCK_LEDGERS.map((option) => (
                <option key={option} value={option}>
                  {ledgerLabel(option)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="small dim">Eén streepje is (meervoud)</label>
            <input className="cell" value={unit} maxLength={20} placeholder="glazen" onChange={(event) => setUnit(event.target.value)} />
          </div>
          <div>
            <label className="small dim">Verpakking (mag leeg)</label>
            <input className="cell" value={packName} maxLength={20} placeholder="fust" onChange={(event) => setPackName(event.target.value)} />
          </div>
          <div className="narrow">
            <label className="small dim">Aantal erin</label>
            <input className="cell price" inputMode="decimal" value={packSize} onChange={(event) => setPackSize(event.target.value)} />
          </div>
          <div className="shrink">
            <label className="small dim">
              <input type="checkbox" checked={halves} onChange={(event) => setHalves(event.target.checked)} /> in halven
            </label>
          </div>
          <div className="shrink">
            <button className="btn primary" disabled={!valid || busy} onClick={save}>
              Opslaan
            </button>
          </div>
        </div>
        <p className="dim small">
          Bij een fust of een fles fris is het aantal een schatting: zet wat er in de praktijk uit komt.
        </p>
        <Feedback message={message} />
      </div>
    </>
  );
}

/** Alle regels, nieuwste eerst, met wegstrepen voor wie mag invoeren. */
function Moves({
  group,
  data,
  mayEdit,
  onChanged,
}: {
  group: WebGroup;
  data: StockData;
  mayEdit: boolean;
  onChanged: (done: string) => Promise<void>;
}) {
  const { busy, message, run } = useAction(onChanged);
  const productName = (id: string | null) => data.products.find((product) => product.id === id)?.name ?? '';
  const shown = [...data.moves].filter((move) => move.kind !== 'void').reverse().slice(0, 300);
  if (shown.length === 0) return null;

  const strike = (move: StockMove) =>
    void run(
      () =>
        stockAdd(group.id, [
          webMove({ kind: 'void', productId: null, quantity: null, costCents: null, countId: null, voids: move.id, note: null, at: Date.now() }),
        ]),
      'Weggestreept'
    );

  const kindLabel = { count: 'Telling', in: 'Erbij', out: 'Eraf', void: '' } as const;
  return (
    <>
      <h3>Logboek</h3>
      <Feedback message={message} />
      <div className="tablewrap">
        <table>
          <thead>
            <tr>
              <th>Moment</th>
              <th>Soort</th>
              <th>Product</th>
              <th className="num">Aantal</th>
              <th className="num">Kostte</th>
              <th>Opmerking</th>
              <th>Door</th>
              {mayEdit ? <th /> : null}
            </tr>
          </thead>
          <tbody>
            {shown.map((move) => {
              const struck = voidOf(data.moves, move.id);
              return (
                <tr key={move.id} className={struck ? 'dim' : ''}>
                  <td>{formatDateTime(move.at)}</td>
                  <td>{kindLabel[move.kind]}</td>
                  <td style={struck ? { textDecoration: 'line-through' } : undefined}>{productName(move.productId)}</td>
                  <td className="num">{qty(move.quantity)}</td>
                  <td className="num">{move.costCents === null ? '' : formatCents(move.costCents)}</td>
                  <td>{[move.note, struck ? `weggestreept${struck.who ? ` door ${struck.who}` : ''}` : null].filter(Boolean).join(' · ')}</td>
                  <td>{move.who ?? (move.source === 'web' ? 'web' : '')}</td>
                  {mayEdit ? (
                    <td>
                      {struck ? null : (
                        <button className="btn small" disabled={busy} onClick={() => strike(move)}>
                          Wegstrepen
                        </button>
                      )}
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
