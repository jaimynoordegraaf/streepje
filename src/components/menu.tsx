/**
 * Het menu achter de drie puntjes in de kop.
 *
 * Alles wat niet turven is -- delen, beheer, andere lijsten, instellingen --
 * zit hierachter, zodat het scherm zelf alleen de lijst is.
 *
 * Met opzet geen native menu (zoals de UIMenu van iOS): dat is een bibliotheek
 * met native code, en wat native is kan niet met `eas update` mee maar vraagt
 * een nieuwe winkelversie. Dit is gewoon een Modal, en een Modal doet op beide
 * platforms hetzelfde, inclusief de terugknop van Android die hem sluit.
 *
 * Het menu heeft twee lagen. Wat de barploeg nodig heeft staat bovenaan en is
 * open. Daaronder staat één item, Beheer, achter de beheercode (zie
 * components/beheer-gate.tsx). Totalen, logboek, delen, deze lijst, dit toestel
 * en alle lijsten staan op de Beheer-pagina (components/beheer-page.tsx).
 *
 * De staat van het menu (open of dicht) hoort in het scherm, niet in de kop.
 * Een `headerRight: () => <...>` is bij elke render van het scherm een nieuw
 * onderdeel, en een onderdeel dat zichzelf steeds opnieuw opbouwt vergeet dat
 * het openstond. Daarom is `MenuButton` hier alleen de knop, en hangt
 * `DropdownMenu` onderaan in het scherm.
 */

import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Modal, Platform, Pressable, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useBeheerGate } from '@/components/beheer-gate';
import { Text } from '@/components/text';
import { whenAlertClosed } from '@/components/modals';
import { useAnchor } from '@/lib/tour';
import { radius, space, useTheme } from '@/theme';

export type DropdownItem = {
  label: string;
  /** Een regel eronder, bijvoorbeeld de stand van het delen. */
  hint?: string;
  /** De regel eronder in het rood: iets wat aandacht vraagt. */
  hintAlert?: boolean;
  onPress: () => void;
  /** Een scheidingslijn boven dit item, om groepen uit elkaar te houden. */
  separated?: boolean;
  /** Een kopje boven dit item: het begin van een nieuw blok. Zet ook een lijn. */
  heading?: string;
  /** Achter de beheercode. Zie `gate` in DropdownMenu. */
  locked?: boolean;
};

/** Open/dicht en waar het menu hangt. `top` is de onderkant van de knop. */
export function useDropdown() {
  const [top, setTop] = useState<number | null>(null);
  const close = useCallback(() => setTop(null), []);
  return { top, open: setTop, close };
}

/**
 * De drie puntjes. Op iOS liggend, op Android staand: zoals elk platform het
 * zelf tekent, zodat het meteen als menu wordt herkend.
 *
 * `alert` zet er een puntje bij. Voor wat in het menu zelf niet opvalt maar
 * wel aandacht vraagt, zoals een lijst die niet meer synchroniseert.
 */
export function MenuButton({
  onOpen,
  alert = false,
  tourId,
}: {
  onOpen: (top: number) => void;
  alert?: boolean;
  /** Zie Button in ui.tsx: meldt de knop aan bij de rondleiding. */
  tourId?: string;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const anchor = useAnchor(tourId);

  const press = () => {
    // De plek van de knop op het scherm, zodat het menu er recht onder hangt.
    // Lukt meten niet, dan is de statusbalk plus een gewone kop de beste gok.
    const fallback = insets.top + 56;
    if (!anchor.ref.current) return onOpen(fallback);
    anchor.ref.current.measureInWindow((_x, y, _w, height) =>
      onOpen(height > 0 ? y + height : fallback)
    );
  };

  const dot = { width: 4, height: 4, borderRadius: 2, backgroundColor: theme.text };

  return (
    <Pressable
      ref={anchor.ref}
      onLayout={anchor.onLayout}
      collapsable={false}
      onPress={press}
      hitSlop={10}
      accessibilityRole="button"
      accessibilityLabel="Menu"
      style={({ pressed }) => ({
        width: 36,
        height: 36,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.55 : 1,
      })}>
      <View style={{ flexDirection: Platform.OS === 'ios' ? 'row' : 'column', gap: 4 }}>
        <View style={dot} />
        <View style={dot} />
        <View style={dot} />
      </View>
      {alert ? (
        <View
          style={{
            position: 'absolute',
            top: 3,
            right: 3,
            width: 9,
            height: 9,
            borderRadius: 5,
            backgroundColor: theme.danger,
          }}
        />
      ) : null}
    </Pressable>
  );
}

export function DropdownMenu({
  top,
  items,
  onClose,
}: {
  top: number | null;
  items: DropdownItem[];
  onClose: () => void;
}) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  /**
   * Het slot op het item Beheer (zie beheer-gate.tsx). Een groepsbeheerder
   * geeft de groepsbeheercode, een toestel zonder groep de correctiecode van
   * zijn eigen lijst. Een gewoon groepslid komt zonder code binnen, maar de
   * Beheer-pagina laat hem dan alleen het kleine deel zien. Na een goede code
   * staat het twee minuten open (het venster van pin.ts).
   */
  const beheer = useBeheerGate('Beheer', 'open');

  const choose = (item: DropdownItem) => {
    onClose();
    // Pas als het menu echt weg is. Een scherm of een venster openen terwijl
    // een Modal nog wegglijdt faalt op iOS stilletjes; zie whenAlertClosed.
    whenAlertClosed(() => (item.locked ? beheer.gate(item.onPress) : item.onPress()));
  };

  return (
    <>
    <Modal
      visible={top !== null}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}>
      {/* Een tik naast het menu sluit het. Geen verduistering: het is een
          menu, geen venster, en de lijst eronder blijft leesbaar. */}
      <Pressable style={{ flex: 1 }} onPress={onClose}>
        <View
          style={{
            position: 'absolute',
            top: (top ?? 0) + space.xs,
            right: space.md,
            minWidth: 230,
            maxWidth: Math.min(320, width - space.md * 2),
            backgroundColor: theme.card,
            borderRadius: radius.lg,
            borderWidth: 1,
            borderColor: theme.border,
            paddingVertical: space.xs,
            // Een schaduw op iOS, hoogte op Android: de een kent het andere niet.
            shadowColor: '#000',
            shadowOpacity: 0.18,
            shadowRadius: 14,
            shadowOffset: { width: 0, height: 6 },
            elevation: 8,
          }}>
          {items.map((item, index) => (
            <View key={item.label}>
              {(item.separated || item.heading) && index > 0 ? (
                <View
                  style={{ height: 1, backgroundColor: theme.border, marginVertical: space.xs }}
                />
              ) : null}
              {item.heading ? (
                <Text
                  style={{
                    color: theme.textDim,
                    fontSize: 11,
                    fontWeight: '700',
                    letterSpacing: 0.8,
                    textTransform: 'uppercase',
                    paddingHorizontal: space.lg,
                    paddingTop: space.xs,
                  }}>
                  {item.heading}
                </Text>
              ) : null}
              <Pressable
                onPress={() => choose(item)}
                accessibilityRole="menuitem"
                style={({ pressed }) => ({
                  paddingVertical: space.md,
                  paddingHorizontal: space.lg,
                  backgroundColor: pressed ? theme.chip : 'transparent',
                })}>
                <Text style={{ color: theme.text, fontSize: 16, fontWeight: '600' }}>
                  {item.label}
                </Text>
                {item.hint ? (
                  <Text
                    style={{
                      color: item.hintAlert ? theme.danger : theme.textDim,
                      fontSize: 12,
                      marginTop: 2,
                      fontWeight: item.hintAlert ? '700' : '400',
                    }}>
                    {item.hint}
                  </Text>
                ) : null}
              </Pressable>
            </View>
          ))}
        </View>
      </Pressable>
    </Modal>

    {beheer.modal}
    </>
  );
}

/**
 * Het menu van het lege beginscherm, waar nog geen lijst is: alleen Beheer.
 *
 * Met een lijst bouwt het lijstscherm zijn eigen Beheer-item (het hoort bij die
 * lijst, en kent de stand van het delen). Zonder lijst opent Beheer met alleen
 * wat voor het toestel geldt. Het slot is hetzelfde: in een groep beslist
 * groepsbeheer, zonder groep en zonder lijst is er niets te beveiligen.
 */
export function useGlobalItems(): DropdownItem[] {
  const router = useRouter();
  return [{ label: 'Beheer', onPress: () => router.push('/beheer'), locked: true }];
}
