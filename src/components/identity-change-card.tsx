/**
 * De melding dat dit toestel zich opnieuw heeft aangemeld (zie `rememberUser` in
 * lib/supabase.ts), met "Begrepen" om hem weg te tikken.
 *
 * Staat op twee plekken: op het Groep-scherm, voor een groepsbeheerder, en op het
 * kleine deel van Beheer, voor een toestel dat geen groepsbeheerder (meer) is.
 * Dat laatste is juist het toestel dat dit overkwam: groepsbeheer hing aan het
 * oude account, dus het Groep-scherm zit voor hem op slot.
 *
 * De melding wordt bij elk focussen opnieuw gelezen, zodat hij op beide plekken
 * weg is zodra hij op één plek is weggetikt.
 */

import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Text } from '@/components/text';
import { Card } from '@/components/ui';
import { formatDateTime } from '@/lib/csv';
import { identityChangeTitle } from '@/lib/group-lists';
import { clearIdentityChange, readIdentityChange, type IdentityChange } from '@/lib/supabase';
import { space, useTheme } from '@/theme';

export function IdentityChangeCard({ advice }: { advice: string }) {
  const theme = useTheme();
  const [change, setChange] = useState<IdentityChange | null>(null);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      void readIdentityChange().then((next) => {
        if (live) setChange(next);
      });
      return () => {
        live = false;
      };
    }, [])
  );

  if (!change) return null;

  return (
    <Card style={{ gap: space.sm }}>
      <Text style={{ color: theme.text, fontSize: 15, fontWeight: '700' }}>{identityChangeTitle}</Text>
      <Text style={{ color: theme.textDim, fontSize: 13, lineHeight: 19 }}>
        Op {formatDateTime(change.at)}. {advice}
      </Text>
      {__DEV__ ? (
        // Alleen in de ontwikkelversie: om de oude aanmelding terug te vinden in
        // de logboeken van Supabase (Logs › Auth).
        <Text selectable style={{ color: theme.textDim, fontSize: 11 }}>
          Oud account {change.from} · nieuw {change.to}
        </Text>
      ) : null}
      <View style={{ alignSelf: 'flex-start' }}>
        <Pressable
          onPress={() => {
            setChange(null);
            void clearIdentityChange();
          }}
          hitSlop={8}
          accessibilityRole="button">
          <Text style={{ color: theme.link, fontWeight: '700', fontSize: 14 }}>Begrepen</Text>
        </Pressable>
      </View>
    </Card>
  );
}
