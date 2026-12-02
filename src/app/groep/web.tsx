/**
 * Beheer op het web: welke e-mailadressen op de beheerpagina mogen inloggen.
 *
 * Bedoeld voor wie de app niet gebruikt maar de cijfers wel nodig heeft, zoals
 * de penningmeester. Een groepsbeheerder koppelt hier een adres aan de groep;
 * dat adres logt daarna op de webpagina in met een link per e-mail en ziet de
 * lijsten van de groep: totalen, logboek en de exports. Weghalen of wijzigen kan
 * daar niet, in geen enkel recht. Dat blijft op de telefoon.
 *
 * De app stuurt zelf geen mail. Wie koppelt, laat het de ander weten.
 *
 * Het staat onder Groep en vraagt de groepsbeheercode (zie group-pin.tsx), net
 * als het aanwijzen van groepsbeheerders. De database kijkt zelf of dit toestel
 * groepsbeheerder is (024), dus een aangepaste app komt er niet verder mee.
 */

import { Stack, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, Share, View } from 'react-native';

import { Text } from '@/components/text';
import { Button, Card, EmptyState, Field, Screen, SectionTitle, useBottomInset } from '@/components/ui';
import { describeError } from '@/lib/errors';
import { useStore } from '@/lib/store';
import { isSyncConfigured } from '@/lib/supabase';
import { fetchWebAccess, inviteWebAccess, revokeWebAccess, type WebAccess } from '@/lib/sync';
import {
  WEB_BEHEER_URL,
  accessLabel,
  looksLikeEmail,
  webAccessErrorText,
} from '@/lib/web-beheer';
import { space, useTheme } from '@/theme';

const errorText = (error: unknown) => webAccessErrorText(describeError(error));

export default function WebAccessScreen() {
  const theme = useTheme();
  const group = useStore((state) => state.group);
  const bottomInset = useBottomInset();

  // Null zolang de server niet geantwoord heeft.
  const [items, setItems] = useState<WebAccess[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [failed, setFailed] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!group || !isSyncConfigured) return;
    setLoading(true);
    try {
      setItems(await fetchWebAccess(group.id));
      setFailed(null);
    } catch (error) {
      setFailed(errorText(error));
    } finally {
      setLoading(false);
    }
  }, [group]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  /** Rond een actie af en maak van een mislukking een leesbare melding. */
  const run = async (title: string, action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch (error) {
      Alert.alert(title, errorText(error));
    } finally {
      setBusy(false);
    }
  };

  const link = () => {
    if (!group) return;
    const address = email.trim().toLowerCase();
    if (!looksLikeEmail(address)) {
      Alert.alert('Geen e-mailadres', 'Typ een e-mailadres, bijvoorbeeld naam@voorbeeld.nl.');
      return;
    }
    run('Koppelen mislukt', async () => {
      await inviteWebAccess(group.id, address, 1);
      setEmail('');
      await load();
    });
  };

  const confirmUnlink = (item: WebAccess) => {
    if (!group) return;
    Alert.alert(
      `${item.email} ontkoppelen?`,
      'Dit adres kan daarna niet meer op de beheerpagina kijken. Wie nu is ingelogd, ziet het bij de eerstvolgende keer laden niet meer.',
      [
        { text: 'Annuleren', style: 'cancel' },
        {
          text: 'Ontkoppelen',
          style: 'destructive',
          onPress: () =>
            run('Ontkoppelen mislukt', async () => {
              await revokeWebAccess(group.id, item.email);
              await load();
            }),
        },
      ]
    );
  };

  if (!isSyncConfigured || !group) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Beheer op het web' }} />
        <EmptyState
          title="Hier is een groep voor nodig"
          hint="Maak of kies eerst een groep bij Beheer, onder Groep."
        />
      </Screen>
    );
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Beheer op het web' }} />

      <ScrollView
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}
        contentContainerStyle={{ padding: space.lg, gap: space.lg, paddingBottom: 48 + bottomInset }}>
        <Text style={{ color: theme.textDim, fontSize: 13, lineHeight: 19 }}>
          Wie hier staat kan op de beheerpagina inloggen met een link per e-mail en de lijsten van{' '}
          {group.name} bekijken en exporteren. Een streep weghalen kan daar nooit; dat blijft op de
          telefoon, met de code.
        </Text>

        <View style={{ gap: space.sm }}>
          <SectionTitle>Gekoppeld</SectionTitle>
          {failed ? (
            <Text style={{ color: theme.danger, fontSize: 13, lineHeight: 19 }}>{failed}</Text>
          ) : items === null ? (
            <Text style={{ color: theme.textDim, fontSize: 13 }}>
              {loading ? 'Ophalen…' : 'Niet op te halen.'}
            </Text>
          ) : items.length === 0 ? (
            <Text style={{ color: theme.textDim, fontSize: 13 }}>Nog niemand gekoppeld.</Text>
          ) : (
            <Card style={{ gap: 0, paddingVertical: space.xs }}>
              {items.map((item, index) => (
                <View
                  key={item.email}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: space.md,
                    paddingVertical: space.md,
                    borderTopWidth: index === 0 ? 0 : 1,
                    borderTopColor: theme.border,
                  }}>
                  <View style={{ flex: 1 }}>
                    <Text selectable style={{ color: theme.text, fontSize: 15, fontWeight: '600' }}>
                      {item.email}
                    </Text>
                    <Text style={{ color: theme.textDim, fontSize: 12, marginTop: 2 }}>
                      {accessLabel(item.level)} · {item.claimed ? 'Heeft ingelogd' : 'Nog niet ingelogd'}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => confirmUnlink(item)}
                    disabled={busy}
                    hitSlop={8}
                    accessibilityRole="button">
                    <Text style={{ color: theme.danger, fontWeight: '700', fontSize: 14 }}>
                      Ontkoppel
                    </Text>
                  </Pressable>
                </View>
              ))}
            </Card>
          )}
        </View>

        <View style={{ gap: space.sm }}>
          <SectionTitle>Een adres koppelen</SectionTitle>
          <Field
            value={email}
            onChangeText={setEmail}
            placeholder="naam@voorbeeld.nl"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            onSubmitEditing={link}
          />
          <Button
            title={busy ? 'Bezig…' : 'Koppel'}
            disabled={busy || email.trim() === ''}
            onPress={link}
          />
          <Text style={{ color: theme.textDim, fontSize: 12, lineHeight: 17 }}>
            De app stuurt zelf geen mail. Zeg de ander dat hij de beheerpagina opent en daar zijn
            e-mailadres invult: de inloglink komt dan van de pagina.
          </Text>
        </View>

        <View style={{ gap: space.sm }}>
          <SectionTitle>De beheerpagina</SectionTitle>
          <Text selectable style={{ color: theme.text, fontSize: 14 }}>
            {WEB_BEHEER_URL}
          </Text>
          <Button
            title="Deel de link"
            variant="secondary"
            onPress={() => {
              Share.share({ message: WEB_BEHEER_URL }, { dialogTitle: 'Beheerpagina van streepje' }).catch(
                () => {}
              );
            }}
          />
        </View>
      </ScrollView>
    </Screen>
  );
}
