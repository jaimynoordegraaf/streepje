/**
 * The streepje icon set, generated from the supplied SVGs.
 *
 * Drawn as vectors rather than shipped as images: they scale to any density
 * without blurring, and they take their colour from the caller, so the same
 * icon works on a light card and inside a filled orange button.
 *
 * To change one, replace its SVG and re-run the generator that produced this
 * file; do not hand-edit the path data.
 */

import Svg, { Circle, Path } from 'react-native-svg';

type IconProps = {
  size?: number;
  /** Any colour token; icons are single-colour by design. */
  color: string;
};

export function BackIcon({ size = 24, color }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 120 120">
      <Path d="M80.94,20.52c-1.32-1.32-3.47-1.32-4.79,0l-37.08,37.08c-1.32,1.32-1.32,3.47,0,4.79l37.08,37.08c.66.66,1.53.99,2.4.99s1.73-.33,2.4-.99c1.32-1.32,1.32-3.47,0-4.79l-34.68-34.68,34.68-34.68c1.32-1.32,1.32-3.47,0-4.79Z" fill={color} />
    </Svg>
  );
}

export function CheckIcon({ size = 24, color }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 120 120">
      <Path d="M60,17.78c-23.28,0-42.22,18.94-42.22,42.22s18.94,42.22,42.22,42.22,42.22-18.94,42.22-42.22-18.94-42.22-42.22-42.22ZM60,95.44c-19.54,0-35.44-15.9-35.44-35.44s15.9-35.44,35.44-35.44,35.44,15.9,35.44,35.44-15.9,35.44-35.44,35.44Z" fill={color} />
      <Path d="M76.98,39.2c-1.72-.73-3.71.07-4.45,1.79l-13.99,32.83-12.75-18.97c-1.04-1.55-3.15-1.97-4.7-.92-1.55,1.04-1.97,3.15-.92,4.7l16.23,24.15c.63.94,1.69,1.5,2.81,1.5.11,0,.21,0,.32-.02,1.24-.12,2.31-.9,2.8-2.05l16.44-38.57c.73-1.72-.07-3.71-1.79-4.45Z" fill={color} />
    </Svg>
  );
}

export function CrossIcon({ size = 24, color }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 120 120">
      <Path d="M74.34,20.29c-21.89-7.91-46.14,3.47-54.05,25.37-7.91,21.9,3.47,46.14,25.37,54.05,4.72,1.7,9.55,2.51,14.3,2.51,17.29,0,33.54-10.71,39.75-27.88,7.91-21.89-3.47-46.14-25.37-54.05ZM93.33,72.04c-6.64,18.38-26.99,27.93-45.37,21.29-18.38-6.64-27.93-26.99-21.29-45.37,5.21-14.42,18.85-23.4,33.37-23.4,3.99,0,8.04.68,12,2.11,18.38,6.64,27.93,26.99,21.29,45.37Z" fill={color} />
      <Path d="M78.51,41.61c-1.32-1.33-3.47-1.33-4.79-.01l-13.66,13.58-13.38-13.86c-1.3-1.35-3.45-1.38-4.79-.08-1.35,1.3-1.38,3.45-.08,4.79l13.45,13.93-13.73,13.65c-1.33,1.32-1.33,3.47-.01,4.79.66.67,1.53,1,2.4,1s1.73-.33,2.39-.99l13.66-13.58,13.38,13.86c.67.69,1.55,1.03,2.44,1.03s1.7-.32,2.35-.95c1.35-1.3,1.38-3.45.08-4.79l-13.45-13.93,13.73-13.65c1.33-1.32,1.33-3.47.01-4.79Z" fill={color} />
    </Svg>
  );
}

/**
 * Plus en min in de ring van Check- en CrossIcon, voor turven.
 *
 * Voorlopig met de hand getekend in dezelfde maat (ring van 42 op 120, lijn
 * van bijna 7), om te zien of plus en min beter lezen dan vinkje en kruisje.
 * Valt de keuze erop, dan horen ze als SVG in de huisstijl te komen.
 */
export function PlusIcon({ size = 24, color }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 120 120">
      <Circle cx={60} cy={60} r={38.8} stroke={color} strokeWidth={6.8} fill="none" />
      <Path d="M60,40V80M40,60H80" stroke={color} strokeWidth={6.8} strokeLinecap="round" />
    </Svg>
  );
}

export function MinusIcon({ size = 24, color }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 120 120">
      <Circle cx={60} cy={60} r={38.8} stroke={color} strokeWidth={6.8} fill="none" />
      <Path d="M40,60H80" stroke={color} strokeWidth={6.8} strokeLinecap="round" />
    </Svg>
  );
}

export function CartIcon({ size = 24, color }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 120 120">
      <Path d="M105.75,45.18c-5.85-1.01-11.72-1.81-17.59-2.43,0,0-.01,0-.02,0,0,0-.02,0-.03,0-1.26-.13-2.52-.25-3.78-.36l7.95-19.96c.69-1.74-.16-3.71-1.89-4.4-1.74-.69-3.71.15-4.4,1.89l-8.73,21.91c-2.66-.17-5.32-.29-7.98-.38-.03,0-.06-.01-.1-.01-.03,0-.05,0-.08,0-5.89-.2-11.79-.21-17.69-.02-.03,0-.06,0-.09,0-.04,0-.07.01-.11.01-2.83.09-5.65.22-8.48.4l-8.73-21.91c-.69-1.74-2.67-2.59-4.4-1.89-1.74.69-2.59,2.66-1.89,4.4l7.96,19.96c-1.08.1-2.15.2-3.23.31-.03,0-.05,0-.08,0-.02,0-.03,0-.05.01-6.03.62-12.06,1.44-18.06,2.48-.89.15-1.68.65-2.2,1.39-.52.74-.72,1.65-.57,2.53l8.72,50.32c.28,1.62,1.69,2.81,3.34,2.81h15.35s0,0,0,0c0,0,0,0,0,0h42.7s0,0,0,0c0,0,0,0,0,0h14.84c1.65,0,3.06-1.19,3.34-2.81l8.72-50.32c.15-.89-.05-1.8-.57-2.53-.52-.73-1.31-1.23-2.2-1.39ZM97.96,70.29h-9.62l2.38-20.44c3.51.41,7.02.9,10.53,1.45l-3.29,18.99ZM71.18,95.45l.47-18.38h9.08l-2.14,18.38h-7.41ZM41.92,95.45l-2.14-18.38h9.08l.47,18.38h-7.41ZM48.12,48.32l.57,21.97h-9.69l-2.47-21.18c3.86-.35,7.73-.61,11.59-.79ZM55.64,77.07h9.23l-.47,18.38h-8.28l-.47-18.38ZM71.83,70.29l.57-21.94c3.87.18,7.73.45,11.59.81l-2.46,21.14h-9.69ZM65.62,48.1l-.57,22.18h-9.58l-.57-22.2c3.58-.07,7.15-.06,10.73.01ZM29.78,49.79l2.39,20.49h-10.13l-3.29-18.99c3.67-.58,7.35-1.08,11.03-1.51ZM23.21,77.07h9.74l2.14,18.38h-8.7l-3.19-18.38ZM93.6,95.45h-8.19l2.14-18.38h9.23l-3.19,18.38Z" fill={color} />
    </Svg>
  );
}
