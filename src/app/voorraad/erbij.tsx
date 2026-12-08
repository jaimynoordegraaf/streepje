import { Stack, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';

import { withBeheer } from '@/components/beheer-gate';
import { MoveModal, StockStatus } from '@/components/stock-ui';
import { Text } from '@/components/text';
import { BottomBar, Button, Card, EmptyState, Screen, SectionTitle } from '@/components/ui';
import { formatDateTime } from '@/lib/csv';
import { formatCents } from '@/lib/money';
import { describeQuantity, sortProducts, voidOf, type StockMove } from '@/lib/stock';
import { addStockMoves, useStock } from '@/lib/use-stock';
import { space, useTheme } from '@/theme';

/** Twaalf uur 's middags, zoveel dagen geleden. */
function middayDaysAgo(days: number): number {
  const date = new Date();
  date.setDate(date.getDate() - days);
  date.setHours(12, 0, 0, 0);
  return date.getTime();
}

/** Zoveel regels staan er onder elkaar; ouder staat in de export op het web. */
const SHOWN = 100;

/**
 * Erbij (inkoop) en eraf (kapot, over de datum, weggegeven), en daaronder wat
 * er eerder is ingevoerd, nieuwste eerst.
 *
 * Een fout wordt niet aangepast maar weggestreept: dat is ook een regel, en de
 * oude blijft doorgestreept staan met wie het deed. Zo kan geen toestel een
 * regel van een ander overschrijven (031). Een hele telling wegstrepen kan ook,
 * bij Verbruik tegen gestreept.
 */
function MovesScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { group, stock, products, moves, pendingCount, refreshing, error } = useStock();
  const [kind, setKind] = useState<'in' | 'out' | null>(null);

  const active = useMemo(() => sortProducts(products.filter((product) => product.removedAt === null)), [products]);
  const listed = useMemo(
    () => moves.filter((move) => move.kind === 'in' || move.kind === 'out').reverse().slice(0, SHOWN),
    [moves]
  );

  if (!group) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Erbij of eraf' }} />
        <EmptyState title="Dit toestel zit in geen groep" hint="De voorraad hoort bij de groep." />
      </Screen>
    );
  }

  const strike = (move: StockMove, label: string) =>
    Alert.alert('Wegstrepen?', `${label}\n\nDe regel telt dan niet meer mee, maar blijft doorgestreept zichtbaar.`, [
      { text: 'Annuleren', style: 'cancel' },
      {
        text: 'Wegstrepen',
        style: 'destructive',
        onPress: () =>
          addStockMoves([
            { kind: 'void', productId: null, quantity: null, costCents: null, countId: null, voids: move.id, note: null, at: Date.now() },
          ]),
      },
    ]);

  return (
    <Screen
      footer={
        active.length > 0 ? (
          <BottomBar>
            <Button title="Erbij" onPress={() => setKind('in')} style={{ flex: 1 }} />
            <Button title="Eraf" variant="secondary" onPress={() => setKind('out')} style={{ flex: 1 }} />
          </BottomBar>
        ) : undefined
      }>
      <Stack.Screen options={{ title: 'Erbij of eraf' }} />
      <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.lg }}>
        <StockStatus pendingCount={pendingCount} error={error} refreshing={refreshing} fetchedAt={stock?.fetchedAt ?? null} />
        <Text style={{ color: theme.textDim, fontSize: 14, lineHeight: 20 }}>
          Erbij is inkoop; met wat het kostte rekent de app ook de marge uit. Eraf is wat weg is zonder dat iemand het
          dronk, zoals een gevallen krat of iets over de datum. Zo blijft in het verschil alleen over wat niemand kan
          verklaren.
        </Text>
        {stock && active.length === 0 ? (
          <EmptyState title="Nog geen producten" hint="Zet eerst neer wat je wilt tellen.">
            <Button title="Naar Producten" onPress={() => router.replace('/voorraad/producten')} />
          </EmptyState>
        ) : null}
        {listed.length > 0 ? (
          <View>
            <SectionTitle>Ingevoerd</SectionTitle>
            <Card style={{ paddingVertical: 0 }}>
              {listed.map((move, index) => {
                const product = products.find((candidate) => candidate.id === move.productId);
                const struck = voidOf(moves, move.id);
                const label = `${move.kind === 'in' ? '+' : '−'} ${product ? describeQuantity(product, move.quantity ?? 0) : move.quantity} ${product?.name ?? ''}`;
                const details = [
                  formatDateTime(move.at),
                  move.who ?? (move.source === 'web' ? 'web' : null),
                  move.costCents !== null ? formatCents(move.costCents) : null,
                  move.note,
                  move.pending ? 'nog te versturen' : null,
                  struck ? `weggestreept${struck.who ? ` door ${struck.who}` : ''}` : null,
                ].filter(Boolean);
                return (
                  <View
                    key={move.id}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: space.md,
                      paddingVertical: space.md,
                      borderTopWidth: index === 0 ? 0 : 1,
                      borderTopColor: theme.border,
                    }}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text
                        style={{
                          color: struck ? theme.textDim : theme.text,
                          fontSize: 15,
                          fontWeight: '600',
                          textDecorationLine: struck ? 'line-through' : 'none',
                        }}>
                        {label}
                      </Text>
                      <Text style={{ color: theme.textDim, fontSize: 12, lineHeight: 17 }}>{details.join(' · ')}</Text>
                    </View>
                    {struck ? null : (
                      <Pressable onPress={() => strike(move, label)} hitSlop={8}>
                        <Text style={{ color: theme.link, fontSize: 13, fontWeight: '600' }}>Wegstrepen</Text>
                      </Pressable>
                    )}
                  </View>
                );
              })}
            </Card>
          </View>
        ) : stock && active.length > 0 ? (
          <EmptyState title="Nog niets ingevoerd" hint="Zet hier de inkoop neer, met de bon erbij als je die hebt." />
        ) : null}
      </ScrollView>
      <MoveModal
        kind={kind}
        products={active}
        onCancel={() => setKind(null)}
        onSubmit={(draft) => {
          addStockMoves([
            {
              kind: kind ?? 'in',
              productId: draft.productId,
              quantity: draft.quantity,
              costCents: draft.costCents,
              countId: null,
              voids: null,
              note: draft.note,
              // Een eerdere dag: op het midden van die dag, dan valt hij niet op een
              // telling van die avond.
              at: draft.daysAgo === 0 ? Date.now() : middayDaysAgo(draft.daysAgo),
            },
          ]);
          setKind(null);
        }}
      />
    </Screen>
  );
}

export default withBeheer(MovesScreen);
