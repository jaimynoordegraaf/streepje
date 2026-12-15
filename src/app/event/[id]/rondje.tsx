import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Animated, Easing, FlatList, Platform, Vibration, View } from 'react-native';

import { BellIcon } from '@/components/bell';
import { MinusIcon, PlusIcon } from '@/components/icons';
import { Pill } from '@/components/order-picker';
import { Text } from '@/components/text';
import {
  BottomBar,
  Button,
  Card,
  EmptyState,
  Screen,
  SectionTitle,
  StepButton,
} from '@/components/ui';
import { formatCents } from '@/lib/money';
import { useEvent, useHideAmounts, useStore } from '@/lib/store';
import { activeMenu } from '@/lib/totals';
import { useListOrder } from '@/lib/use-list-order';
import { space, useTheme } from '@/theme';

/** Wat er na het luiden van de bel op het scherm blijft staan. */
type Rung = {
  giver: string;
  /** "4× Bier, 2× Fris", al uitgeschreven. */
  what: string;
  cents: number;
};

/**
 * De bel zelf: een grote bel die een paar keer heen en weer zwaait.
 *
 * Met de Animated van React Native en niet met een bibliotheek, zodat dit over
 * de lucht kan. Geluid kan dat niet (daar is een native bibliotheek voor nodig),
 * dus dat komt met een volgende winkelversie.
 */
function SwingingBell({ color }: { color: string }) {
  const swing = useRef(new Animated.Value(0)).current;
  const size = 150;

  useEffect(() => {
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(swing, { toValue: 1, duration: 180, easing: Easing.out(Easing.quad), useNativeDriver: Platform.OS !== 'web' }),
        Animated.timing(swing, { toValue: -1, duration: 360, easing: Easing.inOut(Easing.quad), useNativeDriver: Platform.OS !== 'web' }),
        Animated.timing(swing, { toValue: 0, duration: 180, easing: Easing.in(Easing.quad), useNativeDriver: Platform.OS !== 'web' }),
      ]),
      { iterations: 5 }
    );
    animation.start();
    return () => animation.stop();
  }, [swing]);

  const rotate = swing.interpolate({ inputRange: [-1, 1], outputRange: ['-22deg', '22deg'] });

  return (
    // Draaien om de bovenkant van de bel in plaats van om het midden: eerst
    // omhoog, dan draaien, dan weer terug.
    <Animated.View
      style={{ transform: [{ translateY: -size / 2 }, { rotate }, { translateY: size / 2 }] }}>
      <BellIcon size={size} color={color} />
    </Animated.View>
  );
}

/**
 * Een rondje geven: iemand geeft, de anderen drinken, de gever betaalt.
 *
 * Alles komt op de rekening van de gever. Eerst kies je wie geeft, dan per
 * drankje hoeveel, met de min en de plus zoals op het scherm van een
 * persoon. Namen van wie er iets krijgt tik je niet aan: aan de bar houdt dat
 * alleen op, en het geld volgt toch de gever. Elke regel onthoudt bij welk
 * rondje hij hoort (zie `addRound` in store.ts), zodat het logboek er één
 * regel van kan maken.
 *
 * Wat dit niet doet is een rondje terugdraaien. Corrigeren gaat zoals overal:
 * per drankje, op het scherm van de gever, met de correctiecode.
 */
export default function RondjeScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const event = useEvent(id);
  const addRound = useStore((state) => state.addRound);
  const hideAmounts = useHideAmounts();
  // Dezelfde volgorde als de lijst waar je vandaan komt.
  const people = useListOrder(event, false);

  const [giverId, setGiverId] = useState<string | null>(null);
  /** Per drankje hoeveel: itemId -> aantal. */
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [rung, setRung] = useState<Rung | null>(null);

  if (!event) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Rondje' }} />
        <EmptyState title="Dit evenement bestaat niet meer" />
      </Screen>
    );
  }

  // The Rondje button is disabled on a closed event; this covers arriving anyway.
  if (event.closed) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Rondje' }} />
        <EmptyState title="Dit evenement is afgesloten" hint="Er kan niet meer geturfd worden." />
      </Screen>
    );
  }

  const menu = activeMenu(event);
  const giver = people.find((person) => person.id === giverId) ?? null;

  const chosen = menu
    .map((item) => ({ item, quantity: counts[item.id] ?? 0 }))
    .filter((line) => line.quantity > 0);
  const total = chosen.reduce((sum, line) => sum + line.quantity, 0);
  const cents = chosen.reduce((sum, line) => sum + line.quantity * line.item.priceCents, 0);
  /** "4× Bier, 2× Fris", in de volgorde van het menu. */
  const what = chosen.map((line) => `${line.quantity}× ${line.item.name}`).join(', ');
  const ready = giver !== null && total > 0;
  const step = (itemId: string, by: number) =>
    setCounts((current) => ({ ...current, [itemId]: Math.max(0, (current[itemId] ?? 0) + by) }));

  const ring = () => {
    if (!giver) return;
    const summary: Rung = { giver: giver.name, what, cents };
    const booked = addRound(
      id,
      giver.id,
      chosen.map((line) => ({ itemId: line.item.id, quantity: line.quantity }))
    );
    if (booked === null) return;
    // Trillen op een telefoon; een iPad heeft geen trilmotor en doet er niets
    // mee. Mislukt het, dan is de bel nog steeds geluid-loos geluid genoeg.
    try {
      Vibration.vibrate([0, 250, 120, 250]);
    } catch {
      // geen trilmotor
    }
    setRung(summary);
  };

  const confirm = () => {
    if (!giver || !ready) return;
    // Een gast die vanavond afrekent en zelf een rondje geeft, betaalt het ook
    // vanavond: het komt niet op de factuur.
    const settlesTonight = event.kind === 'event' && giver.billing === 'tonight';
    Alert.alert(
      `Rondje van ${giver.name}?`,
      `${what}.` +
        (hideAmounts
          ? ` Alles komt op de rekening van ${giver.name}.`
          : ` ${formatCents(cents)} komt op de rekening van ${giver.name}.`) +
        (settlesTonight ? ` ${giver.name} rekent vanavond af, dus dat betaalt hij zelf vanavond.` : ''),
      [
        { text: 'Annuleren', style: 'cancel' },
        { text: 'Luid de bel', onPress: ring },
      ]
    );
  };

  if (rung) {
    return (
      <Screen
        footer={
          <BottomBar>
            <Button
              title="Klaar"
              onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
              style={{ flex: 1 }}
            />
          </BottomBar>
        }>
        <Stack.Screen options={{ title: 'Rondje' }} />
        <View
          style={{
            flex: 1,
            alignItems: 'center',
            justifyContent: 'center',
            padding: space.xl,
            gap: space.md,
          }}>
          <SwingingBell color={theme.accent} />
          <Text style={{ color: theme.text, fontSize: 28, fontWeight: '800', textAlign: 'center' }}>
            Rondje van {rung.giver}!
          </Text>
          <Text style={{ color: theme.text, fontSize: 18, fontWeight: '600', textAlign: 'center' }}>
            {rung.what}
          </Text>
          <Text style={{ color: theme.textDim, fontSize: 15, textAlign: 'center', lineHeight: 22 }}>
            {hideAmounts
              ? `Alles op de rekening van ${rung.giver}.`
              : `${formatCents(rung.cents)} op de rekening van ${rung.giver}.`}
          </Text>
        </View>
      </Screen>
    );
  }

  const label = !giver
    ? 'Kies eerst wie geeft'
    : total === 0
      ? 'Kies de drankjes'
      : hideAmounts
        ? `Luid de bel · ${total}×`
        : `Luid de bel · ${total}× · ${formatCents(cents)}`;

  if (people.length === 0) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Rondje' }} />
        <EmptyState
          title="Nog niemand op deze lijst"
          hint="Wie een rondje geeft, staat op de lijst. Zet eerst namen erop, via de lijst zelf.">
          <Button title="Terug naar de lijst" variant="secondary" onPress={() => router.back()} />
        </EmptyState>
      </Screen>
    );
  }

  return (
    <Screen
      footer={
        <BottomBar>
          <Button
            title={label}
            icon={(color, size) => <BellIcon size={size} color={color} />}
            disabled={!ready}
            onPress={confirm}
            style={{ flex: 1 }}
          />
        </BottomBar>
      }>
      <Stack.Screen options={{ title: 'Rondje' }} />

      <FlatList
        data={menu}
        extraData={counts}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ padding: space.lg, gap: space.sm, paddingBottom: space.xxl }}
        ListHeaderComponent={
          <View style={{ gap: space.sm, marginBottom: space.sm }}>
            <SectionTitle>Wie geeft</SectionTitle>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
              {people.map((person) => (
                <Pill
                  key={person.id}
                  label={person.name}
                  active={person.id === giverId}
                  onPress={() => setGiverId(person.id === giverId ? null : person.id)}
                />
              ))}
            </View>
            <View style={{ marginTop: space.md }}>
              <SectionTitle>Wat</SectionTitle>
            </View>
          </View>
        }
        ListEmptyComponent={
          <EmptyState
            title="Nog geen drankjes op deze lijst"
            hint="Een rondje kan pas als er een menu is."
          />
        }
        renderItem={({ item }) => {
          const quantity = counts[item.id] ?? 0;
          return (
            <Card
              style={{
                paddingVertical: space.md,
                borderColor: quantity > 0 ? theme.accent : theme.border,
                borderWidth: quantity > 0 ? 2 : 1,
              }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: theme.text, fontSize: 16, fontWeight: '600' }}>
                    {item.name}
                  </Text>
                  {hideAmounts ? null : (
                    <Text style={{ color: theme.textDim, fontSize: 13, marginTop: 2 }}>
                      {formatCents(item.priceCents)}
                    </Text>
                  )}
                </View>
                <StepButton
                  icon={(color, size) => <MinusIcon size={size} color={color} />}
                  label={`${item.name} min één`}
                  onPress={() => step(item.id, -1)}
                  disabled={quantity === 0}
                />
                <Text
                  style={{
                    color: quantity > 0 ? theme.text : theme.textDim,
                    fontSize: 20,
                    fontWeight: '700',
                    minWidth: 32,
                    textAlign: 'center',
                  }}>
                  {quantity}
                </Text>
                <StepButton
                  icon={(color, size) => <PlusIcon size={size} color={color} />}
                  label={`${item.name} plus één`}
                  tone="accent"
                  onPress={() => step(item.id, 1)}
                />
              </View>
            </Card>
          );
        }}
      />
    </Screen>
  );
}
