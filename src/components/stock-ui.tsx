/**
 * De bouwstenen van de voorraadschermen (src/app/voorraad): de vensters om te
 * tellen, iets erbij of eraf te zetten en een product in te stellen, en de regel
 * met de stand van de verbinding.
 *
 * Invoer gaat via vensters, net als de rest van de app (modals.tsx): die houden
 * het toetsenbord op de iPhone en op Android al netjes buiten de velden. Een
 * scherm vol losse invoervelden zou dat per platform anders moeten regelen.
 */

import { useEffect, useState, type ReactNode } from 'react';
import { Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '@/components/text';
import { Button, Card, Field, LinkButton } from '@/components/ui';
import { ledgerLabel } from '@/lib/ledger';
import { formatCents, parsePrice } from '@/lib/money';
import { timeAgo } from '@/lib/share-status';
import {
  formatQuantity,
  isPackCount,
  joinQuantity,
  parseQuantity,
  splitQuantity,
  STOCK_LEDGERS,
  type StockLedger,
  type StockProduct,
} from '@/lib/stock';
import { radius, space, useTheme } from '@/theme';

/** Een venster dat meegroeit tot de rand en dan scrolt; het toetsenbord blijft eronder. */
export function FormModal({
  visible,
  title,
  onCancel,
  children,
  footer,
}: {
  visible: boolean;
  title: string;
  onCancel: () => void;
  children: ReactNode;
  footer: ReactNode;
}) {
  const theme = useTheme();
  // Een lang venster raakt anders de statusbalk en, op Android (edge-to-edge), de navigatiebalk.
  const insets = useSafeAreaInsets();
  const keyboard = useAndroidKeyboardHeight();
  if (!visible) return null;
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onCancel}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Pressable
          onPress={onCancel}
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.45)',
            justifyContent: 'center',
            padding: space.lg,
            paddingTop: insets.top + space.md,
            paddingBottom: Math.max(insets.bottom, keyboard) + space.md,
          }}>
          <Pressable
            onPress={(event) => event.stopPropagation()}
            style={{
              backgroundColor: theme.card,
              borderRadius: radius.lg,
              padding: space.lg,
              gap: space.md,
              maxHeight: '100%',
              width: '100%',
              maxWidth: 520,
              alignSelf: 'center',
            }}>
            <Text style={{ color: theme.text, fontSize: 18, fontWeight: '700' }}>{title}</Text>
            <ScrollView
              style={{ flexShrink: 1 }}
              contentContainerStyle={{ gap: space.md }}
              keyboardShouldPersistTaps="handled">
              {children}
            </ScrollView>
            <View style={{ flexDirection: 'row', gap: space.sm }}>{footer}</View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/**
 * De hoogte van het toetsenbord op Android, 0 op iOS. Met edge-to-edge maakt Android
 * het scherm niet meer kleiner voor het toetsenbord, dus het venster houdt zelf
 * ruimte vrij. iOS doet dat met de KeyboardAvoidingView.
 */
function useAndroidKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const shown = Keyboard.addListener('keyboardDidShow', (event) => setHeight(event.endCoordinates.height));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setHeight(0));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return height;
}

/** Een kleine kop boven een veld. */
export function FieldLabel({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return <Text style={{ color: theme.textDim, fontSize: 12, fontWeight: '700', marginBottom: -4 }}>{children}</Text>;
}

/** Een keuze als knopje: gevuld als hij gekozen is. */
export function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      style={{
        paddingVertical: 8,
        paddingHorizontal: space.md,
        borderRadius: radius.pill,
        backgroundColor: selected ? theme.accent : theme.chip,
      }}>
      <Text style={{ color: selected ? theme.onAccent : theme.text, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

/**
 * Hele verpakkingen en losse, of alleen losse als het product geen verpakking
 * heeft. Geeft het totaal in de eenheid terug, of null als iets geen getal is.
 */
function useQuantityFields(product: StockProduct | null, initial: number | null, visible: boolean) {
  const [packs, setPacks] = useState('');
  const [loose, setLoose] = useState('');
  useEffect(() => {
    if (!visible) return;
    if (!product || initial === null) {
      setPacks('');
      setLoose('');
      return;
    }
    const split = splitQuantity(product, initial);
    setPacks(product.packSize && split.packs ? formatQuantity(split.packs) : '');
    setLoose(split.loose || !product.packSize ? formatQuantity(split.loose) : '');
  }, [visible, product, initial]);

  const packsValue = parseQuantity(packs);
  const looseValue = parseQuantity(loose);
  const halvesOk = packsValue === null || !product?.packSize || isPackCount(packsValue);
  const quantity =
    product && packsValue !== null && looseValue !== null && halvesOk
      ? joinQuantity(product, product.packSize ? packsValue : 0, looseValue)
      : null;
  const empty = packs.trim() === '' && loose.trim() === '';
  return { packs, setPacks, loose, setLoose, quantity, empty, halvesOk };
}

function QuantityInputs({
  product,
  fields,
}: {
  product: StockProduct;
  fields: ReturnType<typeof useQuantityFields>;
}) {
  const theme = useTheme();
  return (
    <>
      {product.packSize && product.packName ? (
        <>
          <FieldLabel>
            {`${product.packName.toUpperCase()} (${formatQuantity(product.packSize)} ${product.unit}, halve mag)`}
          </FieldLabel>
          <Field
            value={fields.packs}
            onChangeText={fields.setPacks}
            placeholder="bijv. 1,5"
            keyboardType="decimal-pad"
            autoFocus
          />
          <FieldLabel>{`LOSSE ${product.unit.toUpperCase()}`}</FieldLabel>
          <Field value={fields.loose} onChangeText={fields.setLoose} placeholder="0" keyboardType="decimal-pad" />
        </>
      ) : (
        <>
          <FieldLabel>{product.unit.toUpperCase()}</FieldLabel>
          <Field value={fields.loose} onChangeText={fields.setLoose} placeholder="0" keyboardType="decimal-pad" autoFocus />
        </>
      )}
      {!fields.halvesOk ? (
        <Text style={{ color: theme.danger, fontSize: 13 }}>
          Hele of halve, zoals 1 of 1,5. De rest bij de losse.
        </Text>
      ) : fields.quantity === null ? (
        <Text style={{ color: theme.danger, fontSize: 13 }}>Dat is geen getal.</Text>
      ) : (
        <Text style={{ color: theme.textDim, fontSize: 14 }}>
          {`= ${formatQuantity(fields.quantity)} ${product.unit}`}
        </Text>
      )}
    </>
  );
}

/** Eén product tellen. Leeg laten en Niet geteld kiezen haalt hem uit de telling. */
export function CountModal({
  product,
  initial,
  previous,
  onCancel,
  onSubmit,
}: {
  product: StockProduct | null;
  initial: number | null;
  previous: number | null;
  onCancel: () => void;
  onSubmit: (quantity: number | null) => void;
}) {
  const theme = useTheme();
  const visible = product !== null;
  const fields = useQuantityFields(product, initial, visible);
  if (!product) return null;
  return (
    <FormModal
      visible={visible}
      title={`${product.name} tellen`}
      onCancel={onCancel}
      footer={
        <>
          <Button title="Niet geteld" variant="secondary" onPress={() => onSubmit(null)} style={{ flex: 1 }} />
          <Button
            title="Klaar"
            disabled={fields.quantity === null || fields.empty}
            onPress={() => onSubmit(fields.quantity)}
            style={{ flex: 1 }}
          />
        </>
      }>
      <Text style={{ color: theme.textDim, fontSize: 13, lineHeight: 18 }}>
        {`Wat er nu staat, koelkast en opslag samen. ${
          previous === null ? 'Nog niet eerder geteld.' : `Vorige telling: ${formatQuantity(previous)} ${product.unit}.`
        }`}
      </Text>
      <QuantityInputs product={product} fields={fields} />
    </FormModal>
  );
}

export type MoveDraft = {
  productId: string;
  /** Wanneer het binnenkwam of weg ging: vandaag, of een paar dagen terug. */
  daysAgo: number;
  quantity: number;
  costCents: number | null;
  note: string | null;
};

/** Iets erbij (inkoop, met de prijs als je die weet) of eraf (met een reden). */
export function MoveModal({
  kind,
  products,
  onCancel,
  onSubmit,
}: {
  kind: 'in' | 'out' | null;
  products: StockProduct[];
  onCancel: () => void;
  onSubmit: (draft: MoveDraft) => void;
}) {
  const theme = useTheme();
  const visible = kind !== null;
  const [productId, setProductId] = useState<string | null>(null);
  const [cost, setCost] = useState('');
  const [note, setNote] = useState('');
  const [daysAgo, setDaysAgo] = useState(0);
  const product = products.find((candidate) => candidate.id === productId) ?? null;
  const fields = useQuantityFields(product, null, visible);

  useEffect(() => {
    if (!visible) return;
    setProductId(products.length === 1 ? products[0].id : null);
    setCost('');
    setNote('');
    setDaysAgo(0);
  }, [visible, products]);

  if (!kind) return null;
  const costCents = cost.trim() === '' ? null : parsePrice(cost);
  const costOk = cost.trim() === '' || costCents !== null;
  const valid =
    product !== null &&
    fields.quantity !== null &&
    fields.quantity > 0 &&
    costOk &&
    (kind === 'in' || note.trim() !== '');

  return (
    <FormModal
      visible={visible}
      title={kind === 'in' ? 'Erbij: inkoop' : 'Eraf: kapot of weg'}
      onCancel={onCancel}
      footer={
        <>
          <Button title="Annuleren" variant="secondary" onPress={onCancel} style={{ flex: 1 }} />
          <Button
            title="Opslaan"
            disabled={!valid}
            onPress={() =>
              product &&
              fields.quantity !== null &&
              onSubmit({
                productId: product.id,
                daysAgo,
                quantity: fields.quantity,
                costCents: kind === 'in' ? costCents : null,
                note: note.trim() === '' ? null : note.trim(),
              })
            }
            style={{ flex: 1 }}
          />
        </>
      }>
      <FieldLabel>PRODUCT</FieldLabel>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {products.map((candidate) => (
          <Chip
            key={candidate.id}
            label={candidate.name}
            selected={candidate.id === productId}
            onPress={() => setProductId(candidate.id)}
          />
        ))}
      </View>
      {product ? <QuantityInputs product={product} fields={fields} /> : null}
      <FieldLabel>WANNEER</FieldLabel>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {['Vandaag', 'Gisteren', 'Eergisteren', '3 dagen geleden'].map((label, days) => (
          <Chip key={label} label={label} selected={daysAgo === days} onPress={() => setDaysAgo(days)} />
        ))}
      </View>
      {kind === 'in' ? (
        <>
          <FieldLabel>WAT DEZE REGEL KOSTTE (MAG LEEG)</FieldLabel>
          <Field value={cost} onChangeText={setCost} placeholder="Bijv. 18,50" keyboardType="decimal-pad" />
          {!costOk ? (
            <Text style={{ color: theme.danger, fontSize: 13 }}>Dat is geen bedrag. Probeer bijvoorbeeld 18,50.</Text>
          ) : (
            <Text style={{ color: theme.textDim, fontSize: 13, lineHeight: 18 }}>
              {costCents !== null && fields.quantity
                ? `${formatCents(costCents / fields.quantity)} per ${product?.unit ?? 'stuk'}. Hiermee rekent de app de marge uit.`
                : 'Zonder statiegeld. Hiermee rekent de app de marge uit.'}
            </Text>
          )}
          <FieldLabel>OPMERKING (MAG LEEG)</FieldLabel>
          <Field value={note} onChangeText={setNote} placeholder="Bijv. Makro, of welk bier" />
        </>
      ) : (
        <>
          <FieldLabel>REDEN</FieldLabel>
          <Field value={note} onChangeText={setNote} placeholder="Bijv. krat gevallen, over de datum" />
        </>
      )}
    </FormModal>
  );
}

export type ProductDraft = {
  name: string;
  ledger: StockLedger;
  unit: string;
  packName: string | null;
  packSize: number | null;
};

/** Een product maken of aanpassen. */
export function ProductModal({
  visible,
  product,
  busy,
  onCancel,
  onSubmit,
  onRemove,
}: {
  visible: boolean;
  product: StockProduct | null;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (draft: ProductDraft) => void;
  /** Alleen bij een bestaand product. */
  onRemove?: () => void;
}) {
  const theme = useTheme();
  const [name, setName] = useState('');
  const [ledger, setLedger] = useState<StockLedger>('bier');
  const [unit, setUnit] = useState('');
  const [packName, setPackName] = useState('');
  const [packSize, setPackSize] = useState('');

  useEffect(() => {
    if (!visible) return;
    setName(product?.name ?? '');
    setLedger(product?.ledger ?? 'bier');
    setUnit(product?.unit ?? '');
    setPackName(product?.packName ?? '');
    setPackSize(product?.packSize ? formatQuantity(product.packSize) : '');
  }, [visible, product]);

  const size = packSize.trim() === '' ? null : parseQuantity(packSize);
  const sizeOk = packSize.trim() === '' || (size !== null && size > 0);
  const packOk = (packName.trim() === '') === (packSize.trim() === '');
  const valid = name.trim() !== '' && unit.trim() !== '' && sizeOk && packOk;

  return (
    <FormModal
      visible={visible}
      title={product ? 'Product aanpassen' : 'Nieuw product'}
      onCancel={onCancel}
      footer={
        <>
          <Button title="Annuleren" variant="secondary" onPress={onCancel} style={{ flex: 1 }} />
          <Button
            title={busy ? 'Bezig…' : 'Opslaan'}
            disabled={!valid || busy}
            onPress={() =>
              onSubmit({
                name: name.trim(),
                ledger,
                unit: unit.trim(),
                packName: packName.trim() === '' ? null : packName.trim(),
                packSize: packName.trim() === '' ? null : size,
              })
            }
            style={{ flex: 1 }}
          />
        </>
      }>
      <FieldLabel>NAAM</FieldLabel>
      <Field value={name} onChangeText={setName} placeholder="Bijv. Tapbier, Cola, Red Bull" autoFocus={!product} />
      <FieldLabel>KOLOM PENNINGMEESTER</FieldLabel>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {STOCK_LEDGERS.map((option) => (
          <Chip key={option} label={ledgerLabel(option)} selected={option === ledger} onPress={() => setLedger(option)} />
        ))}
      </View>
      <Text style={{ color: theme.textDim, fontSize: 13, lineHeight: 18 }}>
        Het product wordt vergeleken met alle streepjes in deze kolom, uit alle lijsten van de groep.
      </Text>
      <FieldLabel>WAT ÉÉN STREEPJE IS, IN HET MEERVOUD</FieldLabel>
      <Field value={unit} onChangeText={setUnit} placeholder="Bijv. glazen, flesjes, blikjes" />
      <FieldLabel>VERPAKKING (MAG LEEG)</FieldLabel>
      <Field value={packName} onChangeText={setPackName} placeholder="Bijv. fust, fles, krat, tray" />
      <FieldLabel>{`AANTAL ${(unit.trim() || 'eenheden').toUpperCase()} PER VERPAKKING`}</FieldLabel>
      <Field
        value={packSize}
        onChangeText={setPackSize}
        placeholder="Bijv. 75"
        keyboardType="decimal-pad"
      />
      {!sizeOk ? (
        <Text style={{ color: theme.danger, fontSize: 13 }}>Dat is geen getal.</Text>
      ) : !packOk ? (
        <Text style={{ color: theme.danger, fontSize: 13 }}>Vul de verpakking én het aantal in, of allebei niet.</Text>
      ) : (
        <Text style={{ color: theme.textDim, fontSize: 13, lineHeight: 18 }}>
          Bij een fust of een fles fris is dat een schatting. Zet wat er in de praktijk uit komt, niet wat er op papier in
          gaat: anders telt het schuim mee als niet gestreept.
        </Text>
      )}
      {onRemove ? <LinkButton title="Product weghalen" onPress={onRemove} /> : null}
    </FormModal>
  );
}

/** Wat er nog op dit toestel wacht, en of het ophalen lukte. */
export function StockStatus({
  pendingCount,
  error,
  refreshing,
  fetchedAt,
}: {
  pendingCount: number;
  error: string | null;
  refreshing: boolean;
  fetchedAt: number | null;
}) {
  const theme = useTheme();
  if (pendingCount === 0 && !error) {
    return refreshing ? <Text style={{ color: theme.textDim, fontSize: 13 }}>Bijwerken…</Text> : null;
  }
  return (
    <Card style={{ backgroundColor: theme.highlight, borderColor: theme.highlight, gap: space.xs }}>
      {pendingCount > 0 ? (
        <Text style={{ color: theme.onHighlight, fontWeight: '700' }}>
          {pendingCount === 1 ? '1 regel nog te versturen' : `${pendingCount} regels nog te versturen`}
        </Text>
      ) : null}
      <Text style={{ color: theme.onHighlight, fontSize: 13, lineHeight: 18 }}>
        {error
          ? `Geen verbinding met de server${fetchedAt ? `; dit is de stand van ${timeAgo(fetchedAt, Date.now())}` : ''}. ${
              pendingCount > 0 ? 'Wat hier is ingevoerd, staat veilig op dit toestel en gaat mee zodra het kan.' : ''
            }`
          : 'Staat veilig op dit toestel en gaat mee zodra er verbinding is.'}
      </Text>
    </Card>
  );
}

/** "€12,40" of een streepje als het niet bekend is. */
export const moneyOrDash = (cents: number | null) => (cents === null ? '–' : formatCents(cents));
