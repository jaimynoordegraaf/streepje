import { Stack } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';

import { withBeheer } from '@/components/beheer-gate';
import { whenAlertClosed } from '@/components/modals';
import { ProductModal, StockStatus, type ProductDraft } from '@/components/stock-ui';
import { Text } from '@/components/text';
import { BottomBar, Button, Card, EmptyState, Screen, SectionTitle } from '@/components/ui';
import { describeError } from '@/lib/errors';
import { ledgerLabel } from '@/lib/ledger';
import { formatQuantity, sortProducts, STOCK_LEDGERS, type StockProduct } from '@/lib/stock';
import { newId } from '@/lib/store';
import { saveStockProduct } from '@/lib/sync';
import { useStock } from '@/lib/use-stock';
import { space, useTheme } from '@/theme';

/**
 * De productlijst van de groep: wat er geteld wordt.
 *
 * Eén lijst voor de hele groep, los van de menu's van de lijsten. Elk product
 * hoort bij een kolom van de penningmeester, en daarlangs wordt het met de
 * streepjes vergeleken. Een product weghalen verwijdert niets: oude tellingen
 * blijven kloppen. Aanpassen kan alleen met verbinding (031: per veld).
 */
function ProductsScreen() {
  const theme = useTheme();
  const { group, stock, products, pendingCount, refresh, refreshing, error } = useStock();
  const [editing, setEditing] = useState<StockProduct | 'new' | null>(null);
  const [busy, setBusy] = useState(false);

  if (!group) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Producten' }} />
        <EmptyState title="Dit toestel zit in geen groep" hint="De voorraad hoort bij de groep." />
      </Screen>
    );
  }

  const save = async (draft: ProductDraft) => {
    const current = editing === 'new' ? null : editing;
    const patch: Record<string, unknown> = {
      name: draft.name,
      ledger: draft.ledger,
      unit: draft.unit,
      pack_name: draft.packName,
      pack_size: draft.packSize,
      halves: draft.halves,
    };
    // Bij aanpassen alleen wat echt anders is: zo schrijft dit toestel geen
    // wijziging van het web terug die het zelf niet zag (031, per veld).
    if (current) {
      const before: Record<string, unknown> = {
        name: current.name,
        ledger: current.ledger,
        unit: current.unit,
        pack_name: current.packName,
        pack_size: current.packSize,
        halves: current.halves,
      };
      for (const key of Object.keys(patch)) if (patch[key] === before[key]) delete patch[key];
      if (Object.keys(patch).length === 0) {
        setEditing(null);
        return;
      }
    } else {
      patch.sort = products.length;
    }
    setBusy(true);
    try {
      await saveStockProduct(group.id, current?.id ?? newId(), patch);
      setEditing(null);
      await refresh();
    } catch (failure) {
      Alert.alert('Niet gelukt', `Producten aanpassen kan alleen met verbinding.\n\n${describeError(failure)}`);
    } finally {
      setBusy(false);
    }
  };

  const setRemoved = async (product: StockProduct, removed: boolean) => {
    setBusy(true);
    try {
      await saveStockProduct(group.id, product.id, { removed });
      await refresh();
    } catch (failure) {
      Alert.alert('Niet gelukt', `Dit kan alleen met verbinding.\n\n${describeError(failure)}`);
    } finally {
      setBusy(false);
    }
  };

  const askRemove = (product: StockProduct) =>
    Alert.alert(
      `${product.name} weghalen?`,
      'Hij wordt niet meer geteld. Oude tellingen blijven kloppen, en je kunt hem terugzetten.',
      [
        { text: 'Annuleren', style: 'cancel' },
        { text: 'Weghalen', style: 'destructive', onPress: () => void setRemoved(product, true) },
      ]
    );

  const active = sortProducts(products.filter((product) => product.removedAt === null));
  const removed = sortProducts(products.filter((product) => product.removedAt !== null));

  const row = (product: StockProduct, isRemoved: boolean) => (
    <Pressable
      key={product.id}
      onPress={() => (isRemoved ? void setRemoved(product, false) : setEditing(product))}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingVertical: space.md,
        opacity: pressed ? 0.6 : 1,
      })}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: isRemoved ? theme.textDim : theme.text, fontSize: 16, fontWeight: '600' }}>
          {product.name}
        </Text>
        <Text style={{ color: theme.textDim, fontSize: 13 }}>
          {product.packName && product.packSize
            ? `${product.unit} · ${product.packName} = ${formatQuantity(product.packSize)}${product.halves ? ', in halven' : ''}`
            : product.unit}
        </Text>
      </View>
      <Text style={{ color: isRemoved ? theme.link : theme.textDim, fontSize: isRemoved ? 14 : 20, fontWeight: '600' }}>
        {isRemoved ? 'Terugzetten' : '›'}
      </Text>
    </Pressable>
  );

  return (
    <Screen
      footer={
        <BottomBar>
          <Button title="Product toevoegen" onPress={() => setEditing('new')} disabled={busy} style={{ flex: 1 }} />
        </BottomBar>
      }>
      <Stack.Screen options={{ title: 'Producten' }} />
      <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.lg }}>
        <StockStatus pendingCount={pendingCount} error={error} refreshing={refreshing} fetchedAt={stock?.fetchedAt ?? null} />
        <Text style={{ color: theme.textDim, fontSize: 14, lineHeight: 20 }}>
          Wat de groep telt. Elk product heeft één eenheid: wat één streepje is. De verpakking is er alleen om sneller te
          tellen. Tik op een product om het aan te passen of weg te halen.
        </Text>
        {!stock && !error ? <Text style={{ color: theme.textDim }}>Ophalen…</Text> : null}
        {stock && active.length === 0 ? (
          <EmptyState
            title="Nog geen producten"
            hint="Begin met wat je wilt tellen, bijvoorbeeld het tapbier, de fris en de energiedrank."
          />
        ) : null}
        {STOCK_LEDGERS.map((ledger) => {
          const own = active.filter((product) => product.ledger === ledger);
          if (own.length === 0) return null;
          return (
            <View key={ledger}>
              <SectionTitle>{ledgerLabel(ledger)}</SectionTitle>
              <Card style={{ paddingVertical: 0 }}>{own.map((product) => row(product, false))}</Card>
            </View>
          );
        })}
        {removed.length > 0 ? (
          <View>
            <SectionTitle>Weggehaald</SectionTitle>
            <Card style={{ paddingVertical: 0 }}>{removed.map((product) => row(product, true))}</Card>
          </View>
        ) : null}
      </ScrollView>
      <ProductModal
        visible={editing !== null}
        product={editing === 'new' ? null : editing}
        busy={busy}
        onCancel={() => setEditing(null)}
        onSubmit={(draft) => void save(draft)}
        onRemove={
          editing && editing !== 'new'
            ? () => {
                const product = editing;
                setEditing(null);
                // Het venster eerst dicht: op iOS verschijnt een melding anders soms niet.
                whenAlertClosed(() => askRemove(product));
              }
            : undefined
        }
      />
    </Screen>
  );
}

export default withBeheer(ProductsScreen);
