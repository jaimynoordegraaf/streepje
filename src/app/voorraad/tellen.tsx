import { Stack, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';

import { withBeheer } from '@/components/beheer-gate';
import { CountModal, StockStatus } from '@/components/stock-ui';
import { Text } from '@/components/text';
import { BottomBar, Button, Card, EmptyState, Screen, SectionTitle } from '@/components/ui';
import { ledgerLabel } from '@/lib/ledger';
import { describeQuantity, sortProducts, STOCK_LEDGERS, type StockProduct } from '@/lib/stock';
import { newId } from '@/lib/store';
import { addStockMoves, useStock } from '@/lib/use-stock';
import { radius, space, useTheme } from '@/theme';

/**
 * Een telling: wat er nu staat, per product.
 *
 * Tik een product aan en vul hele verpakkingen en losse in; een product dat je
 * niet telt, laat je leeg. Opslaan bewaart de telling eerst op dit toestel en
 * stuurt hem daarna, ook als de bar-iPad pas later verbinding heeft (use-stock).
 * Alle regels van één telling delen een telling-id en een moment.
 */
function CountScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { group, stock, products, tellingen, pendingCount, refreshing, error } = useStock();
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [open, setOpen] = useState<StockProduct | null>(null);

  const active = useMemo(() => sortProducts(products.filter((product) => product.removedAt === null)), [products]);
  const previous = tellingen.length > 0 ? tellingen[tellingen.length - 1] : null;
  const counted = active.filter((product) => counts[product.id] !== undefined);

  if (!group) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Tellen' }} />
        <EmptyState title="Dit toestel zit in geen groep" hint="De voorraad hoort bij de groep." />
      </Screen>
    );
  }

  const save = () => {
    const countId = newId();
    const at = Date.now();
    addStockMoves(
      counted.map((product) => ({
        kind: 'count' as const,
        productId: product.id,
        quantity: counts[product.id],
        costCents: null,
        countId,
        voids: null,
        note: null,
        at,
      }))
    );
    router.back();
  };

  const askSave = () => {
    const skipped = active.length - counted.length;
    if (skipped === 0) return save();
    Alert.alert(
      skipped === 1 ? '1 product niet geteld' : `${skipped} producten niet geteld`,
      'Voor een product dat niet geteld is, rekent de app geen verbruik uit tot de volgende telling. Toch opslaan?',
      [
        { text: 'Verder tellen', style: 'cancel' },
        { text: 'Opslaan', onPress: save },
      ]
    );
  };

  return (
    <Screen
      footer={
        active.length > 0 ? (
          <BottomBar>
            <Button
              title={`Telling opslaan (${counted.length} van ${active.length})`}
              disabled={counted.length === 0}
              onPress={askSave}
              style={{ flex: 1 }}
            />
          </BottomBar>
        ) : undefined
      }>
      <Stack.Screen options={{ title: 'Tellen' }} />
      <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.lg }}>
        <StockStatus pendingCount={pendingCount} error={error} refreshing={refreshing} fetchedAt={stock?.fetchedAt ?? null} />
        <Card style={{ backgroundColor: theme.highlight, borderColor: theme.highlight, gap: space.xs }}>
          <Text style={{ color: theme.onHighlight, fontWeight: '700', fontSize: 16 }}>Telling van nu</Text>
          <Text style={{ color: theme.onHighlight, fontSize: 13, lineHeight: 18 }}>
            Tel wat er staat, koelkast en opslag samen. Tel aan het eind van een avond, als er niet meer gestreept wordt:
            alles wat vóór dit moment gestreept is, telt mee in de periode die nu eindigt.
          </Text>
        </Card>

        {!stock && !error ? <Text style={{ color: theme.textDim }}>Ophalen…</Text> : null}
        {!stock && error ? (
          <EmptyState title="De producten zijn nog niet opgehaald" hint="Maak één keer verbinding; daarna kan tellen ook zonder." />
        ) : null}
        {stock && active.length === 0 ? (
          <EmptyState title="Nog geen producten" hint="Zet eerst neer wat je wilt tellen.">
            <Button title="Naar Producten" onPress={() => router.replace('/voorraad/producten')} />
          </EmptyState>
        ) : null}

        {STOCK_LEDGERS.map((ledger) => {
          const own = active.filter((product) => product.ledger === ledger);
          if (own.length === 0) return null;
          return (
            <View key={ledger}>
              <SectionTitle>{ledgerLabel(ledger)}</SectionTitle>
              <View style={{ gap: space.sm }}>
                {own.map((product) => {
                  const value = counts[product.id];
                  const before = previous?.rows.get(product.id)?.quantity;
                  return (
                    <Pressable
                      key={product.id}
                      onPress={() => setOpen(product)}
                      style={({ pressed }) => ({
                        backgroundColor: theme.card,
                        borderWidth: value === undefined ? 1 : 2,
                        borderColor: value === undefined ? theme.border : theme.accent,
                        borderRadius: radius.lg,
                        padding: space.md,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: space.md,
                        opacity: pressed ? 0.7 : 1,
                      })}>
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={{ color: theme.text, fontSize: 16, fontWeight: '600' }}>{product.name}</Text>
                        <Text style={{ color: theme.textDim, fontSize: 13 }}>
                          {before === undefined ? 'Nog niet eerder geteld' : `Vorige keer ${describeQuantity(product, before)}`}
                        </Text>
                      </View>
                      <Text
                        style={{
                          color: value === undefined ? theme.link : theme.text,
                          fontSize: 15,
                          fontWeight: '700',
                          textAlign: 'right',
                          maxWidth: '50%',
                        }}>
                        {value === undefined ? 'Tellen' : describeQuantity(product, value)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          );
        })}
      </ScrollView>
      <CountModal
        product={open}
        initial={open ? (counts[open.id] ?? null) : null}
        previous={open ? (previous?.rows.get(open.id)?.quantity ?? null) : null}
        onCancel={() => setOpen(null)}
        onSubmit={(quantity) => {
          if (!open) return;
          const id = open.id;
          setCounts((before) => {
            const next = { ...before };
            if (quantity === null) delete next[id];
            else next[id] = quantity;
            return next;
          });
          setOpen(null);
        }}
      />
    </Screen>
  );
}

export default withBeheer(CountScreen);
