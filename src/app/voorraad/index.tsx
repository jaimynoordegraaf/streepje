import { Stack, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';

import { withBeheer } from '@/components/beheer-gate';
import { Chip, moneyOrDash, StockStatus } from '@/components/stock-ui';
import { Text } from '@/components/text';
import { BottomBar, Button, Card, EmptyState, Screen, SectionTitle } from '@/components/ui';
import { formatDate, formatDateTime } from '@/lib/csv';
import { describeError } from '@/lib/errors';
import { exportStockCsv } from '@/lib/export';
import { formatCents } from '@/lib/money';
import { timeAgo } from '@/lib/share-status';
import {
  computePeriod,
  formatQuantity,
  overviewFor,
  periodsOf,
  type ColumnResult,
  type Telling,
} from '@/lib/stock';
import { addStockMoves, useStock } from '@/lib/use-stock';
import { brand, radius, space, useTheme } from '@/theme';

const shortDate = (at: number) =>
  new Date(at).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * Verbruik tegen gestreept: per periode tussen twee tellingen, per kolom van de
 * penningmeester, wat er op is tegenover wat er gestreept is. Met het verschil in
 * euro's, de marge als de inkoopprijs bekend is, en de export voor de
 * penningmeester. Onderaan de tellingen zelf, om een dubbele of foute weg te
 * strepen.
 */
function OverviewScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { group, stock, products, moves, tellingen, pendingCount, refreshing, error } = useStock();
  const periods = useMemo(() => periodsOf(tellingen), [tellingen]);
  const [chosen, setChosen] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const period = periods[Math.min(chosen, periods.length - 1)];
  const result = useMemo(
    () =>
      period
        ? computePeriod(products, moves, period.from, period.to, overviewFor(stock?.overview ?? undefined, period.from.at, period.to.at))
        : null,
    [period, products, moves, stock?.overview]
  );

  if (!group) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Verbruik' }} />
        <EmptyState title="Dit toestel zit in geen groep" hint="De voorraad hoort bij de groep." />
      </Screen>
    );
  }

  const runExport = async () => {
    if (!result || busy) return;
    setBusy(true);
    try {
      await exportStockCsv(group.name, result);
    } catch (failure) {
      Alert.alert('Exporteren mislukt', describeError(failure));
    } finally {
      setBusy(false);
    }
  };

  const strikeTelling = (telling: Telling) =>
    Alert.alert(
      'Telling wegstrepen?',
      `De telling van ${formatDateTime(telling.at)} telt dan niet meer mee. Hij blijft in het logboek van de server staan.`,
      [
        { text: 'Annuleren', style: 'cancel' },
        {
          text: 'Wegstrepen',
          style: 'destructive',
          onPress: () =>
            addStockMoves(
              [...telling.rows.values()].map((row) => ({
                kind: 'void' as const,
                productId: null,
                quantity: null,
                costCents: null,
                countId: null,
                voids: row.moveId,
                note: null,
                at: Date.now(),
              }))
            ),
        },
      ]
    );

  const columnCard = (column: ColumnResult) => {
    const expanded = open === column.ledger;
    let status: { text: string; color: string };
    if (column.products.length === 0) status = { text: 'geen product', color: theme.textDim };
    else if (!column.complete) status = { text: 'niet alles geteld', color: theme.textDim };
    else if (column.diff === null) status = { text: 'streepjes nog niet opgehaald', color: theme.textDim };
    else if (column.diff > 0)
      status = {
        text: `${formatQuantity(column.diff)} niet gestreept${column.diffCents !== null ? ` · ${formatCents(column.diffCents)}` : ''}`,
        color: theme.danger,
      };
    else if (column.diff < 0) status = { text: `${formatQuantity(-column.diff)} meer gestreept dan op`, color: theme.link };
    else status = { text: 'klopt precies', color: theme.textDim };

    const max = Math.max(column.used, column.striped ?? 0, 1);
    const matched = Math.min(column.used, column.striped ?? 0);
    return (
      <Pressable
        key={column.ledger}
        onPress={() => setOpen(expanded ? null : column.ledger)}
        style={{
          backgroundColor: theme.card,
          borderWidth: 1,
          borderColor: theme.border,
          borderRadius: radius.lg,
          padding: space.md,
          gap: space.xs,
        }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.sm }}>
          <Text style={{ color: theme.text, fontSize: 16, fontWeight: '700' }}>{column.label}</Text>
          <Text style={{ color: status.color, fontSize: 13, fontWeight: '700', flexShrink: 1, textAlign: 'right' }}>
            {status.text}
          </Text>
        </View>
        {column.complete && column.striped !== null ? (
          <View style={{ height: 8, borderRadius: 4, backgroundColor: theme.chip, flexDirection: 'row', overflow: 'hidden' }}>
            <View style={{ width: `${(matched / max) * 100}%`, backgroundColor: brand.blueTint }} />
            <View style={{ width: `${(Math.abs(column.used - column.striped) / max) * 100}%`, backgroundColor: theme.highlight }} />
          </View>
        ) : null}
        <Text style={{ color: theme.textDim, fontSize: 13 }}>
          {[
            column.complete ? `op: ${formatQuantity(column.used)}` : null,
            column.striped !== null ? `gestreept: ${column.striped}` : null,
            column.missing.length > 0 ? `niet geteld: ${column.missing.join(', ')}` : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </Text>
        {expanded && column.products.length > 0 ? (
          <View style={{ borderTopWidth: 1, borderTopColor: theme.border, paddingTop: space.sm, marginTop: space.xs, gap: 6 }}>
            {column.products.map((entry) => (
              <View key={entry.product.id} style={{ gap: 1 }}>
                <Text style={{ color: theme.text, fontSize: 13, fontWeight: '600' }}>
                  {`${entry.product.name} (${entry.product.unit})`}
                </Text>
                <Text style={{ color: theme.textDim, fontSize: 12 }}>
                  {entry.used === null
                    ? `niet geteld ${entry.begin === null ? 'aan het begin' : 'aan het eind'}`
                    : `${formatQuantity(entry.begin ?? 0)} + ${formatQuantity(entry.in)}${entry.out ? ` − ${formatQuantity(entry.out)}` : ''} − ${formatQuantity(entry.end ?? 0)} = ${formatQuantity(entry.used)} op${
                        entry.unitCostCents !== null ? ` · inkoop ${formatCents(entry.unitCostCents)} per eenheid` : ''
                      }`}
                </Text>
              </View>
            ))}
            {column.striped ? (
              <Text style={{ color: theme.textDim, fontSize: 12 }}>
                {`Turfprijs gemiddeld ${formatCents((column.stripedCents ?? 0) / column.striped)}${
                  column.marginCents !== null ? ` · marge ${formatCents(column.marginCents)}` : ''
                }`}
              </Text>
            ) : null}
          </View>
        ) : null}
      </Pressable>
    );
  };

  return (
    <Screen
      footer={
        result ? (
          <BottomBar>
            <Button title={busy ? 'Bezig…' : 'Exporteren'} variant="secondary" disabled={busy} onPress={() => void runExport()} style={{ flex: 1 }} />
            <Button title="Tellen" onPress={() => router.push('/voorraad/tellen')} style={{ flex: 1 }} />
          </BottomBar>
        ) : undefined
      }>
      <Stack.Screen options={{ title: 'Verbruik' }} />
      <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.md }}>
        <StockStatus pendingCount={pendingCount} error={error} refreshing={refreshing} fetchedAt={stock?.fetchedAt ?? null} />

        {!stock && !error ? <Text style={{ color: theme.textDim }}>Ophalen…</Text> : null}
        {stock && periods.length === 0 ? (
          <EmptyState
            title={tellingen.length === 0 ? 'Nog niet geteld' : 'Nog één telling nodig'}
            hint="Het verbruik loopt van telling tot telling. Tel nu, en tel weer aan het eind van het tertaal; daarna staat hier wat er op is tegenover wat er gestreept is.">
            <Button title="Tellen" onPress={() => router.push('/voorraad/tellen')} />
          </EmptyState>
        ) : null}

        {periods.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
            {periods.map((entry, index) => (
              <Chip
                key={`${entry.from.id}-${entry.to.id}`}
                label={`${shortDate(entry.from.at)} → ${shortDate(entry.to.at)}`}
                selected={index === Math.min(chosen, periods.length - 1)}
                onPress={() => setChosen(index)}
              />
            ))}
          </ScrollView>
        ) : null}

        {result ? (
          <>
            <Card style={{ backgroundColor: theme.highlight, borderColor: theme.highlight, gap: space.xs }}>
              <Text style={{ color: theme.onHighlight, fontSize: 20, fontWeight: '800' }}>
                {result.hasStripes ? `${formatCents(result.missingCents)} niet gestreept` : 'Streepjes nog niet opgehaald'}
              </Text>
              <Text style={{ color: theme.onHighlight, fontSize: 13, lineHeight: 18 }}>
                {result.hasStripes
                  ? `Tegen de gemiddelde turfprijs. Uit: ${result.lists.map((list) => list.name).join(', ') || 'geen lijsten'}.`
                  : 'Daarvoor is verbinding nodig: de server telt de streepjes van alle lijsten van de groep.'}
              </Text>
              {result.hasStripes ? (
                <Text style={{ color: theme.onHighlight, fontSize: 13, lineHeight: 18, fontWeight: '600' }}>
                  {result.marginCents !== null
                    ? `Marge ${formatCents(result.marginCents)}: gestreept ${formatCents(result.revenueCents)}, inkoop ${moneyOrDash(result.costCents)}.`
                    : 'Marge: vul bij Erbij in wat de inkoop kostte.'}
                </Text>
              ) : null}
              {stock?.overviewAt ? (
                <Text style={{ color: theme.onHighlight, fontSize: 12 }}>{`Streepjes van ${timeAgo(stock.overviewAt, Date.now())}`}</Text>
              ) : null}
            </Card>
            {result.columns.map(columnCard)}
            <Text style={{ color: theme.textDim, fontSize: 12, lineHeight: 17 }}>
              Tik op een kolom voor de som per product: begin + erbij − eraf − eind. Rood is op en niet gestreept; blauw
              betekent meer gestreept dan op, meestal een telfout of inkoop die niet is ingevoerd.
            </Text>
          </>
        ) : null}

        {tellingen.length > 0 ? (
          <View style={{ marginTop: space.md }}>
            <SectionTitle>Tellingen</SectionTitle>
            <Card style={{ paddingVertical: 0 }}>
              {[...tellingen].reverse().map((telling, index) => (
                <View
                  key={telling.id}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: space.md,
                    paddingVertical: space.md,
                    borderTopWidth: index === 0 ? 0 : 1,
                    borderTopColor: theme.border,
                  }}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ color: theme.text, fontSize: 15, fontWeight: '600' }}>{formatDateTime(telling.at)}</Text>
                    <Text style={{ color: theme.textDim, fontSize: 12 }}>
                      {[
                        `${telling.rows.size} ${telling.rows.size === 1 ? 'product' : 'producten'}`,
                        telling.who,
                        telling.pending ? 'nog te versturen' : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </View>
                  <Pressable onPress={() => strikeTelling(telling)} hitSlop={8}>
                    <Text style={{ color: theme.link, fontSize: 13, fontWeight: '600' }}>Wegstrepen</Text>
                  </Pressable>
                </View>
              ))}
            </Card>
            <Text style={{ color: theme.textDim, fontSize: 12, marginTop: space.xs }}>
              {`Sinds ${formatDate(tellingen[tellingen.length - 1].at)} is er niet meer geteld.`}
            </Text>
          </View>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

export default withBeheer(OverviewScreen);
