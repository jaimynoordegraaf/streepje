/**
 * De Beheer-pagina: alles wat de beheerder en de penningmeester nodig hebben,
 * op één plek, achter de beheercode.
 *
 * Het ⋯-menu heeft voor de barploeg alleen wat zij nodig heeft, en daaronder één
 * item, Beheer, met het slot (zie components/beheer-gate.tsx). De code wordt dus
 * één keer gevraagd, aan de deur, en niet bij elk scherm. Binnen blijf je zo lang
 * je wilt, tot de iPad vijf minuten met rust is gelaten (zie lib/beheer.ts).
 *
 * In een groep is Beheer voor groepsbeheerders (zie lib/beheer-access.ts). Een
 * gewoon groepslid krijgt hier alleen het kleine deel voor het eigen toestel:
 * naam en weergave, Alle lijsten, de rondleiding en updates. De pagina kijkt dat
 * zelf na en vertrouwt niet alleen op het menu: hij is ook via een link te openen.
 *
 * De pagina is ingedeeld op taak, niet op schermnaam: afrekenen, iets
 * rechtzetten, de lijst instellen, dit toestel. De bestaande schermen blijven
 * zoals ze zijn en de rijen wijzen ernaar. Alleen de twee exports staan er zelf,
 * omdat de penningmeester ze het vaakst nodig heeft en ze één knop zijn.
 *
 * Elke rij opent één ding op een eigen scherm. Wat eerst een stuk van een lang
 * scherm was (Deze lijst, Dit toestel) is daarvoor in stukken gesneden:
 * personen.tsx, menu-prijzen.tsx en groep.tsx zijn daar uit voortgekomen.
 *
 * De rijen zijn gegevens (zie `Row`), geen vaste tekening: een rij kan later
 * verdwijnen of ergens anders heen wijzen zonder dat de rest verandert.
 *
 * Zonder lijst (de lege staat) bestaat het deel over een lijst niet; dan staat
 * er alleen wat voor het toestel geldt.
 */

import { Stack, useRouter } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';

import { useBeheerGate, useHoldBeheerOpen } from '@/components/beheer-gate';
import { IdentityChangeCard } from '@/components/identity-change-card';
import { PeriodModal } from '@/components/modals';
import { Text } from '@/components/text';
import { Button, Card, EmptyState, Screen, SectionTitle, useBottomInset } from '@/components/ui';
import { useBackupActions } from '@/components/use-backup';
import { useListActions } from '@/components/use-list-actions';
import { useBeheerIdle } from '@/lib/beheer';
import {
  beheerEntered,
  refreshGroupAdmin,
  useBeheerAccess,
  type BeheerAccess,
} from '@/lib/beheer-access';
import { describeError } from '@/lib/errors';
import { exportChoices, exportLogXlsx, exportTreasurerCsv } from '@/lib/export';
import {
  identityChangeAdvice,
  listPlace,
  notMemberText,
  notMemberTitle,
  placeLabel,
  rejoinErrorText,
} from '@/lib/group-lists';
import { isAdminDevice, unlockSecondsLeft } from '@/lib/pin';
import { shareLine, timeAgo } from '@/lib/share-status';
import { useCodeList, useEvent, useHomeList, useStore } from '@/lib/store';
import { isSyncConfigured } from '@/lib/supabase';
import { joinGroup, setGroupMemberName } from '@/lib/sync';
import { useStartTour } from '@/lib/tour';
import { updateLines, useAppUpdate } from '@/lib/updates';
import { daysUntil } from '@/lib/stock';
import { useStockSummary } from '@/lib/use-stock';
import { radius, space, useTheme } from '@/theme';

type Row = {
  key: string;
  label: string;
  hint?: string;
  /** Rood: iets wat aandacht vraagt. */
  alert?: boolean;
  onPress: () => void;
};

type Group = {
  title: string;
  /** Een regel onder de titel: bij welke taak dit hoort. */
  subtitle?: string;
  rows: Row[];
  /** Een regel onder de rijen, zonder knop. */
  note?: string;
};

function RowView({ row, last }: { row: Row; last: boolean }) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={row.onPress}
      accessibilityRole="button"
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingVertical: space.md,
        paddingHorizontal: space.lg,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: theme.border,
        backgroundColor: pressed ? theme.chip : 'transparent',
      })}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: theme.text, fontSize: 16, fontWeight: '600' }}>{row.label}</Text>
        {row.hint ? (
          <Text
            style={{
              color: row.alert ? theme.danger : theme.textDim,
              fontSize: 12,
              marginTop: 2,
              fontWeight: row.alert ? '700' : '400',
            }}>
            {row.hint}
          </Text>
        ) : null}
      </View>
      <Text style={{ color: theme.textDim, fontSize: 20 }}>›</Text>
    </Pressable>
  );
}

function Pill({ label, tone }: { label: string; tone: 'plain' | 'good' | 'bad' }) {
  const theme = useTheme();
  return (
    <View
      style={{
        paddingHorizontal: space.sm,
        paddingVertical: 3,
        borderRadius: radius.pill,
        backgroundColor: tone === 'bad' ? 'transparent' : theme.chip,
        borderWidth: tone === 'bad' ? 1 : 0,
        borderColor: theme.danger,
      }}>
      <Text
        style={{
          color: tone === 'good' ? theme.good : tone === 'bad' ? theme.danger : theme.text,
          fontSize: 12,
          fontWeight: '700',
        }}>
        {label}
      </Text>
    </View>
  );
}

export function BeheerPage({ id }: { id?: string }) {
  const theme = useTheme();
  const router = useRouter();
  const event = useEvent(id);
  const home = useHomeList();
  // Wiens code Beheer bewaakt; meestal dezelfde lijst (zie `useCodeList`).
  const codeList = useCodeList();
  // Wat dit toestel mag, en of het door de deur kwam (bij het openen bekeken).
  const access = useBeheerAccess();
  const [entered, setEntered] = useState(beheerEntered);
  useHoldBeheerOpen();
  const full = entered && (access === 'group-admin' || access === 'own');
  const eventCount = useStore((state) => state.events.filter((candidate) => !candidate.demo).length);
  const group = useStore((state) => state.group);
  const groupListCount = useStore(
    (state) =>
      state.events.filter(
        (candidate) => !candidate.demo && Boolean(candidate.groupId) && candidate.groupId === state.group?.id
      ).length
  );
  const startTour = useStartTour();
  const actions = useListActions(id);
  const update = useAppUpdate();
  const bottomInset = useBottomInset();
  const [busy, setBusy] = useState(false);
  const [choosingPeriod, setChoosingPeriod] = useState(false);
  const backup = useBackupActions();
  const stockSummary = useStockSummary();
  const lastBackupAt = useStore((state) => state.lastBackupAt);
  const hasTurfs = useStore((state) =>
    state.events.some((candidate) => !candidate.demo && candidate.entries.length > 0)
  );
  // De seconden die de code nog openstaat, voor de regel in de stand van zaken.
  const [secondsLeft, setSecondsLeft] = useState(() =>
    codeList ? unlockSecondsLeft(codeList.id) : 0
  );

  useBeheerIdle();

  useEffect(() => {
    if (!codeList) return;
    const tick = () => setSecondsLeft(unlockSecondsLeft(codeList.id));
    tick();
    const timer = setInterval(tick, 5000);
    return () => clearInterval(timer);
  }, [codeList]);

  if (!full) return <SmallBeheer access={access} onEntered={() => setEntered(true)} />;

  // Een lijst die er niet meer is, bijvoorbeeld na het verwijderen vanuit Deze lijst.
  if (id && !event) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Beheer' }} />
        <EmptyState title="Deze lijst bestaat niet meer" />
      </Screen>
    );
  }

  /** Een export uitvoeren en van een mislukking een leesbare melding maken. */
  const runExport = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch (error) {
      Alert.alert('Exporteren mislukt', describeError(error));
    } finally {
      setBusy(false);
    }
  };

  // Uit wat er op de telefoon zelf staat: Beheer houdt geen verbinding bij.
  // Wachtende turven zijn op de bar-iPad gewoon; pas na lang geen verbinding
  // gaat het puntje aan (zie share-status.ts).
  const sharing = event
    ? shareLine({
        shared: Boolean(event.share),
        pending: event.unsyncedEntryIds.length,
        unsaved: false,
        lastSyncedAt: event.share?.lastSyncedAt ?? null,
        now: Date.now(),
      })
    : null;

  const groups: Group[] = [];

  if (event && id) {
    const tab = event.kind === 'tab';
    const go =
      (
        pathname:
          | '/event/[id]/totals'
          | '/event/[id]/log'
          | '/event/[id]/personen'
          | '/event/[id]/menu-prijzen'
          | '/event/[id]/setup'
      ) =>
      () =>
        router.push({ pathname, params: { id } });

    // Afsluiten, heropenen en de volgende rekening: alleen op een beheertoestel.
    // Een evenement sluit je bij "Naam, code en afsluiten".
    const listRows: Row[] = [];
    if (tab && isAdminDevice(event)) {
      const next = home && !home.closed && home.id !== event.id ? home : null;
      if (!event.closed) {
        listRows.push(
          {
            key: 'close',
            label: 'Lijst afsluiten',
            hint: 'Strepen stopt, alles blijft te zien',
            onPress: () => actions.close(),
          },
          {
            key: 'next',
            label: 'Nieuwe lijst starten',
            hint: 'Voor het volgende tertaal, of als er rijen vol zijn',
            onPress: () => actions.startNext(),
          }
        );
      } else {
        if (!next) {
          listRows.push({
            key: 'next',
            label: 'Nieuwe lijst starten',
            hint: 'Met de leden en het menu van deze',
            onPress: () => actions.startNext(),
          });
        }
        listRows.push({
          key: 'reopen',
          label: 'Lijst heropenen',
          hint: 'Daarna kan er weer gestreept worden',
          onPress: actions.reopen,
        });
      }
    }

    groups.push({
      title: 'Afrekenen',
      subtitle: tab ? 'Na een avond of aan het eind van een tertaal' : 'Na een avond',
      rows: [
        {
          key: 'totals',
          label: 'Totalen en betalen',
          hint: tab ? 'Per persoon, wat er op de factuur komt' : 'Per persoon, afvinken wat betaald is',
          onPress: go('/event/[id]/totals'),
        },
        {
          key: 'treasurer',
          label: 'Export penningmeester',
          hint: busy ? 'Bezig…' : 'Het blok voor zijn sheet',
          onPress: () => {
            const periods = exportChoices(event);
            if (periods.length === 1) {
              void runExport(() => exportTreasurerCsv(event, periods[0]));
              return;
            }
            setChoosingPeriod(true);
          },
        },
        {
          key: 'log-xlsx',
          label: 'Logboek naar Excel',
          hint: busy ? 'Bezig…' : 'Het hele logboek, om na te kijken of door te sturen',
          onPress: () => void runExport(() => exportLogXlsx(event)),
        },
        ...listRows,
      ],
    });

    groups.push({
      title: 'Iets rechtzetten',
      subtitle: 'Een fout of een vraag achteraf',
      rows: [
        {
          key: 'log',
          label: 'Logboek',
          hint: 'Wie turfde wat, per persoon, en wanneer',
          onPress: go('/event/[id]/log'),
        },
        {
          key: 'people',
          label: tab ? 'Leden' : 'Personen',
          hint: 'Hernoemen, verwijderen, terugzetten',
          onPress: go('/event/[id]/personen'),
        },
      ],
      note: 'Een streep weghalen doe je bij de persoon zelf, met de code. Dat blijft daar.',
    });

    groups.push({
      title: 'De lijst instellen',
      rows: [
        {
          key: 'menu',
          label: 'Menu en prijzen',
          hint: 'Voor deze lijst',
          onPress: go('/event/[id]/menu-prijzen'),
        },
        {
          key: 'setup',
          label: 'Naam, code en afsluiten',
          hint: event.correctionPin || !isAdminDevice(event) ? undefined : 'Nog geen code ingesteld',
          alert: !event.correctionPin && isAdminDevice(event),
          onPress: go('/event/[id]/setup'),
        },
      ],
    });
  }

  // De voorraad van de groep (lib/stock.ts, supabase/031-voorraad.sql). Alleen
  // voor een groepsbeheerder: een gewoon lid komt hier niet eens (beheer-access),
  // en de database geeft hem ook niets.
  if (group && isSyncConfigured && access === 'group-admin') {
    const now = Date.now();
    const days = daysUntil(stockSummary.boundary, now);
    const countHint = stockSummary.due
      ? days > 0
        ? `Het tertaal eindigt over ${days === 1 ? '1 dag' : `${days} dagen`}: tijd om te tellen`
        : 'Het tertaal is om: tijd om te tellen'
      : stockSummary.lastCountAt === null
        ? 'Nog nooit geteld'
        : `Laatst geteld ${timeAgo(stockSummary.lastCountAt, now)}`;
    groups.push({
      title: 'Voorraad',
      subtitle: `Van ${group.name}, voor alle lijsten samen`,
      rows: [
        {
          key: 'stock-count',
          label: 'Tellen',
          hint: countHint,
          alert: stockSummary.due,
          onPress: () => router.push('/voorraad/tellen'),
        },
        {
          key: 'stock-move',
          label: 'Erbij of eraf',
          hint: 'Inkoop, of kapot en weg',
          onPress: () => router.push('/voorraad/erbij'),
        },
        {
          key: 'stock-overview',
          label: 'Verbruik tegen gestreept',
          hint:
            stockSummary.pendingCount > 0
              ? `${stockSummary.pendingCount} nog te versturen`
              : 'Per periode, met de export voor de penningmeester',
          onPress: () => router.push('/voorraad'),
        },
        {
          key: 'stock-products',
          label: 'Producten',
          hint:
            stockSummary.productCount === 0
              ? 'Nog geen producten: begin hier'
              : stockSummary.productCount === 1
                ? '1 product'
                : `${stockSummary.productCount} producten`,
          onPress: () => router.push('/voorraad/producten'),
        },
      ],
    });
  }

  // Het bewaarbestand (lib/backup.ts). Een puntje als er turven op dit toestel
  // staan en er al dertig dagen (of nog nooit) een is gemaakt: op de bar-iPad is
  // dit, naast de server, de enige kopie.
  const backupDue =
    hasTurfs && (lastBackupAt === null || Date.now() - lastBackupAt > 30 * 24 * 60 * 60 * 1000);
  groups.push({
    title: 'Bewaarbestand',
    subtitle: 'Een kopie van alle lijsten op dit toestel, voor als het kwijtraakt',
    rows: [
      {
        key: 'backup-make',
        label: 'Bewaarbestand maken',
        hint: backup.busy
          ? 'Bezig…'
          : lastBackupAt === null
            ? 'Nog nooit gemaakt'
            : `Laatst gemaakt ${timeAgo(lastBackupAt, Date.now())}`,
        alert: backupDue,
        onPress: () => void backup.makeBackup(),
      },
      {
        key: 'backup-restore',
        label: 'Bewaarbestand terugzetten',
        hint: 'Lijsten terughalen, bijvoorbeeld op een nieuw toestel',
        onPress: () => void backup.restoreFromFile(),
      },
    ],
    note: 'Bewaar het bestand buiten dit toestel: in de mail, op de Drive van de vereniging of in Bestanden. Beheercodes gaan niet mee.',
  });

  const device: Row[] = [
    {
      key: 'settings',
      label: 'Naam en weergave',
      hint: 'Naam van dit toestel, bedragen of streepjes',
      onPress: () => router.push('/settings'),
    },
  ];
  // Zonder server bestaan groep, ledenlijst en ideeën niet.
  if (isSyncConfigured) {
    device.push(
      {
        key: 'group',
        label: 'Groep',
        // Delen is geen los begrip meer: de groep is waar de lijsten staan, dus
        // het puntje voor "lang niets verstuurd" staat hier.
        hint: group
          ? `${group.name} · ${groupListCount === 1 ? '1 lijst' : `${groupListCount} lijsten`}${
              sharing?.alert ? ` · ${sharing.label}` : ''
            }`
          : 'Maken of meedoen',
        alert: Boolean(sharing?.alert),
        onPress: () => router.push('/groep'),
      },
      {
        key: 'roster',
        label: 'Ledenlijst',
        hint: 'De namen van de groep',
        onPress: () => router.push('/ledenlijst'),
      }
    );
  }
  device.push({
    key: 'new-lists',
    label: 'Menu en vaste namen',
    hint: 'Voor nieuwe lijsten',
    onPress: () => router.push('/nieuwe-lijsten'),
  });
  if (isSyncConfigured) {
    device.push({
      key: 'ideas',
      label: 'Ideeën',
      hint: 'Insturen en bekijken',
      onPress: () => router.push('/ideas'),
    });
  }
  device.push({
    key: 'tour',
    label: 'Rondleiding',
    hint: 'Een korte wandeling door de app, start meteen',
    onPress: startTour,
  });
  // Zonder lijst is er niets om naartoe te gaan, dus ook geen Alle lijsten.
  if (eventCount > 0) {
    device.push({
      key: 'lists',
      label: 'Alle lijsten',
      hint: eventCount === 1 ? '1 lijst' : `${eventCount} lijsten`,
      onPress: () => router.push('/lists'),
    });
  }
  device.push({
    key: 'update',
    label: 'Zoeken naar updates',
    hint: updateLines(update.status, update.checked),
    onPress: () => {
      // Een tik zoekt meteen; staat er al een update klaar, dan gebruikt hij die.
      // Bezig of uit (ontwikkelversie): niets, en ook geen fout.
      if (update.status === 'ready') void update.apply();
      else if (update.status === 'idle' || update.status === 'error') void update.check();
    },
  });
  groups.push({
    title: 'Dit toestel',
    subtitle: 'Geldt voor alle lijsten',
    rows: device,
  });

  const adminCode = event && isAdminDevice(event) ? event.correctionPin : undefined;

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Beheer' }} />

      <ScrollView
        contentContainerStyle={{ padding: space.lg, gap: space.lg, paddingBottom: 48 + bottomInset }}>
        <IdentityChangeCard
          advice={identityChangeAdvice(Boolean(group), access === 'group-admin')}
        />
        {event ? (
          <Card style={{ gap: space.sm }}>
            <Text style={{ color: theme.text, fontSize: 17, fontWeight: '700' }}>
              {event.name || (event.kind === 'tab' ? 'Lopende rekening' : 'Evenement')}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
              <Pill label={event.closed ? 'Afgesloten' : 'Open'} tone={event.closed ? 'plain' : 'good'} />
              {access === 'group-admin' ? <Pill label="Groepsbeheerder" tone="plain" /> : null}
              {isAdminDevice(event) ? (
                <Pill
                  label={event.correctionPin ? 'Beveiligd met code' : 'Geen code ingesteld'}
                  tone={event.correctionPin ? 'good' : 'bad'}
                />
              ) : (
                <Pill label="Geen beheertelefoon" tone="plain" />
              )}
              <Pill label={placeLabel(listPlace(event, group?.id ?? null))} tone="plain" />
              {event.closedPending ? (
                <Pill
                  label={`${event.closed ? 'Afsluiten' : 'Heropenen'} nog te versturen`}
                  tone="plain"
                />
              ) : null}
              {event.unsyncedEntryIds.length > 0 && event.share ? (
                <Pill
                  label={`${event.unsyncedEntryIds.length} nog te versturen`}
                  tone={sharing?.alert ? 'bad' : 'plain'}
                />
              ) : null}
              {event.share && sharing?.lastContact ? (
                <Pill label={`Laatst verbonden ${sharing.lastContact}`} tone="plain" />
              ) : null}
            </View>
            {adminCode ? (
              <Text style={{ color: theme.textDim, fontSize: 12, lineHeight: 17 }}>
                {secondsLeft > 0
                  ? `Code nog ${Math.ceil(secondsLeft / 60)} min open voor weghalen en verwijderen.`
                  : 'Code verlopen: weghalen en verwijderen vraagt hem opnieuw.'}{' '}
                Blijft dit toestel hier openstaan, dan gaat het na 5 minuten zelf terug naar de lijst.
              </Text>
            ) : null}
          </Card>
        ) : (
          <Text style={{ color: theme.textDim, fontSize: 13, lineHeight: 19 }}>
            Er is nog geen lijst. Wat voor dit toestel geldt, vind je hieronder.
          </Text>
        )}

        {groups.map((group) => (
          <View key={group.title} style={{ gap: space.xs }}>
            <SectionTitle>{group.title}</SectionTitle>
            {group.subtitle ? (
              <Text style={{ color: theme.textDim, fontSize: 12, marginBottom: space.xs }}>
                {group.subtitle}
              </Text>
            ) : null}
            <View
              style={{
                backgroundColor: theme.card,
                borderRadius: radius.lg,
                borderWidth: 1,
                borderColor: theme.border,
                overflow: 'hidden',
              }}>
              {group.rows.map((row, index) => (
                <RowView key={row.key} row={row} last={index === group.rows.length - 1 && !group.note} />
              ))}
              {group.note ? (
                <Text
                  style={{
                    color: theme.textDim,
                    fontSize: 12,
                    lineHeight: 17,
                    paddingVertical: space.md,
                    paddingHorizontal: space.lg,
                  }}>
                  {group.note}
                </Text>
              ) : null}
            </View>
          </View>
        ))}
      </ScrollView>

      <PeriodModal
        visible={choosingPeriod && event !== undefined}
        periods={event ? exportChoices(event) : []}
        onCancel={() => setChoosingPeriod(false)}
        onSubmit={(period) => {
          setChoosingPeriod(false);
          if (event) void runExport(() => exportTreasurerCsv(event, period));
        }}
      />
      {actions.modals}
    </Screen>
  );
}

/**
 * Het kleine deel van Beheer: wat een gewoon groepslid voor zijn eigen toestel
 * nodig heeft, zonder code.
 *
 * Bewust niet erbij: totalen, export, logboek, het bewaarbestand (alle lijsten
 * van iedereen), de groep (groepscode, lijsten ophalen en weghalen, en de groep
 * verlaten: daarna zijn de kopieën van de groepslijsten van dit toestel zelf, en
 * staat het slot weer open), de ledenlijst, nieuwe lijsten en ideeën.
 *
 * Ook voor een groepsbeheerder die hier zonder de code kwam, bijvoorbeeld via
 * een link: die krijgt de knop om de code alsnog in te voeren.
 */
function SmallBeheer({ access, onEntered }: { access: BeheerAccess; onEntered: () => void }) {
  const theme = useTheme();
  const router = useRouter();
  const group = useStore((state) => state.group);
  const checkedAt = useStore((state) => state.groupAdmin?.checkedAt ?? null);
  // De server kent dit toestel niet meer als lid, meestal na een nieuwe aanmelding.
  const notMember = useStore(
    (state) => Boolean(state.group) && state.groupAdmin?.groupId === state.group?.id && state.groupAdmin?.member === false
  );
  const deviceName = useStore((state) => state.deviceName);
  const eventCount = useStore((state) => state.events.filter((candidate) => !candidate.demo).length);
  const startTour = useStartTour();
  const update = useAppUpdate();
  const bottomInset = useBottomInset();
  const door = useBeheerGate('Beheer', 'open');
  const [checking, setChecking] = useState(false);
  const [tried, setTried] = useState(false);

  const recheck = async () => {
    if (checking) return;
    setChecking(true);
    await refreshGroupAdmin(8000);
    setChecking(false);
    setTried(true);
  };

  /**
   * Opnieuw meedoen met de groepscode die dit toestel al heeft, zoals op het
   * Groep-scherm. Dat scherm is voor groepsbeheerders, en zo'n toestel is dat nu
   * niet; zonder dit kaartje kwam het er niet meer in. Groepsbeheer komt hiermee
   * niet terug: dat doet een andere groepsbeheerder.
   */
  const rejoin = async () => {
    if (!group || checking) return;
    setChecking(true);
    try {
      await joinGroup(group.joinCode);
      if (deviceName) await setGroupMemberName(group.id, deviceName).catch(() => {});
      await refreshGroupAdmin(8000);
    } catch (error) {
      const message = describeError(error);
      Alert.alert('Opnieuw meedoen mislukt', rejoinErrorText(message) ?? message);
    } finally {
      setChecking(false);
    }
  };

  const rows: Row[] = [
    {
      key: 'settings',
      label: 'Naam en weergave',
      hint: 'Naam van dit toestel, bedragen of streepjes',
      onPress: () => router.push('/settings'),
    },
  ];
  if (eventCount > 0) {
    rows.push({
      key: 'lists',
      label: 'Alle lijsten',
      hint: 'Naar een andere lijst, zoals een evenement',
      onPress: () => router.push('/lists'),
    });
  }
  rows.push(
    {
      key: 'tour',
      label: 'Rondleiding',
      hint: 'Een korte wandeling door de app, start meteen',
      onPress: startTour,
    },
    {
      key: 'update',
      label: 'Zoeken naar updates',
      hint: updateLines(update.status, update.checked),
      onPress: () => {
        if (update.status === 'ready') void update.apply();
        else if (update.status === 'idle' || update.status === 'error') void update.check();
      },
    }
  );

  const dim = { color: theme.textDim, fontSize: 13, lineHeight: 19 } as const;

  let head: ReactNode;
  if (access === 'member' && group && notMember) {
    head = (
      <Card style={{ gap: space.md }}>
        <Text style={{ color: theme.text, fontSize: 16, fontWeight: '700' }}>
          {notMemberTitle(group.name)}
        </Text>
        <Text style={dim}>{notMemberText}</Text>
        <Button title={checking ? 'Bezig…' : 'Opnieuw meedoen'} disabled={checking} onPress={rejoin} />
      </Card>
    );
  } else if (access === 'unknown') {
    head = (
      <View
        style={{
          backgroundColor: theme.highlight,
          borderRadius: radius.lg,
          padding: space.lg,
          gap: space.sm,
        }}>
        <Text style={{ color: theme.onHighlight, fontSize: 17, fontWeight: '700' }}>
          Nog niet nagekeken
        </Text>
        <Text style={{ color: theme.onHighlight, fontSize: 13, lineHeight: 19 }}>
          Dit toestel weet nog niet of het groepsbeheerder is van {group?.name ?? 'de groep'}. Dat
          kan alleen met verbinding; zodra er wifi is, kijkt het vanzelf.
          {tried ? ' Net lukte het niet: er is geen verbinding met de server.' : ''}
        </Text>
        <Button title={checking ? 'Nakijken…' : 'Opnieuw nakijken'} disabled={checking} onPress={recheck} />
      </View>
    );
  } else if (access === 'member') {
    head = (
      <Card style={{ gap: space.sm }}>
        <Text style={{ color: theme.text, fontSize: 17, fontWeight: '700' }}>
          {group ? group.name : 'Dit toestel'}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          <Pill label={group ? 'Gewoon toestel' : 'Geen beheertelefoon'} tone="plain" />
        </View>
        <Text style={dim}>
          {group
            ? 'Totalen, export, het logboek en de groep zijn voor groepsbeheerders, zoals de bar-iPad. Een groepsbeheerder kan dit toestel er een maken, bij Beheer › Groep.'
            : 'Dit toestel is geen beheerder van de lopende rekening. Totalen, export en het logboek zijn voor de beheertelefoon van die lijst.'}
        </Text>
        {group ? (
          <Pressable onPress={recheck} hitSlop={8} disabled={checking}>
            <Text style={{ color: theme.link, fontSize: 13, fontWeight: '600' }}>
              {checking
                ? 'Nakijken…'
                : `Opnieuw nakijken${checkedAt ? ` · laatst ${timeAgo(checkedAt, Date.now())}` : ''}`}
            </Text>
          </Pressable>
        ) : null}
      </Card>
    );
  } else {
    // Wel beheerder, maar niet door de deur gekomen.
    head = (
      <Card style={{ gap: space.sm }}>
        <Text style={{ color: theme.text, fontSize: 17, fontWeight: '700' }}>
          {access === 'group-admin' ? 'Dit toestel is groepsbeheerder' : 'Beheer'}
        </Text>
        <Text style={dim}>
          {access === 'group-admin'
            ? 'Voer de groepsbeheercode in om de rest van Beheer te zien.'
            : 'Voer de correctiecode in om de rest van Beheer te zien.'}
        </Text>
        <Button title="Code invoeren" onPress={() => door.gate(onEntered)} />
      </Card>
    );
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Beheer' }} />
      <ScrollView
        contentContainerStyle={{ padding: space.lg, gap: space.lg, paddingBottom: 48 + bottomInset }}>
        {/* Bovenaan: dit is meestal waarom dit toestel hier op het kleine deel staat. */}
        <IdentityChangeCard advice={identityChangeAdvice(Boolean(group))} />
        {head}
        <View style={{ gap: space.xs }}>
          <SectionTitle>Dit toestel</SectionTitle>
          <View
            style={{
              backgroundColor: theme.card,
              borderRadius: radius.lg,
              borderWidth: 1,
              borderColor: theme.border,
              overflow: 'hidden',
            }}>
            {rows.map((row, index) => (
              <RowView key={row.key} row={row} last={index === rows.length - 1} />
            ))}
          </View>
        </View>
      </ScrollView>
      {door.modal}
    </Screen>
  );
}
