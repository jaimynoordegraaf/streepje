import { Stack, useRouter } from 'expo-router';
import { useMemo } from 'react';
import { FlatList, Pressable, View } from 'react-native';

import { Text } from '@/components/text';

import { useNewList } from '@/components/new-list';
import { UpdateBar } from '@/components/update-bar';
import { BottomBar, Button, Card, EmptyState, HeaderButton, Screen } from '@/components/ui';
import { useListActions } from '@/components/use-list-actions';
import { formatDate } from '@/lib/export';
import { formatCents } from '@/lib/money';
import { isAdminDevice } from '@/lib/pin';
import { canStartLists, useBeheerAccess } from '@/lib/beheer-access';
import { useHomeList, useStore } from '@/lib/store';
import { useGroupSync } from '@/lib/use-group-sync';
import {
  activePeople,
  eventInvoiceCents,
  eventOutstandingCents,
  eventTotalCents,
} from '@/lib/totals';
import type { AppEvent } from '@/lib/types';
import { radius, space, useTheme } from '@/theme';

function Chip({ label, color, fill }: { label: string; color: string; fill?: string }) {
  const theme = useTheme();
  return (
    <View
      style={{
        paddingHorizontal: space.sm,
        paddingVertical: 3,
        borderRadius: radius.pill,
        backgroundColor: fill ?? theme.chip,
      }}>
      <Text style={{ color, fontSize: 12, fontWeight: '600' }}>{label}</Text>
    </View>
  );
}

function EventRow({
  event,
  onPress,
  inUse = false,
  newest = false,
  onUse,
}: {
  event: AppEvent;
  onPress: () => void;
  /** De lopende rekening waar de app mee opent. */
  inUse?: boolean;
  /** De nieuwste lopende rekening. */
  newest?: boolean;
  /** Alleen bij een open rekening die niet in gebruik is. */
  onUse?: () => void;
}) {
  const theme = useTheme();
  const tab = event.kind === 'tab';
  const total = eventTotalCents(event);
  const outstanding = eventOutstandingCents(event);
  // "Voldaan" is about money collected at the bar, so only what was owed
  // tonight counts towards it. A list of members has nothing to settle here.
  const owedTonight = total - eventInvoiceCents(event);
  const settled = owedTonight > 0 && outstanding === 0;
  const people = activePeople(event).length;

  return (
    <Pressable onPress={onPress} style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.md }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: theme.text, fontSize: 17, fontWeight: '700' }}>
              {event.name}
            </Text>
            <Text style={{ color: theme.textDim, fontSize: 13, marginTop: 2 }}>
              {tab ? 'Sinds ' : ''}
              {formatDate(event.createdAt)} · {people}{' '}
              {tab ? (people === 1 ? 'lid' : 'leden') : people === 1 ? 'persoon' : 'personen'}
            </Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={{ color: theme.text, fontSize: 17, fontWeight: '700' }}>
              {formatCents(total)}
            </Text>
            {tab ? (
              <Text style={{ color: theme.textDim, fontSize: 13, marginTop: 2 }}>op factuur</Text>
            ) : outstanding > 0 ? (
              <Text style={{ color: theme.danger, fontSize: 13, marginTop: 2 }}>
                {formatCents(outstanding)} open
              </Text>
            ) : settled ? (
              <Text style={{ color: theme.good, fontSize: 13, marginTop: 2 }}>voldaan</Text>
            ) : null}
          </View>
        </View>

        {tab || event.closed ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.md }}>
            {tab ? <Chip label="Lopende rekening" color={theme.link} /> : null}
            {inUse ? <Chip label="Nu in gebruik" color={theme.onAccent} fill={theme.accent} /> : null}
            {newest ? (
              <Chip label="Nieuwste" color={theme.onHighlight} fill={theme.highlight} />
            ) : null}
            {event.closed ? <Chip label="Afgesloten" color={theme.textDim} /> : null}
          </View>
        ) : null}

        {onUse ? (
          <Button title="Gebruik deze" onPress={onUse} style={{ marginTop: space.md }} />
        ) : null}
      </Card>
    </Pressable>
  );
}

/**
 * Alle lijsten op deze telefoon: de lopende rekeningen en de evenementen.
 *
 * Geen beginscherm meer maar een plek om naartoe te gaan, via het menu. De app
 * opent in de lopende rekening (zie app/index.tsx); hier kies je een andere
 * lijst, of maak of open je er een.
 */
export default function ListsScreen() {
  const router = useRouter();
  const events = useStore((state) => state.events);
  const newList = useNewList();
  // Hier komt de groep ook binnen: de lijsten van de barploeg die nog niet op
  // deze telefoon staan, en naar beneden trekken haalt ze opnieuw op.
  const { group, fetching, syncGroup } = useGroupSync(true);

  const setHomeTab = useStore((state) => state.setHomeTab);
  const home = useHomeList();
  const actions = useListActions(home?.id);
  const mayStart = canStartLists(useBeheerAccess());

  // The season tab is where most evenings happen, so the tabs sit at the top,
  // newest first, whether open or closed. Closed events are finished, so they
  // sink to the bottom; events otherwise keep the store's order. De
  // voorbeeldlijst van de rondleiding staat hier niet: de rondleiding komt hier
  // niet langs.
  const ordered = useMemo(() => {
    const real = events.filter((event) => !event.demo);
    return [
      ...real.filter((event) => event.kind === 'tab').sort((a, b) => b.createdAt - a.createdAt),
      ...real.filter((event) => event.kind !== 'tab' && !event.closed),
      ...real.filter((event) => event.kind !== 'tab' && event.closed),
    ];
  }, [events]);
  const newestTab = ordered.find((event) => event.kind === 'tab')?.id;

  return (
    <Screen
      footer={
        <>
          <UpdateBar />
          {/* Wie geen lijsten mag starten, heeft hier niets onderin. */}
          {mayStart ? (
          <BottomBar>
            {/* Meedoen gaat via de groep (Beheer › Groep), niet meer per lijst. */}
            {home && isAdminDevice(home) ? (
              <>
                <Button
                  title="Nieuw"
                  variant="secondary"
                  onPress={newList.start}
                  style={{ flex: 1 }}
                />
                {/* De volgende lopende rekening, met de leden van die in gebruik. */}
                <Button
                  title="Volgende streeplijst"
                  onPress={() => actions.startNext()}
                  style={{ flex: 2 }}
                />
              </>
            ) : (
              <Button title="Nieuw" onPress={newList.start} style={{ flex: 1 }} />
            )}
          </BottomBar>
          ) : null}
        </>
      }>
      <Stack.Screen
        options={{
          title: 'Alle lijsten',
          headerRight: () => (
            <HeaderButton title="Weergave" onPress={() => router.push('/settings')} />
          ),
        }}
      />

      <FlatList
        data={ordered}
        keyExtractor={(event) => event.id}
        contentContainerStyle={{ padding: space.lg, gap: space.md, paddingBottom: space.xxl }}
        refreshing={fetching}
        onRefresh={group ? syncGroup : undefined}
        ListEmptyComponent={
          <EmptyState
            title="Nog geen lijsten"
            hint={
              mayStart
                ? 'Tik op Nieuw: een lopende rekening voor de gewone baravonden, of een evenement voor een feest of een weekend weg.'
                : 'De lijsten van de groep komen hier vanzelf zodra een groepsbeheerder er een start. Trek naar beneden om op te halen.'
            }
          />
        }
        renderItem={({ item }) => (
          <EventRow
            event={item}
            onPress={() => router.push({ pathname: '/event/[id]', params: { id: item.id } })}
            inUse={item.id === home?.id && !item.closed}
            newest={item.id === newestTab}
            onUse={
              item.kind === 'tab' && !item.closed && item.id !== home?.id
                ? () => setHomeTab(item.id)
                : undefined
            }
          />
        )}
      />

      {newList.modal}
      {actions.modals}
    </Screen>
  );
}
