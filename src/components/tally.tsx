/**
 * Een rijtje streepjes, zoals op de papieren streeplijst: vier rechtop en de
 * vijfde er schuin doorheen, in groepjes van vijf naast elkaar.
 *
 * Getekend als vector, zoals de iconen: scherp op elke dichtheid en in elke
 * kleur. Een groep die vol is krijgt zijn schuine streep; de laatste groep
 * heeft alleen de streepjes die er zijn.
 */

import { useState } from 'react';
import { View } from 'react-native';
import Svg, { Line } from 'react-native-svg';

import { STREPEN_PER_RIJ } from '@/lib/periods';

const HEIGHT = 22;
const GAP = 6;
const STROKE = 2.4;
/** De breedte van een volle groep, en de ruimte tussen twee groepen. */
const FULL_WIDTH = GAP * 4 + 4;
const BETWEEN = 6;
/** Zo breed is een hele rij op ware grootte. */
const GROUPS_PER_ROW = STREPEN_PER_RIJ / 5;
const ROW_WIDTH = GROUPS_PER_ROW * FULL_WIDTH + (GROUPS_PER_ROW - 1) * BETWEEN;

function Group({ marks, color, scale }: { marks: number; color: string; scale: number }) {
  const full = marks === 5;
  const width = full ? FULL_WIDTH : GAP * marks + 2;
  return (
    <Svg width={width * scale} height={HEIGHT * scale} viewBox={`0 0 ${width} ${HEIGHT}`}>
      {Array.from({ length: Math.min(marks, 4) }, (_, index) => (
        <Line
          key={index}
          x1={3 + index * GAP}
          y1={2}
          x2={3 + index * GAP}
          y2={HEIGHT - 2}
          stroke={color}
          strokeWidth={STROKE}
          strokeLinecap="round"
        />
      ))}
      {full ? (
        <Line
          x1={1}
          y1={HEIGHT - 5}
          x2={width - 1}
          y2={5}
          stroke={color}
          strokeWidth={STROKE}
          strokeLinecap="round"
        />
      ) : null}
    </Svg>
  );
}

export function Tally({ count, color }: { count: number; color: string }) {
  // De breedte die er is; 0 zolang het scherm nog niet gemeten heeft.
  const [available, setAvailable] = useState(0);
  const marks = Math.max(0, Math.floor(count));
  if (marks === 0) return null;

  const rows = Math.ceil(marks / STREPEN_PER_RIJ);
  // Op een telefoon worden de streepjes kleiner, zodat een rij van vijftig op
  // elk toestel op één regel staat. Nooit groter dan ware grootte. Twee punten
  // speling, omdat het scherm elk groepje op hele beeldpunten afrondt.
  const scale = available > 0 ? Math.min(1, (available - 2) / ROW_WIDTH) : 1;

  // Elke vijftig begint op een nieuwe regel, zoals op papier.
  return (
    <View
      onLayout={(event) => setAvailable(event.nativeEvent.layout.width)}
      // Een schermlezer ziet alleen lijntjes; zo hoort hij het aantal.
      accessible
      accessibilityRole="image"
      accessibilityLabel={marks === 1 ? '1 streepje' : `${marks} streepjes`}
      style={{ alignSelf: 'stretch', gap: 6 }}>
      {Array.from({ length: rows }, (_, row) => {
        const inRow = Math.min(STREPEN_PER_RIJ, marks - row * STREPEN_PER_RIJ);
        const groups = Math.ceil(inRow / 5);
        return (
          <View
            key={row}
            style={{
              flexDirection: 'row',
              // Alleen nog afbreken zolang er niet gemeten is.
              flexWrap: available > 0 ? 'nowrap' : 'wrap',
              gap: BETWEEN * scale,
              alignItems: 'center',
            }}>
            {Array.from({ length: groups }, (_, index) => (
              <Group
                key={index}
                marks={index === groups - 1 ? inRow - index * 5 : 5}
                color={color}
                scale={scale}
              />
            ))}
          </View>
        );
      })}
    </View>
  );
}
