/**
 * Small building blocks reused across the screens, so the styling stays
 * consistent and the screens themselves stay readable.
 */

import { useFocusEffect } from 'expo-router';
import { ReactNode, useCallback, useState } from 'react';
import {
  Pressable,
  StyleProp,
  TextInput,
  View,
  ViewStyle,
} from 'react-native';

import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from './text';

import { useFooterHeight } from '@/lib/footer-height';
import { useAnchor } from '@/lib/tour';
import { font, radius, space, useTheme } from '@/theme';

/**
 * How wide the content is ever allowed to get.
 *
 * Every phone is narrower than this, so on a phone nothing changes at all. It
 * exists for the iPad, where letting a list of names stretch across thirteen
 * inches would leave a name at one edge and its total at the other, with a
 * hand's width of nothing between them. A column you can read in one glance
 * beats filling the glass.
 */
export const contentMaxWidth = 640;

export function Screen({
  children,
  header,
  footer,
}: {
  children: ReactNode;
  /** A TopBar: painted edge to edge, above the content column. */
  header?: ReactNode;
  footer?: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      {/* Outside the column, for the same reason as the footer below. */}
      {header}
      <View style={{ flex: 1, width: '100%', maxWidth: contentMaxWidth, alignSelf: 'center' }}>
        {children}
      </View>
      {/* Outside the column on purpose. A BottomBar paints a background and a
          top border, and a bar that stops two thirds of the way across an iPad
          looks like a rendering fault rather than a choice. It centres its own
          buttons instead. */}
      {footer}
    </View>
  );
}

/**
 * A fixed bar at the top of a screen, under the navigation header.
 *
 * The mirror of BottomBar, and there for the same reason: pass it to Screen's
 * `header`, not as a child. Its background and bottom border run the full
 * width of the glass, while what it holds stays in the content column. As a
 * child of Screen, the person screen's running total sat inside that column,
 * so on an iPad its bar stopped short of both edges.
 */
export function TopBar({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <View
      style={{
        backgroundColor: theme.card,
        borderBottomWidth: 1,
        borderBottomColor: theme.border,
      }}>
      <View
        style={{
          width: '100%',
          maxWidth: contentMaxWidth,
          alignSelf: 'center',
          paddingHorizontal: space.lg,
          paddingVertical: space.md,
        }}>
        {children}
      </View>
    </View>
  );
}

export function Card({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  return (
    <View
      style={[
        {
          backgroundColor: theme.card,
          borderRadius: radius.lg,
          borderWidth: 1,
          borderColor: theme.border,
          padding: space.lg,
        },
        style,
      ]}>
      {children}
    </View>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <Text
      style={{
        color: theme.textDim,
        fontSize: 13,
        fontWeight: '700',
        letterSpacing: 0.8,
        textTransform: 'uppercase',
        marginBottom: space.sm,
      }}>
      {children}
    </Text>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'danger';

export function Button({
  title,
  onPress,
  variant = 'primary',
  disabled = false,
  style,
  icon,
  tourId,
}: {
  title: string;
  onPress: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  /** Given the label colour, so the icon always matches the text beside it. */
  icon?: (color: string, size: number) => ReactNode;
  /**
   * Meldt deze knop aan bij de rondleiding, zodat die hem kan aanwijzen. Zie
   * lib/tour.ts; weglaten kost niets.
   */
  tourId?: string;
}) {
  const theme = useTheme();
  const anchor = useAnchor(tourId);
  const background =
    variant === 'primary' ? theme.accent : variant === 'danger' ? theme.danger : theme.chip;
  const color =
    variant === 'secondary' ? theme.text : variant === 'danger' ? theme.onDanger : theme.onAccent;

  return (
    <Pressable
      ref={anchor.ref}
      onLayout={anchor.onLayout}
      collapsable={false}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        {
          backgroundColor: background,
          borderRadius: radius.md,
          paddingVertical: 14,
          paddingHorizontal: space.md,
          flexDirection: 'row',
          gap: space.sm,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: disabled ? 0.4 : pressed ? 0.75 : 1,
        },
        style,
      ]}>
      {icon ? icon(color, 18) : null}
      {/* Two things can go wrong in a narrow button. A phrase like "Nieuw
          evenement" needs to wrap, and a single word like "Deelnemen" cannot
          wrap at all and would otherwise run straight past the edge. Allowing
          two lines handles the first; shrinking to fit handles the second. */}
      <Text
        numberOfLines={2}
        adjustsFontSizeToFit
        minimumFontScale={0.7}
        style={{ color, fontWeight: '700', fontSize: 15, flexShrink: 1, textAlign: 'center' }}>
        {title}
      </Text>
    </Pressable>
  );
}

/** The round -/+ controls used for counting. */
export function StepButton({
  icon,
  onPress,
  tone = 'neutral',
  disabled = false,
  tourId,
  label,
}: {
  /** Given the resolved foreground colour, so it reads on either tone. */
  icon: (color: string, size: number) => ReactNode;
  onPress: () => void;
  /** Wat VoiceOver en TalkBack voorlezen: de knop is alleen een icoon. */
  label: string;
  tone?: 'neutral' | 'accent';
  disabled?: boolean;
  /** Zie Button hierboven. */
  tourId?: string;
}) {
  const theme = useTheme();
  const anchor = useAnchor(tourId);
  return (
    <Pressable
      ref={anchor.ref}
      onLayout={anchor.onLayout}
      collapsable={false}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      hitSlop={6}
      style={({ pressed }) => ({
        // The brand icons carry their own ring, so drawing another circle
        // behind them gives a double outline. The icon is the button; the box
        // only exists to keep the tap target comfortable.
        width: 46,
        height: 46,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? 0.3 : pressed ? 0.55 : 1,
      })}>
      {icon(tone === 'accent' ? theme.accent : theme.textDim, 38)}
    </Pressable>
  );
}

export function Field({
  value,
  onChangeText,
  placeholder,
  keyboardType = 'default',
  autoFocus = false,
  onSubmitEditing,
  /** Meerdere regels, voor een idee of toelichting in plaats van een naam. */
  multiline = false,
  /** Voor een e-mailadres: geen hoofdletter vooraan en geen autocorrectie. */
  autoCapitalize,
  autoCorrect,
}: {
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  keyboardType?: 'default' | 'decimal-pad' | 'email-address';
  autoFocus?: boolean;
  onSubmitEditing?: () => void;
  multiline?: boolean;
  autoCapitalize?: 'none' | 'sentences';
  autoCorrect?: boolean;
}) {
  const theme = useTheme();
  return (
    <TextInput
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor={theme.textDim}
      keyboardType={keyboardType}
      autoCapitalize={autoCapitalize}
      autoCorrect={autoCorrect}
      autoFocus={autoFocus}
      onSubmitEditing={multiline ? undefined : onSubmitEditing}
      // Bij één regel sluit de returntoets het veld af; bij meerdere regels
      // moet diezelfde toets juist een nieuwe regel maken.
      returnKeyType={multiline ? 'default' : 'done'}
      multiline={multiline}
      textAlignVertical={multiline ? 'top' : 'center'}
      style={{
        ...(multiline ? { minHeight: 120 } : null),
        backgroundColor: theme.background,
        borderWidth: 1,
        borderColor: theme.border,
        borderRadius: radius.md,
        paddingHorizontal: space.md,
        paddingVertical: 12,
        fontSize: 16,
        color: theme.text,
        fontFamily: font.regular,
      }}
    />
  );
}

/**
 * Een leeg scherm: wat er (nog) niet is, en met `children` de knop om het te
 * krijgen. Iemand die de app voor het eerst ziet, moet hier zien wat hij doet.
 */
export function EmptyState({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  /** Knoppen onder de uitleg, op volle breedte. */
  children?: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={{ paddingVertical: space.xxl, alignItems: 'center', gap: space.xs }}>
      <Text style={{ color: theme.text, fontSize: 16, fontWeight: '600', textAlign: 'center' }}>
        {title}
      </Text>
      {hint ? (
        <Text style={{ color: theme.textDim, fontSize: 14, lineHeight: 20, textAlign: 'center' }}>
          {hint}
        </Text>
      ) : null}
      {children ? (
        <View style={{ alignSelf: 'stretch', gap: space.sm, marginTop: space.md }}>{children}</View>
      ) : null}
    </View>
  );
}

/** Een knop die eruitziet als een link, voor een tweede keuze onder een gewone knop. */
export function LinkButton({ title, onPress }: { title: string; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable onPress={onPress} hitSlop={10} style={{ alignSelf: 'center', paddingVertical: space.xs }}>
      <Text style={{ color: theme.link, fontSize: 14, fontWeight: '600', textAlign: 'center' }}>
        {title}
      </Text>
    </Pressable>
  );
}

/**
 * Extra space to leave at the bottom of a scrolling screen.
 *
 * Android draws the app behind the system navigation / gesture bar
 * ("edge-to-edge"), so the last item would otherwise sit underneath it.
 */
export function useBottomInset(): number {
  return useSafeAreaInsets().bottom;
}

/**
 * A fixed bar at the bottom of a screen, clear of the system navigation bar.
 *
 * Pass it to Screen's `footer`, not as a child: the background and the top
 * border run the full width of the glass, while the buttons themselves stay in
 * the same column as the content above them.
 */
export function BottomBar({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  // De strook "Ongedaan maken" ligt hier boven, niet eroverheen. Alleen het
  // scherm dat voor staat telt: een scherm eronder in de stapel houdt zijn
  // balk, maar is niet te zien.
  const [height, setHeight] = useState(0);
  const setFooterHeight = useFooterHeight((state) => state.setHeight);
  useFocusEffect(
    useCallback(() => {
      setFooterHeight(height);
      return () => setFooterHeight(0);
    }, [height, setFooterHeight])
  );
  return (
    <View
      onLayout={(event) => setHeight(Math.round(event.nativeEvent.layout.height))}
      style={{
        borderTopWidth: 1,
        borderTopColor: theme.border,
        backgroundColor: theme.card,
      }}>
      <View
        style={{
          width: '100%',
          maxWidth: contentMaxWidth,
          alignSelf: 'center',
          flexDirection: 'row',
          gap: space.sm,
          paddingHorizontal: space.lg,
          paddingTop: space.lg,
          paddingBottom: space.lg + insets.bottom,
        }}>
        {children}
      </View>
    </View>
  );
}

/** Header button, inset from the screen edge so it is never clipped. */
export function HeaderButton({ title, onPress }: { title: string; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable onPress={onPress} hitSlop={12} style={{ paddingHorizontal: space.sm }}>
      {/* One line, so a long word cannot push the title out of the header. */}
      <Text numberOfLines={1} style={{ color: theme.link, fontSize: 15, fontWeight: '600' }}>
        {title}
      </Text>
    </Pressable>
  );
}
