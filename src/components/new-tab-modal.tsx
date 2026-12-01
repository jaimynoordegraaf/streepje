/**
 * De volgende lopende rekening: de naam, en wat er van de vorige meegaat.
 */

import { useEffect, useState } from 'react';
import { Modal, ScrollView, Switch, View } from 'react-native';

import { Backdrop } from '@/components/modals';
import { Text } from '@/components/text';
import { Button, Field } from '@/components/ui';
import { space, useTheme } from '@/theme';

export type NewTabChoice = {
  name: string;
  members: boolean;
  menu: boolean;
  code: boolean;
  closePrevious: boolean;
};

function Toggle({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint?: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: theme.text, fontSize: 15, fontWeight: '600' }}>{label}</Text>
        {hint ? (
          <Text style={{ color: theme.textDim, fontSize: 12, marginTop: 2 }}>{hint}</Text>
        ) : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        accessibilityLabel={label}
        trackColor={{ true: theme.accent, false: theme.border }}
        // Anders is de knop op Android groen-blauw van zichzelf.
        thumbColor="#FFFFFF"
      />
    </View>
  );
}

export function NewTabModal({
  visible,
  initialName,
  previousName,
  hasCode,
  canClose,
  onCancel,
  onSubmit,
}: {
  visible: boolean;
  initialName: string;
  previousName: string;
  /** Heeft de vorige lijst een correctiecode om mee te nemen? */
  hasCode: boolean;
  /** Staat de vorige nog open, en mag dit toestel hem afsluiten? */
  canClose: boolean;
  onCancel: () => void;
  onSubmit: (choice: NewTabChoice) => void;
}) {
  const theme = useTheme();
  const [name, setName] = useState(initialName);
  const [members, setMembers] = useState(true);
  const [menu, setMenu] = useState(true);
  const [code, setCode] = useState(true);
  const [closePrevious, setClosePrevious] = useState(true);

  // Elke keer dat het venster opengaat begint het weer bij het voorstel. Niet
  // opnieuw als het voorstel verandert terwijl het openstaat.
  useEffect(() => {
    if (!visible) return;
    setName(initialName);
    setMembers(true);
    setMenu(true);
    setCode(true);
    setClosePrevious(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  if (!visible) return null;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <Backdrop onCancel={onCancel}>
        <Text style={{ color: theme.text, fontSize: 18, fontWeight: '700' }}>
          Nieuwe lijst starten
        </Text>
        {/* Scrollt als het toetsenbord of een grote letter de ruimte opeet. */}
        <ScrollView
          style={{ flexGrow: 0, flexShrink: 1, maxHeight: 340 }}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ gap: space.md }}>
          <Field value={name} onChangeText={setName} placeholder="Naam van de lijst" />
          <Text style={{ color: theme.textDim, fontSize: 13, lineHeight: 18 }}>
            Mee van {previousName}:
          </Text>
          <Toggle
            label="De leden"
            hint="Zonder streepjes en zonder gasten"
            value={members}
            onChange={setMembers}
          />
          <Toggle
            label="Menu en prijzen"
            hint={menu ? undefined : 'Dan het standaardmenu van dit toestel'}
            value={menu}
            onChange={setMenu}
          />
          {hasCode ? (
            <Toggle label="De correctiecode" value={code} onChange={setCode} />
          ) : null}
          {canClose ? (
            <Toggle
              label="Vorige lijst meteen afsluiten"
              hint="Hij blijft te zien, strepen kan er niet meer"
              value={closePrevious}
              onChange={setClosePrevious}
            />
          ) : null}
        </ScrollView>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button title="Annuleren" variant="secondary" onPress={onCancel} style={{ flex: 1 }} />
          <Button
            title="Lijst maken"
            disabled={name.trim() === ''}
            onPress={() =>
              onSubmit({
                name: name.trim(),
                members,
                menu,
                code: hasCode && code,
                closePrevious: canClose && closePrevious,
              })
            }
            style={{ flex: 1 }}
          />
        </View>
      </Backdrop>
    </Modal>
  );
}
