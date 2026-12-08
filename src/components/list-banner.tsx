/**
 * Wat er bovenaan een lijst staat als er iets met de lijst zelf aan de hand is:
 * hij is afgesloten, of iemand heeft zijn rijen vol en het is tijd voor een
 * nieuwe. Is er niets, dan staat er niets.
 *
 * De knoppen zijn er alleen op een beheertoestel en vragen de correctiecode:
 * dit scherm is dat van de bar, en niet achter de beheercode.
 */

import { View } from 'react-native';

import { Text } from '@/components/text';
import { Button, Card } from '@/components/ui';
import type { useListActions } from '@/components/use-list-actions';
import { fullPerson } from '@/lib/periods';
import { isAdminDevice } from '@/lib/pin';
import { useHomeList } from '@/lib/store';
import type { AppEvent } from '@/lib/types';
import { space, useTheme } from '@/theme';

export function ListBanner({
  event,
  counted,
  actions,
}: {
  event: AppEvent;
  /** De lijst met de nog wachtende strepen erbij, zoals het scherm hem telt. */
  counted: AppEvent;
  /** Van het scherm zelf, dat ook de vensters ervan toont. */
  actions: ReturnType<typeof useListActions>;
}) {
  const theme = useTheme();
  const home = useHomeList();
  const tab = event.kind === 'tab';
  const admin = isAdminDevice(event);
  // Is er al een open rekening om mee verder te gaan, dan hoeft er geen nieuwe.
  const next = tab && home && !home.closed && home.id !== event.id ? home : null;
  const full = !event.closed && !next && !event.demo ? fullPerson(counted) : null;

  if (!event.closed && !full) return null;

  const title = full ? `${full.name} heeft twee rijen vol` : 'Afgesloten';
  const text = full
    ? admin
      ? 'Tijd voor een nieuwe lijst.'
      : 'Tijd voor een nieuwe lijst. Dat doet een beheerder.'
    : // Wie hier voor het eerst komt, moet weten wat er nu gebeurt: waar wel
      // gestreept wordt, of wie de volgende lijst start.
      `Hier kan niet meer gestreept worden; alles blijft te lezen, en betalen en exporteren werken nog.${
        next
          ? ` Er wordt nu gestreept op ${next.name}.`
          : !tab
            ? ''
            : admin
              ? ' Start de volgende lijst om weer te turven.'
              : ' Zodra een beheerder de volgende lijst start, opent de app daarin.'
      }`;

  return (
    <Card
      style={{
        gap: space.sm,
        borderColor: full ? theme.accent : theme.textDim,
        borderWidth: full ? 2 : 1,
      }}>
      <Text style={{ color: theme.text, fontSize: 16, fontWeight: '700' }}>{title}</Text>
      <Text style={{ color: theme.textDim, fontSize: 13, lineHeight: 19 }}>{text}</Text>
      {admin && (full || tab) ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          {next ? null : (
            <Button
              title="Nieuwe lijst starten"
              onPress={() => actions.startNext({ code: true })}
              style={{ flexGrow: 1 }}
            />
          )}
          <Button
            title={full ? 'Alleen afsluiten' : 'Heropenen'}
            variant="secondary"
            onPress={full ? () => actions.close({ code: true }) : actions.reopen}
            style={{ flexGrow: 1 }}
          />
        </View>
      ) : null}
    </Card>
  );
}
