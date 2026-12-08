import { Stack, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Text } from '@/components/text';

import { ListScreen } from '@/components/list-screen';
import { useNewList } from '@/components/new-list';
import { DropdownMenu, MenuButton, useDropdown, useGlobalItems } from '@/components/menu';
import { Button, LinkButton, Screen } from '@/components/ui';
import { UpdateBar } from '@/components/update-bar';
import { useBackupActions } from '@/components/use-backup';
import { canStartLists, useBeheerAccess } from '@/lib/beheer-access';
import { useHomeList, useStore } from '@/lib/store';
import { isSyncConfigured } from '@/lib/supabase';
import { useStartTour, useTour } from '@/lib/tour';
import { useGroupSync } from '@/lib/use-group-sync';
import { space, useTheme } from '@/theme';

/**
 * De eerste keer: een toestel zonder groep en zonder lijsten.
 *
 * Iemand die streepje nog nooit heeft gezien, moet hier snappen wat de app is
 * en wat een groep is, en bij elke knop voor wie hij is. De groep is de basis
 * van streepje, dus daar begint het: meedoen met de groep van de barploeg, of
 * er een maken. Klein eronder kan het ook zonder groep, voor een iPad die op de
 * eerste dag geen verbinding heeft; een lijst van zo'n toestel gaat later met
 * "Zet in de groep" alsnog de groep in.
 *
 * Hier nog geen rondleiding: die begint pas als er een echte lijst op het
 * beginscherm staat (zie HomeScreen).
 */
function WelcomeScreen({ onSkip }: { onSkip: () => void }) {
  const theme = useTheme();
  const router = useRouter();

  return (
    <Screen>
      <Stack.Screen options={{ title: 'streepje' }} />
      <View style={{ flex: 1, justifyContent: 'center', padding: space.xl, gap: space.md }}>
        <Text style={{ color: theme.text, fontSize: 22, fontWeight: '700', textAlign: 'center' }}>
          Welkom bij streepje
        </Text>
        <Text
          style={{
            color: theme.textDim,
            fontSize: 15,
            lineHeight: 22,
            textAlign: 'center',
            marginBottom: space.md,
          }}>
          De streeplijst van de bar, op een telefoon of iPad. De barploeg werkt samen in één groep:
          wat iemand turft, zien de anderen meteen.
        </Text>
        <Button title="Meedoen met een groepscode" onPress={() => router.push('/groep/meedoen')} />
        <Hint>De code of QR krijg je van de groepsbeheerder.</Hint>
        <Button
          title="Groep maken"
          variant="secondary"
          onPress={() => router.push({ pathname: '/groep', params: { maken: '1' } })}
        />
        <Hint>Heeft je vereniging nog geen groep? Begin hier.</Hint>
        <View style={{ marginTop: space.lg, gap: space.xs }}>
          <LinkButton title="Zonder groep beginnen" onPress={onSkip} />
          <Hint>Alleen op dit toestel. Later alsnog in een groep kan.</Hint>
        </View>
      </View>
    </Screen>
  );
}

/** Een regel uitleg onder een knop. */
function Hint({ children }: { children: string }) {
  const theme = useTheme();
  return (
    <Text
      style={{
        color: theme.textDim,
        fontSize: 13,
        lineHeight: 18,
        textAlign: 'center',
        marginTop: -space.xs,
      }}>
      {children}
    </Text>
  );
}

/**
 * Een toestel zonder lopende rekening.
 *
 * Een verse telefoon, of een die alleen evenementen heeft. Met opzet geen
 * rekening die vanzelf wordt aangemaakt: wie met de groep meedoet heeft er
 * anders meteen een lege tweede naast die van de groep. Eén tik op de knop is
 * genoeg om er zelf een te beginnen.
 *
 * Mag dit toestel geen lijsten starten (een gewoon lid van een groep, zie
 * beheer-access.ts), dan zegt het scherm wie dat doet en haalt het de lijsten
 * van de groep opnieuw op.
 */
function NoListScreen() {
  const theme = useTheme();
  const router = useRouter();
  const eventCount = useStore((state) => state.events.filter((event) => !event.demo).length);
  const group = useStore((state) => state.group);
  const createEvent = useStore((state) => state.createEvent);
  const { shareIntoGroup, syncGroup, fetching } = useGroupSync();
  const newList = useNewList();
  const menu = useDropdown();
  const items = useGlobalItems();
  const backup = useBackupActions();
  const mayStart = canStartLists(useBeheerAccess());
  // Alleen voor deze keer: wie "Zonder groep beginnen" kiest, krijgt de vraag
  // bij een volgende start weer, zolang er nog niets is.
  const [skipped, setSkipped] = useState(false);

  if (isSyncConfigured && !group && eventCount === 0 && !skipped) {
    return <WelcomeScreen onSkip={() => setSkipped(true)} />;
  }

  const toLists =
    eventCount > 0 ? (
      <Button
        title={eventCount === 1 ? 'Naar je evenement' : `Naar je ${eventCount} lijsten`}
        variant="secondary"
        onPress={() => router.push('/lists')}
      />
    ) : null;

  return (
    <Screen footer={<UpdateBar bottom />}>
      <Stack.Screen
        options={{
          title: 'streepje',
          headerRight: () => <MenuButton onOpen={menu.open} />,
        }}
      />

      <View style={{ flex: 1, justifyContent: 'center', padding: space.xl, gap: space.md }}>
        {mayStart ? (
          <>
            <Title>Nog geen lijst</Title>
            <Body>
              {`Begin met een lopende rekening voor de gewone baravonden: alles gaat op de factuur van de penningmeester.${
                group ? ` De andere toestellen in ${group.name} zien hem meteen.` : ''
              }`}
            </Body>
            <Button
              title="Lopende rekening starten"
              onPress={() => {
                // De lijst verschijnt vanzelf: het beginscherm kiest de nieuwste
                // rekening zodra er een is.
                const id = createEvent('', 'tab');
                void shareIntoGroup(id);
              }}
            />
            {/* Zonder lijst bestaat Alle lijsten (met Nieuw) nog niet, dus zonder
                deze knop kon een toestel zonder rekening geen evenement maken. Gaat
                via dezelfde weg als Nieuw: meteen in de groep, en daarna open. */}
            <Button title="Evenement maken" variant="secondary" onPress={newList.start} />
            <Hint>Voor een feest of een weekend weg; betalen kan er ter plekke.</Hint>
            {isSyncConfigured && !group ? (
              <Button
                title="Meedoen met een groep"
                variant="secondary"
                onPress={() => router.push('/groep/meedoen')}
              />
            ) : null}
            {toLists}
            {/* Een nieuwe iPad die de oude vervangt, begint hier. */}
            <View style={{ marginTop: space.sm }}>
              <LinkButton
                title={backup.busy ? 'Bezig…' : 'Bewaarbestand terugzetten'}
                onPress={() => {
                  if (!backup.busy) void backup.restoreFromFile();
                }}
              />
            </View>
          </>
        ) : (
          <>
            <Title>{group ? `Nog geen lijst in ${group.name}` : 'Nog geen lijst'}</Title>
            <Body>
              Een lijst start de groepsbeheerder, bijvoorbeeld op de bar-iPad. Zodra er een is, staat
              hij hier vanzelf.
            </Body>
            <Button
              title={fetching ? 'Ophalen…' : 'Opnieuw ophalen'}
              disabled={fetching || !group}
              onPress={() => void syncGroup()}
            />
            {toLists}
          </>
        )}
      </View>

      <DropdownMenu top={menu.top} items={items} onClose={menu.close} />
      {newList.modal}
    </Screen>
  );
}

function Title({ children }: { children: string }) {
  const theme = useTheme();
  return (
    <Text style={{ color: theme.text, fontSize: 20, fontWeight: '700', textAlign: 'center' }}>
      {children}
    </Text>
  );
}

function Body({ children }: { children: string }) {
  const theme = useTheme();
  return (
    <Text
      style={{
        color: theme.textDim,
        fontSize: 15,
        lineHeight: 22,
        textAlign: 'center',
        marginBottom: space.md,
      }}>
      {children}
    </Text>
  );
}

/**
 * Het beginscherm: de lopende streeplijst, meteen open.
 *
 * De app begon als vervanging van één papieren streeplijst achter de bar, en zo
 * hoort hij ook te openen: in die lijst, niet in een overzicht van lijsten. Dat
 * overzicht staat op /lists, via het menu.
 *
 * Welke lijst het is staat bij `useHomeList` in de opslag. Is er geen, dan
 * komt de lege staat hierboven.
 */
export default function HomeScreen() {
  const home = useHomeList();
  const tourSeen = useStore((state) => state.tourSeen);
  const removeDemoEvents = useStore((state) => state.removeDemoEvents);
  const hasDemo = useStore((state) => state.events.some((event) => event.demo));
  const tourActive = useTour((state) => state.active);
  const startTour = useStartTour();

  // Lijsten van de groep ophalen zodra dit scherm in beeld komt, voor wie
  // meedoet aan de barploeg. Zie use-group-sync.ts.
  useGroupSync(true);

  /**
   * De rondleiding, de eerste keer dat er een echte lijst op dit scherm staat.
   *
   * Niet al bij het welkom of op het lege scherm: stap 1 zegt "zo opent de
   * app", en dat klopt pas als hij ook zo opent. Een nieuw toestel ziet dus
   * eerst het welkom en de groep, en daarna pas de rondleiding.
   *
   * Vanaf hier en niet vanuit de wortel van de app: dit is het eerste scherm
   * dat er staat, dus de navigatie is klaar om ernaartoe te varen. De vlag
   * gaat pas om als de rondleiding klaar is, dus wie halverwege wegdrukt
   * krijgt hem de volgende keer nog een keer.
   */
  useEffect(() => {
    if (!tourSeen && home) startTour();
  }, [tourSeen, home, startTour]);

  /**
   * De voorbeeldlijst van de rondleiding opruimen.
   *
   * Hier, omdat de rondleiding hier eindigt en dit scherm dus toch in beeld
   * komt: opruimen terwijl een scherm van die lijst nog staat zou dat scherm
   * "bestaat niet meer" laten zeggen. Het is meteen het vangnet -- blijft er
   * ooit een voorbeeldlijst achter, dan is hij bij het eerstvolgende bezoek
   * aan het beginscherm alsnog weg.
   */
  useEffect(() => {
    if (!tourActive && hasDemo) removeDemoEvents();
  }, [tourActive, hasDemo, removeDemoEvents]);

  // De key zorgt dat een andere rekening (na het verwijderen van de vorige)
  // met een schone lijst begint in plaats van de open vensters over te nemen.
  return home ? <ListScreen key={home.id} id={home.id} /> : <NoListScreen />;
}
