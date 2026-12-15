/**
 * Eén lijst: de namen, de totalen en de knoppen om te turven.
 *
 * Staat op twee plekken. Op het beginscherm (`app/index.tsx`) als de lopende
 * rekening waar de app mee opent, en op `event/[id]` voor elke lijst die je
 * vanuit het overzicht opent. Dezelfde inhoud, dus één component.
 *
 * Alles wat geen turven is zit achter het menu in de kop (zie menu.tsx): wat de
 * barploeg af en toe nodig heeft bovenaan, de rest achter de beheercode. Op het
 * scherm zelf staat alleen de lijst en onderin Tegelijk turven en Rondje.
 */

import { Stack, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert, FlatList, PixelRatio, Pressable, View, useWindowDimensions } from 'react-native';

import { Text } from '@/components/text';

import {
  DropdownMenu,
  MenuButton,
  useDropdown,
  type DropdownItem,
} from '@/components/menu';
import { BellIcon } from '@/components/bell';
import { ListBanner } from '@/components/list-banner';
import { useListActions } from '@/components/use-list-actions';
import {
  GuestModal,
  MemberPickerModal,
  SavedPeoplePickerModal,
  whenAlertClosed,
} from '@/components/modals';
import { NameSuggestModal, type NameCandidate } from '@/components/name-suggest';
import { askAboutSameName } from '@/components/same-name';
import { Tally } from '@/components/tally';
import { TourTarget } from '@/components/tour';
import { UpdateBar } from '@/components/update-bar';
import { BottomBar, Button, Card, EmptyState, LinkButton, Screen } from '@/components/ui';
import { useAdminGate } from '@/components/use-admin-gate';
import { canManage, useBeheerAccess } from '@/lib/beheer-access';
import { guestsOf, guestsUnderHosts, isEventMember } from '@/lib/guests';
import { formatCents } from '@/lib/money';
import { findSameName, nameKey } from '@/lib/names';
import { useWithPending } from '@/lib/pending';
import { shareLine } from '@/lib/share-status';
import { useEvent, useStore } from '@/lib/store';
import { ANCHOR, useTour } from '@/lib/tour';
import { useListOrder } from '@/lib/use-list-order';
import { useRoster } from '@/lib/use-roster';
import { useEventSync } from '@/lib/use-sync';
import {
  activeMenu,
  eventInvoiceCents,
  eventOutstandingCents,
  eventPaidCents,
  eventTotalCents,
  isSettled,
  paysTonight,
  personItemCount,
  personTotalCents,
} from '@/lib/totals';
import type { ListKind, Person } from '@/lib/types';
import { radius, space, useTheme } from '@/theme';

function SummaryCard({
  kind,
  total,
  received,
  outstanding,
  invoiced,
}: {
  kind: ListKind;
  total: number;
  received: number;
  outstanding: number;
  /** What goes onto the treasurer's invoice instead of being paid tonight. */
  invoiced: number;
}) {
  const theme = useTheme();
  const { width } = useWindowDimensions();

  /**
   * Three columns only survive while the words fit in a third of the card.
   * With the phone's text size turned up, or on a narrow screen, "Openstaand"
   * is wider than its column and gets broken mid-word into "Openstaan / d".
   * Stacking into rows costs a little height and always reads correctly.
   */
  const stacked = PixelRatio.getFontScale() > 1.15 || width < 360;

  const cell = (label: string, value: number, color: string) =>
    stacked ? (
      <View
        key={label}
        style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space.sm }}>
        <Text style={{ color: theme.textDim, fontSize: 13, fontWeight: '600' }}>{label}</Text>
        <Text style={{ color, fontSize: 18, fontWeight: '700' }}>{formatCents(value)}</Text>
      </View>
    ) : (
      <View key={label} style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: theme.textDim, fontSize: 12, fontWeight: '600' }}>{label}</Text>
        <Text style={{ color, fontSize: 18, fontWeight: '700' }}>{formatCents(value)}</Text>
      </View>
    );

  // Nothing on a tab is paid at the bar, so "received" and "outstanding" would
  // only ever read zero and look as if something were wrong.
  if (kind === 'tab') {
    return (
      <Card style={{ gap: space.xs }}>
        {cell('Totaal', total, theme.text)}
        <Text style={{ color: theme.textDim, fontSize: 13 }}>
          Alles op deze rekening gaat op de factuur van de penningmeester.
        </Text>
      </Card>
    );
  }

  return (
    <Card style={{ gap: space.sm }}>
      <View
        style={
          stacked
            ? { gap: space.sm }
            : { flexDirection: 'row', gap: space.sm }
        }>
        {cell('Totaal', total, theme.text)}
        {cell('Ontvangen', received, theme.good)}
        {cell('Openstaand', outstanding, outstanding > 0 ? theme.danger : theme.textDim)}
      </View>
      {invoiced > 0 ? (
        <Text style={{ color: theme.textDim, fontSize: 13 }}>
          Waarvan {formatCents(invoiced)} op factuur
        </Text>
      ) : null}
    </Card>
  );
}

function Badge({ label, color }: { label: string; color: string }) {
  const theme = useTheme();
  return (
    <View
      style={{
        paddingHorizontal: space.sm,
        paddingVertical: 3,
        borderRadius: radius.pill,
        backgroundColor: theme.chip,
      }}>
      <Text style={{ color, fontSize: 12, fontWeight: '700' }}>{label}</Text>
    </View>
  );
}

export function ListScreen({ id }: { id: string }) {
  const theme = useTheme();
  const router = useRouter();
  const event = useEvent(id);
  // Met wat er nog wacht om teruggenomen te worden erbij, voor de aantallen en
  // bedragen op dit scherm. Wat vaststaat blijft `event`.
  const withWaiting = useWithPending(event);
  const events = useStore((state) => state.events);
  const addPerson = useStore((state) => state.addPerson);
  const addMembers = useStore((state) => state.addMembers);
  const addRosterPeople = useStore((state) => state.addRosterPeople);
  const addDefaultPerson = useStore((state) => state.addDefaultPerson);
  const defaultPeople = useStore((state) => state.defaultPeople);
  const localSections = useStore((state) => state.sections);
  const { roster } = useRoster();
  const display = useStore((state) => state.display);
  const [adding, setAdding] = useState<'name' | 'guest' | 'members' | null>(null);
  const { status, pending, detailsPending } = useEventSync(event);
  const menu = useDropdown();
  // Eerst wie dit seizoen streepjes heeft, op alfabet, dan de rest. Bepaald als
  // de lijst opent en vast tijdens het turven (zie use-list-order.ts).
  const ordered = useListOrder(event, true);
  // Voor de knoppen boven een volle of afgesloten lijst (zie list-banner.tsx).
  const listActions = useListActions(id);
  const group = useStore((state) => state.group);
  // Wat dit toestel achter Beheer mag: bepaalt of een leeg scherm een knop
  // naar het menu krijgt, of uitleg wie het doet (zie beheer-access.ts).
  const manager = canManage(useBeheerAccess());
  const menuGate = useAdminGate('Menu en prijzen');
  // Alleen op de voorbeeldlijst van de rondleiding: de naam die hij aanwijst.
  const tourPersonId = useTour((state) => (state.demoEventId === id ? state.demoPersonId : null));

  // The tabs on this phone, to pick members from. The whole list is selected
  // and filtered here, because a selector that returned a fresh array every
  // time would make the store think something changed on every render.
  const tabs = useMemo(
    () => events.filter((candidate) => candidate.kind === 'tab' && candidate.id !== id),
    [events, id]
  );

  if (!event) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Evenement' }} />
        <EmptyState title="Dit evenement bestaat niet meer" hint="Mogelijk is het verwijderd." />
      </Screen>
    );
  }

  const counted = withWaiting ?? event;
  const tab = event.kind === 'tab';
  // Op een rekening staat een gast direct onder zijn lid, op de volgorde hierboven.
  const people = guestsUnderHosts(event, ordered);
  const isGuestRow = (person: Person) =>
    tab && person.guestOf !== null && people.some((other) => other.id === person.guestOf);
  const nameOf = (personId: string | null) =>
    personId ? (event.people.find((person) => person.id === personId)?.name ?? null) : null;

  // Het puntje op de drie puntjes: een lijst die te lang niet synchroniseert mag
  // niet pas opvallen als iemand het menu opent. Gewoon offline is geen reden;
  // zie share-status.ts.
  const sharing = shareLine({
    shared: Boolean(event.share),
    status,
    pending,
    unsaved: detailsPending,
    lastSyncedAt: event.share?.lastSyncedAt ?? null,
    now: Date.now(),
  });

  // De namen waaruit Lid toevoegen voorstellen doet. Zit de telefoon in een groep
  // met een ledenlijst, dan komen ze daaruit; anders uit de Vaste namen van dit
  // toestel. Wie al op deze lijst staat (of eerder is verwijderd) staat er ook
  // tussen, maar is grijs: zo zie je waarom je niet nog een Jan krijgt.
  const rosterMembers = roster ? roster.members.filter((member) => member.removedAt === null) : [];
  const fromRoster = rosterMembers.length > 0;
  const sectionLabel = (sectionId: string | null | undefined) =>
    (fromRoster ? roster?.sections : localSections)?.find((section) => section.id === sectionId)?.name ?? null;
  const blockedLabel = (id: string, name: string): string | null => {
    const same = event.people.find(
      (person) => person.rosterId === id || nameKey(person.name) === nameKey(name)
    );
    if (!same) return null;
    return same.removedAt === null ? 'staat al op de lijst' : 'eerder verwijderd';
  };
  const nameCandidates: NameCandidate[] = (() => {
    const source: NameCandidate[] = fromRoster
      ? rosterMembers.map((member) => ({
          id: member.id,
          name: member.name,
          section: sectionLabel(member.sectionId),
          blocked: blockedLabel(member.id, member.name),
        }))
      : defaultPeople.map((saved) => ({
          id: saved.id,
          name: saved.name,
          section: sectionLabel(saved.sectionId),
          blocked: blockedLabel(saved.id, saved.name),
        }));
    const known = new Set(source.map((candidate) => nameKey(candidate.name)));
    // Wie op de lijst staat maar in de bron ontbreekt, ook als voorstel (grijs).
    const onList: NameCandidate[] = event.people
      .filter((person) => !known.has(nameKey(person.name)))
      .map((person) => ({
        id: person.id,
        name: person.name,
        section: null,
        blocked: person.removedAt === null ? 'staat al op de lijst' : 'eerder verwijderd',
      }));
    return [...source, ...onList];
  })();

  // Staat de naam er al, dan eerst vragen. De vraag komt als het venster dicht is.
  const addUnlessSame = (name: string, add: () => void) => {
    const match = findSameName(event, name);
    if (!match) return add();
    askAboutSameName({
      match,
      proceedLabel: 'Toch toevoegen',
      onProceed: add,
      onGoTo: (person) =>
        router.push({
          pathname: '/event/[id]/person/[personId]',
          params: { id, personId: person.id },
        }),
    });
  };

  // Wat niet turven is, in twee blokken. Eerst wat de barploeg af en toe nodig
  // heeft: namen erbij zetten. Dat stond onder de lijst, maar wordt bijna niet
  // gebruikt en nam daar plek in. Daaronder wat geld of instellingen raakt, en
  // dat vraagt de beheercode. Op een afgesloten lijst kan er niemand bij.
  const adders: DropdownItem[] = event.closed
    ? []
    : tab
    ? [
        { label: 'Lid toevoegen', onPress: () => setAdding('name') },
        { label: 'Gast', onPress: () => setAdding('guest') },
      ]
    : [
        { label: 'Leden', onPress: () => setAdding('members') },
        { label: 'Gast', onPress: () => setAdding('guest') },
      ];

  const items: DropdownItem[] = [
    ...adders.map((item, index) => (index === 0 ? { ...item, heading: 'Voor de bar' } : item)),
    {
      // Alles achter de beheercode staat op één pagina. Het rode puntje op de
      // drie puntjes (sharing.alert) heeft daarmee geen eigen uitleg meer in
      // het menu, dus die komt hier als regel onder Beheer.
      label: 'Beheer',
      hint: sharing.alert ? sharing.label : undefined,
      hintAlert: sharing.alert,
      heading: 'Achter de beheercode',
      onPress: () => router.push({ pathname: '/event/[id]/beheer', params: { id } }),
      locked: true,
    },
  ];

  return (
    <Screen
      footer={
        <>
        {/* Boven de knoppen, in de indeling: de namen schuiven er niet door. */}
        <UpdateBar />
        <BottomBar>
          <View style={{ flex: 1, gap: space.sm }}>
          {/* Na de eerste naam is de knop van de lege lijst weg, en in een lange
              lijst schuift alles onder de namen uit beeld. Daarom staat
              toevoegen hier, altijd zichtbaar, en niet alleen in het menu. */}
          {people.length > 0 && adders.length > 0 ? (
            <Button
              title="+ Iemand toevoegen"
              variant="secondary"
              onPress={() =>
                Alert.alert('Iemand toevoegen', undefined, [
                  {
                    text: tab ? 'Lid' : 'Leden',
                    onPress: () => whenAlertClosed(() => setAdding(tab ? 'name' : 'members')),
                  },
                  { text: 'Gast', onPress: () => whenAlertClosed(() => setAdding('guest')) },
                  { text: 'Annuleren', style: 'cancel' },
                ])
              }
            />
          ) : null}
          {/* Eén vlak voor de rondleiding, zodat hij naar de twee knoppen
              samen kan wijzen. */}
          <TourTarget id={ANCHOR.round} style={{ flexDirection: 'row', gap: space.sm }}>
            <Button
              title="Tegelijk turven"
              variant="secondary"
              disabled={event.closed}
              onPress={() => router.push({ pathname: '/event/[id]/tegelijk', params: { id } })}
              style={{ flex: 1 }}
            />
            <Button
              title="Rondje"
              icon={(color, size) => <BellIcon size={size} color={color} />}
              disabled={event.closed}
              onPress={() => router.push({ pathname: '/event/[id]/rondje', params: { id } })}
              style={{ flex: 1 }}
            />
          </TourTarget>
          </View>
        </BottomBar>
        </>
      }>
      <Stack.Screen
        options={{
          title: event.name,
          headerRight: () => (
            <MenuButton onOpen={menu.open} alert={sharing.alert} tourId={ANCHOR.menu} />
          ),
        }}
      />

      <DropdownMenu top={menu.top} items={items} onClose={menu.close} />
      {listActions.modals}
      {menuGate.modal}

      <FlatList
        data={people}
        keyExtractor={(person) => person.id}
        contentContainerStyle={{ padding: space.lg, gap: space.md, paddingBottom: space.xxl }}
        ListHeaderComponent={
          <View style={{ gap: space.md, marginBottom: space.xs }}>
            <ListBanner event={event} counted={counted} actions={listActions} />
            {/* Zonder menu kan er niet geturfd worden. Dat moet hier al blijken,
                niet pas als iemand een naam aantikt. */}
            {!event.closed && activeMenu(event).length === 0 ? (
              <Card style={{ gap: space.sm, borderColor: theme.accent, borderWidth: 2 }}>
                <Text style={{ color: theme.text, fontSize: 16, fontWeight: '700' }}>
                  Nog geen drankjes op deze lijst
                </Text>
                <Text style={{ color: theme.textDim, fontSize: 13, lineHeight: 19 }}>
                  {manager
                    ? 'Turven kan pas als er een menu is.'
                    : 'Turven kan pas als er een menu is. Vraag de groepsbeheerder om drankjes toe te voegen.'}
                </Text>
                {manager ? (
                  <Button
                    title="Menu en prijzen"
                    onPress={() =>
                      menuGate.gate(() =>
                        router.push({ pathname: '/event/[id]/menu-prijzen', params: { id } })
                      )
                    }
                  />
                ) : null}
              </Card>
            ) : null}
            {/* Op papier stond er geen totaal bij de streepjes. Het staat nog
                onder Totalen. */}
            {display !== 'bedragen' ? null : (
              <SummaryCard
                kind={event.kind}
                total={eventTotalCents(counted)}
                received={eventPaidCents(counted)}
                outstanding={eventOutstandingCents(counted)}
                invoiced={eventInvoiceCents(counted)}
              />
            )}
          </View>
        }
        ListEmptyComponent={
          event.closed ? (
            <EmptyState title={tab ? 'Nog geen leden' : 'Nog niemand toegevoegd'} />
          ) : tab ? (
            // Een lege rekening: de knop staat er zelf, niet alleen in het menu.
            <EmptyState
              title="Er staan nog geen namen op deze lijst"
              hint={
                fromRoster
                  ? 'Zet de leden erop. Daarna tik je op een naam om te turven.'
                  : `Zet de mensen erop. Daarna tik je op een naam om te turven.${
                      group
                        ? manager
                          ? ' Of vul eerst de ledenlijst, bij Beheer › Ledenlijst: dan kies je straks iedereen in één keer.'
                          : ' Kiezen uit een ledenlijst kan zodra de groepsbeheerder die vult.'
                        : ' Wie je toevoegt, onthoudt dit toestel voor een volgende lijst.'
                    }`
              }>
              {fromRoster ? (
                <>
                  <Button title="Leden uit de ledenlijst" onPress={() => setAdding('members')} />
                  <LinkButton
                    title="Iemand die niet op de ledenlijst staat"
                    onPress={() => setAdding('name')}
                  />
                </>
              ) : (
                <Button title="Iemand toevoegen" onPress={() => setAdding('name')} />
              )}
            </EmptyState>
          ) : (
            <EmptyState
              title="Nog niemand in dit evenement"
              hint="Leden gaan op de factuur van de penningmeester. Een gast rekent meestal ter plekke af.">
              <Button
                title={fromRoster ? 'Leden uit de ledenlijst' : 'Leden uit de lopende rekening'}
                onPress={() => setAdding('members')}
              />
              <Button title="Gast toevoegen" variant="secondary" onPress={() => setAdding('guest')} />
            </EmptyState>
          )
        }
        renderItem={({ item: person }) => {
          // Een lid telt zijn gasten mee: hun streepjes zijn op zijn factuur.
          // De gast zelf staat er als eigen regel onder, om te zien wie wat dronk.
          const guests = guestsOf(event, person.id, people);
          const guestCount = guests.reduce(
            (sum, guest) => sum + personItemCount(counted, guest.id),
            0
          );
          const total =
            personTotalCents(counted, person.id) +
            guests.reduce((sum, guest) => sum + personTotalCents(counted, guest.id), 0);
          const count = personItemCount(counted, person.id) + guestCount;
          // Er zit een streep bij die nog niet vast staat.
          const settledCount =
            personItemCount(event, person.id) +
            guests.reduce((sum, guest) => sum + personItemCount(event, guest.id), 0);
          const waiting = count !== settledCount;
          const host = nameOf(person.guestOf);
          const guestRow = isGuestRow(person);
          const note = [
            person.note,
            host ? 'gast van ' + host : null,
            guestCount > 0 ? 'waarvan ' + guestCount + ' van gasten' : null,
          ]
            .filter(Boolean)
            .join(' · ');
          // On a tab everyone is invoiced, so saying so on every row is noise.
          const invoiced = !tab && !paysTonight(event, person);
          const row = (
            <Pressable
              onPress={() =>
                router.push({
                  pathname: '/event/[id]/person/[personId]',
                  params: { id, personId: person.id },
                })
              }
              style={({ pressed }) => ({
                opacity: pressed ? 0.7 : 1,
                // Een gast staat ingesprongen onder zijn lid.
                marginLeft: guestRow ? space.xl : 0,
              })}>
              <Card
                style={guestRow ? { borderLeftWidth: 4, borderLeftColor: theme.link } : undefined}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.text, fontSize: 17, fontWeight: '700' }}>
                      {person.name}
                    </Text>
                    {display === 'streepjes' ? (
                      // Zoals op papier: de streepjes onder de naam. Een notitie
                      // of gastheer blijft als tekst staan: daaraan zie je welke
                      // van twee dezelfde namen het is.
                      <>
                        {note ? (
                          <Text style={{ color: theme.textDim, fontSize: 13, marginTop: 2 }}>
                            {note}
                          </Text>
                        ) : null}
                        {count > 0 ? (
                          <View style={{ marginTop: space.xs }}>
                            <Tally count={count} color={waiting ? theme.accent : theme.text} />
                          </View>
                        ) : null}
                      </>
                    ) : display === 'aantallen' ? (
                      // Alleen het aantal: het getal staat rechts, hier het woord.
                      <Text
                        style={{
                          color: waiting ? theme.accentText : theme.textDim,
                          fontSize: 13,
                          marginTop: 2,
                        }}>
                        {count === 1 ? 'consumptie' : 'consumpties'}
                        {note ? ' · ' + note : ''}
                      </Text>
                    ) : (
                      <Text
                        style={{
                          color: waiting ? theme.accentText : theme.textDim,
                          fontSize: 13,
                          marginTop: 2,
                        }}>
                        {count} {count === 1 ? 'consumptie' : 'consumpties'}
                        {note ? ' · ' + note : ''}
                      </Text>
                    )}
                  </View>

                  {invoiced ? (
                    <Badge label="OP FACTUUR" color={theme.link} />
                  ) : isSettled(event, person) ? (
                    <Badge label="BETAALD" color={theme.good} />
                  ) : null}

                  {display === 'streepjes' ? (
                    // Een klein totaal, om een lange rij niet na te hoeven tellen.
                    <Text
                      style={{
                        color: waiting ? theme.accentText : theme.textDim,
                        fontSize: 14,
                        fontWeight: '600',
                      }}>
                      {count}
                    </Text>
                  ) : display === 'aantallen' ? (
                    <Text
                      style={{
                        color: waiting ? theme.accentText : theme.text,
                        fontSize: 18,
                        fontWeight: '700',
                      }}>
                      {count}
                    </Text>
                  ) : (
                    <Text style={{ color: theme.text, fontSize: 18, fontWeight: '700' }}>
                      {formatCents(total)}
                    </Text>
                  )}
                </View>
              </Card>
            </Pressable>
          );
          // De rondleiding wijst de naam aan waarvan hij daarna het scherm opent.
          // Niet de bovenste rij: de lijst staat op alfabet, en dan wees hij Imke
          // aan en opende hij Sanne.
          return person.id === tourPersonId ? (
            <TourTarget id={ANCHOR.person}>{row}</TourTarget>
          ) : (
            row
          );
        }}
      />

      <NameSuggestModal
        visible={adding === 'name'}
        candidates={nameCandidates}
        note={
          // In een groep zonder ledenlijst komen de voorstellen van dit toestel.
          group && !fromRoster
            ? manager
              ? 'De ledenlijst van de groep is nog leeg. Typ een naam, of vul eerst de ledenlijst bij Beheer › Ledenlijst.'
              : 'De ledenlijst van de groep is nog leeg. Typ een naam; de groepsbeheerder vult de ledenlijst.'
            : undefined
        }
        onCancel={() => setAdding(null)}
        onPick={(candidate) => {
          setAdding(null);
          if (fromRoster) {
            addRosterPeople(id, [
              { id: candidate.id, name: candidate.name, sectionId: null, removedAt: null },
            ]);
          } else {
            addPerson(id, candidate.name);
          }
        }}
        onNew={(name) => {
          setAdding(null);
          addPerson(id, name);
          // Een nieuwe naam wordt ook een Vaste naam, zodat hij de volgende keer een
          // voorstel is. In een groep met ledenlijst voegt een beheerder hem daar toe.
          if (!fromRoster) addDefaultPerson(name);
        }}
      />

      <GuestModal
        visible={adding === 'guest'}
        // Op een rekening kan een gast bij elk lid horen; op een evenement alleen
        // bij een lid dat uit de rekening is meegekomen.
        hosts={
          tab
            ? people.filter((person) => person.guestOf === null)
            : people.filter(isEventMember)
        }
        onTab={tab}
        onCancel={() => setAdding(null)}
        onSubmit={(guest) => {
          setAdding(null);
          const add = () =>
            addPerson(id, guest.name, {
              billing: guest.billing,
              guestOf: guest.guestOf,
              note: guest.note,
            });
          // Een naam die de app zelf bedacht ("Gast van Anne") mag dubbel.
          if (guest.named) addUnlessSame(guest.name, add);
          else add();
        }}
      />

      {/* Leden op een evenement komen uit de ledenlijst van de groep, met een
          filter per speltak. Zonder ledenlijst (geen groep, of nog leeg) zoals
          het was: uit de lopende rekening op dit toestel. Op een lege rekening
          opent de knop "Leden uit de ledenlijst" dit venster ook, om iedereen
          in één keer erop te zetten. */}
      <SavedPeoplePickerModal
        visible={adding === 'members' && fromRoster}
        people={rosterMembers}
        sections={roster?.sections ?? []}
        alreadyIn={event.people.map((person) => person.name)}
        onCancel={() => setAdding(null)}
        onSubmit={(names) => {
          // Namen zijn uniek in de ledenlijst (de database dwingt dat af), dus
          // terug naar het lid op naam is hier veilig.
          const wanted = new Set(names.map(nameKey));
          addRosterPeople(
            id,
            rosterMembers.filter((member) => wanted.has(nameKey(member.name)))
          );
          setAdding(null);
        }}
      />

      <MemberPickerModal
        visible={adding === 'members' && !fromRoster}
        tabs={tabs}
        alreadyIn={event.people.flatMap((person) => (person.memberId ? [person.memberId] : []))}
        onCancel={() => setAdding(null)}
        onSubmit={(members) => {
          addMembers(id, members);
          setAdding(null);
        }}
      />
    </Screen>
  );
}
