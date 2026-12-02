/**
 * The shape of everything the app stores.
 *
 * Note on money: every price is kept as a whole number of CENTS (an integer).
 * 2.50 euro is stored as 250. This is deliberate -- computers cannot represent
 * 0.1 exactly, so adding decimals repeatedly slowly drifts off (0.1 + 0.2 gives
 * 0.30000000000000004). With integers the totals are always exact.
 */

import type { DetailsBase, DetailsOp } from './details-sync';

export type Category = 'drink' | 'food';

/** One thing that can be ordered, e.g. "Beer" at 250 cents. */
/**
 * Onder welke kolom van de penningmeester dit item valt. Zie `ledger.ts`: de
 * kwartaalfactuur heeft een vaste indeling die ouder is dan deze app.
 */
export type LedgerCategory =
  | 'bier'
  | 'bier-speciaal'
  | 'fris'
  | 'energie'
  | 'chips'
  | 'snoep'
  | 'overig';

export type MenuItem = {
  id: string;
  name: string;
  priceCents: number;
  category: Category;
  /** Kolom van de penningmeester. Ontbreekt hij, dan telt het item als Overig. */
  ledger?: LedgerCategory;
  /**
   * Taken off the menu, but kept so past turfs still have a price and still
   * count. Removing an item used to delete every turf for it.
   */
  hidden?: boolean;
};

/**
 * Een speltak: het stuk van de groep waar een vaste naam bij hoort.
 *
 * Let op het woord. "Groep" is in deze app al bezet -- dat is de barploeg die
 * samen lijsten deelt (zie `group` in store.ts) -- en in Scouting is de groep
 * ook juist het geheel en niet een deel ervan. Een speltak is wel het deel:
 * loodsen, stam, bestuur, welpen. De namen typt de beheerder zelf, want elke
 * groep knipt zich anders op; een vaste lijst in de code zou bij de eerste
 * groep die hem gebruikt al niet kloppen.
 *
 * Een speltak hoort bij de vaste namen op deze telefoon en gaat nooit mee naar
 * de server: hij helpt alleen bij het kiezen wie er die avond bij komt.
 */
export type Section = {
  id: string;
  name: string;
};

/** A name kept between events, so the same crew is not retyped every time. */
export type SavedPerson = {
  id: string;
  name: string;
  /**
   * De speltak van deze naam, als die bekend is. Null of afwezig betekent: bij
   * geen enkele -- zo staat iedereen erin die er al stond voordat speltakken
   * bestonden. Verwijst naar `Section.id`.
   */
  sectionId?: string | null;
};

/** Someone attending an event. */
export type Person = {
  id: string;
  name: string;
  /**
   * Vrije toevoeging achter de naam, bijvoorbeeld de scoutinggroep waar een
   * gast vandaan komt. Komt in de export in de tweede kolom te staan.
   *
   * Nadrukkelijk geen contactgegevens: elke telefoon die aan een gedeelde
   * lijst meedoet kan alles lezen, en wie betaald moet worden gaat buiten de
   * app om naar de penningmeester.
   */
  note?: string;
  /**
   * How much has actually been handed over, in cents.
   *
   * An amount rather than a yes/no, because people pay round numbers against
   * odd totals -- ten euro against thirteen fifty. Whether someone is settled
   * is worked out from this and what they owe, not stored, so ordering another
   * drink after paying correctly reopens the difference.
   */
  paidCents: number;
  /** When money was last taken from them. Null if none has been. */
  paidAt: number | null;
  /**
   * When this person was removed from the event, if they were.
   *
   * Removing does not delete. Their turfs stay in the log, and the removal
   * itself is shown on the totals and in the export. Deleting outright would
   * have been a way to erase money without leaving a trace, which is exactly
   * what the correction PIN exists to prevent.
   */
  removedAt: number | null;
  /** Which phone removed them, by name, as it stood at the time. */
  removedBy: string | null;
  /**
   * For someone at an event: the id of the same person in the season tab.
   *
   * This is what lets a member's drinks at an event end up on the same
   * quarterly invoice as their drinks on a normal bar night. Matching by name
   * would turn "Jan" and "Jan de V." into two people -- exactly the mistake
   * that ends up on an invoice. Null for guests, and for everyone on a tab,
   * where the person is the member.
   */
  memberId: string | null;
  /** Whether this person is invoiced or settles on the night. */
  billing: Billing;
  /** Who a guest came with: the id of a person in the same list. */
  guestOf: string | null;
  /**
   * Welke naam uit de ledenlijst van de groep dit is (zie `RosterMember`).
   * Leeg voor een gast, en voor wie er al stond voordat de ledenlijst bestond.
   * Gekoppeld op id en nooit op naam, om dezelfde reden als `memberId`.
   */
  rosterId?: string | null;
};

/**
 * Een naam in de ledenlijst van de groep. Eén lijst voor de hele groep, op de
 * server: de barploeg kiest eruit in plaats van te typen. Alleen een beheerder
 * van de groep schrijft erin.
 */
export type RosterMember = {
  id: string;
  name: string;
  /** Verwijst naar `RosterSection.id`. Leeg: bij geen speltak. */
  sectionId: string | null;
  /** Weggehaald uit de keuzelijst, niet echt verwijderd: rekeningen blijven kloppen. */
  removedAt: number | null;
};

/** Een speltak van de groep: loodsen, stam, bestuur. Hoort bij de ledenlijst. */
export type RosterSection = {
  id: string;
  name: string;
};

/**
 * What a list is for.
 *
 * An event is one occasion, where guests may settle on the night. A tab runs
 * across the season for the group's own members, who are invoiced by the
 * treasurer each quarter, so nothing on a tab is ever paid at the bar.
 */
export type ListKind = 'event' | 'tab';

/**
 * Wat er bij de namen staat op dit apparaat: de bedragen, streepjes zoals op
 * papier, of alleen het aantal. Bij de laatste twee staan er geen bedragen.
 */
export type Display = 'bedragen' | 'streepjes' | 'aantallen';

/**
 * How someone's consumption gets paid.
 *
 * `invoice`: onto the treasurer's quarterly invoice -- every member, and any
 * guest who left their details. `tonight`: settled at the end of the evening,
 * by Tikkie or a payment request.
 */
export type Billing = 'invoice' | 'tonight';

/**
 * One logged order. These are only ever ADDED, never changed or removed.
 *
 * That is the whole trick behind multi-device support. If two phones stored a
 * running count instead, both could read "3 beers", both write "4", and one
 * order would vanish without trace. Because every tap is its own row with its
 * own id, two phones can log at the same instant and neither can overwrite the
 * other -- the totals are simply the sum of every row.
 *
 * A correction is a row too: tapping minus adds an entry with delta -1.
 */
export type OrderEntry = {
  id: string;
  personId: string;
  itemId: string;
  /** Usually +1 or -1, but any whole number is valid. */
  delta: number;
  /** Which phone logged this, so an order can be traced back. */
  deviceId: string;
  /**
   * What that phone called itself at the time, copied in rather than looked
   * up. A device renaming itself later must not change what the record says it
   * did earlier. Null for entries logged before naming existed, or on a phone
   * that has never shared.
   */
  deviceName: string | null;
  /**
   * The item's price at the moment of the tap, copied in for the same reason
   * as the device name: the menu can change later, and a turf already made
   * must keep costing what it cost. Without this a season tab would reprice
   * months of drinks the day beer goes up.
   *
   * On a correction this is recorded too, but not used: a correction takes off
   * an existing turf, and that turf keeps its own price. Null only for entries
   * from before prices were recorded, which count at the menu price.
   */
  priceCents: number | null;
  /**
   * Bij een rondje: voor wie het drankje was. De regel zelf (`personId`) staat
   * op de gever, want die betaalt. Leeg bij een gewone turf, waar wie het
   * dronk en wie het betaalt dezelfde persoon is.
   */
  forPersonId?: string | null;
  /** Bij een rondje: welk rondje, om de regels weer bij elkaar te zoeken. */
  roundId?: string | null;
  createdAt: number;
};

/**
 * A salted hash of the correction PIN. The PIN itself is never stored.
 * Lives in lib/pin.ts; declared here so the event type does not have to
 * import from a module that imports it back.
 */
export type PinRecord = {
  hash: string;
  salt: string;
};

/** A phone taking part in a shared event. */
export type SessionMember = {
  userId: string;
  /** What that phone called itself. Null if it joined before naming existed. */
  name: string | null;
  joinedAt: number;
};

/** Present when an event is shared across devices. */
export type ShareInfo = {
  /** Short code shown beneath the QR, so someone can join by typing instead. */
  joinCode: string;
  /**
   * Whether this phone is an admin of the shared list. The server's list of
   * admins is the truth; this is the last answer it gave, kept so the right
   * buttons still show while the phone is offline.
   */
  role: 'admin' | 'member';
  /** Last moment this device successfully reached the server. */
  lastSyncedAt: number | null;
  /**
   * Teruggezet uit een bewaarbestand: deze telefoon doet op de server nog niet
   * mee aan de lijst. Bij de eerstvolgende verbinding neemt hij eerst deel met
   * de code, en daarna gaat alles zoals altijd. Zie backup.ts en use-sync.ts.
   */
  rejoin?: boolean;
};

export type AppEvent = {
  id: string;
  name: string;
  /** An event, or the season tab. Fixed when the list is created. */
  kind: ListKind;
  createdAt: number;
  people: Person[];
  /**
   * The menu is copied into the event when the event is created, rather than
   * shared with every event. That way, changing the price of beer next month
   * does not silently rewrite what people owed at last month's party.
   */
  menu: MenuItem[];
  /** Every order ever logged for this event, oldest first. */
  entries: OrderEntry[];
  /**
   * Ids of entries this device has not yet managed to send to the server.
   * Filled while offline and drained once the connection comes back.
   */
  unsyncedEntryIds: string[];
  /**
   * A closed list is finished: it takes no more turfs and no new people, but
   * stays readable, and payments and the export still work. Events and tabs
   * alike. Only an admin closes or reopens it.
   */
  closed: boolean;
  /**
   * Afsluiten of heropenen is op dit toestel gedaan en nog niet bij de server.
   * Alleen dan stuurt dit toestel `closed`; anders geldt wat de server zegt
   * (zie closing.ts).
   */
  closedPending?: boolean;
  /**
   * De groep waar deze lijst bij hoort, als hij bij een groep hoort.
   *
   * Lijsten van de groep verschijnen vanzelf op de telefoons van de barploeg;
   * een losse gedeelde lijst blijft werken zoals hij deed. Wordt gezet door een
   * beheerder en staat daarna vast.
   */
  groupId?: string | null;
  /**
   * Deze lijst moet nog de groep in, maar dat lukte nog niet: hij is gemaakt
   * terwijl de bar-iPad geen verbinding had. Zodra er verbinding is, gaat hij
   * vanzelf (zie use-group-sync.ts), in plaats van één melding en daarna niets.
   */
  groupPending?: boolean;
  /** Null while the event lives only on this phone. */
  share: ShareInfo | null;
  /**
   * Wat de server het laatst zei over naam, mensen en menu (zie details-sync.ts).
   * Leeg tot de lijst op dit toestel voor het eerst van de server gelezen is.
   * Gaat niet mee in een bewaarbestand.
   */
  syncBase?: DetailsBase;
  /** Een verzending van naam, mensen of menu die de server nog niet bevestigde. */
  detailsInFlight?: DetailsOp;
  /**
   * Guards removing a turf. Null until the host sets one, at which point the
   * app asks for it on the first attempted correction.
   *
   * Deliberately NOT synced to the server: it is only ever checked on the
   * phone that owns the event, so there is no reason for other devices -- or
   * the database -- to hold a copy.
   */
  correctionPin: PinRecord | null;
  /**
   * De voorbeeldlijst van de rondleiding, en verder niets.
   *
   * Hij bestaat alleen zolang de rondleiding loopt, zodat die de echte schermen
   * kan laten zien in plaats van tekeningen ervan. Twee dingen hangen eraan: de
   * opslag laat hem vallen (zie `partialize` in store.ts), en het beginscherm
   * ruimt hem op zodra er geen rondleiding meer loopt. Delen gebeurt nooit --
   * een lijst gaat pas naar de server als `share` gezet wordt, en dat gebeurt
   * alleen bij "Zet in de groep" en bij een nieuwe lijst van iemand met een
   * groep (putIntoGroup in use-group-sync.ts, dat de voorbeeldlijst overslaat).
   */
  demo?: boolean;
};
