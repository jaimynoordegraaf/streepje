-- 026: een betaling van een ander toestel blijft staan.
--
-- Tot nu toe won bij mensen en menu de laatste schrijver, met de hele rij. Een
-- beheertoestel dat een week dicht was, stuurde bij het openen zijn oude stand
-- en zette zo een betaling van de bar-iPad terug op nul (databaserapport #2).
--
-- Vanaf nu voegt de database samen.
--
-- Met een basis. Een nieuwe app stuurt bij elke rij in `base` mee hoe die rij
-- er volgens hem op de server uitzag. Per veld geldt dan:
--   * Wat dit toestel niet veranderde, blijft zoals het op de server staat.
--   * Een betaling telt op: er komt bij (of af) wat dit toestel erbij deed. Zo
--     tellen twee toestellen die offline allebei geld aannamen allebei mee.
--   * Weggehaald en de rest: wat dit toestel veranderde, wint.
-- `base.op` noemt de verzending. Een verzending die al verwerkt is (het
-- antwoord viel weg en het toestel probeert het opnieuw), telt niet nog een keer.
--
-- Zonder basis. Dat is een app van voor deze wijziging, of iets dat de
-- SQL-editor niet gebruikt. Dan geldt een vaste regel:
--   * De betaling verandert alleen als de binnenkomende nieuwer is (paid_at).
--     Een oude €0 of een oudere betaling haalt een nieuwere dus niet weg.
--   * Iemand weghalen kan, terugzetten niet. Een oude stand zet zo niemand
--     terug die intussen weggehaald is.
--   * De rest werkt zoals het altijd werkte.
-- Er wordt niets geweigerd, alleen genegeerd, net als in 023: een oude app
-- blijft gewoon synchroniseren.
--
-- `base` blijft in de tabel altijd leeg. Hij dient alleen om mee te sturen.
-- `applied_ops` onthoudt de laatste tien verzendingen per rij.
--
-- De controles op wie beheerder is, komen na de samenvoeging en blijven precies
-- zoals ze waren: een gewoon lid legt nog steeds geen betaling vast.
--
-- Draai dit na 023 (en 024/025). Het moet live staan VOORDAT de app die `base`
-- meestuurt naar de telefoons gaat: zonder de kolom weigert de server elke
-- wijziging van zo'n app. Het mag nog een keer gedraaid worden.

alter table public.session_people add column if not exists base jsonb;
alter table public.session_people add column if not exists applied_ops text[] not null default '{}';
alter table public.session_items  add column if not exists base jsonb;
alter table public.session_items  add column if not exists applied_ops text[] not null default '{}';

-- Een veld is onveranderd als de basis het noemt en de nieuwe waarde gelijk is.
-- Noemt de basis het veld niet, dan geldt het als veranderd.
create or replace function public.base_has(p_base jsonb, p_key text, p_value text)
returns boolean language sql immutable as $$
  select p_base ? p_key and p_value is not distinct from (p_base ->> p_key);
$$;

-- Onthoud een verzending bij een rij: de nieuwste eerst, hooguit tien.
create or replace function public.remember_op(p_ops text[], p_op text)
returns text[] language sql immutable as $$
  select case when p_op is null then coalesce(p_ops, '{}')
              else (array[p_op] || coalesce(p_ops, '{}'))[1:10] end;
$$;

create or replace function public.guard_people()
returns trigger language plpgsql security definer
set search_path = public as $$
declare
  b jsonb;
  op text;
  candidate timestamptz;
begin
  if tg_op = 'DELETE' then
    if auth.uid() is null then return old; end if;
    if not exists (select 1 from public.sessions s where s.id = old.session_id) then
      return old;
    end if;
    if public.is_admin(old.session_id) then
      return old;
    end if;
    return null;
  end if;

  b := new.base;
  op := b ->> 'op';

  if tg_op = 'INSERT' then
    -- Bij een upsert op een rij die al bestaat, komt hierna het UPDATE-pad, met
    -- deze voorgestelde rij als `excluded`. Daar is de basis nodig.
    if exists (select 1 from public.session_people p where p.id = new.id) then
      return new;
    end if;
    new.base := null;
    new.applied_ops := public.remember_op('{}', op);
    if auth.uid() is null then return new; end if;
    -- A member may add someone, but not someone already paid up or removed.
    if not public.is_admin(new.session_id) then
      new.paid := false;
      new.paid_cents := 0;
      new.paid_at := null;
      new.removed_at := null;
      new.removed_by := null;
    end if;
    return new;
  end if;

  -- UPDATE
  new.base := null;
  new.session_id := old.session_id;
  if auth.uid() is null then
    new.applied_ops := old.applied_ops;
    return new;
  end if;

  if b is not null then
    -- Al verwerkt: het toestel probeert opnieuw. Niets nog een keer doen.
    if op is not null and op = any(old.applied_ops) then
      return old;
    end if;
    new.applied_ops := public.remember_op(old.applied_ops, op);

    if public.base_has(b, 'name', new.name) then new.name := old.name; end if;
    if public.base_has(b, 'note', new.note) then new.note := old.note; end if;
    if public.base_has(b, 'billing', new.billing) then new.billing := old.billing; end if;
    if public.base_has(b, 'member_id', new.member_id) then new.member_id := old.member_id; end if;
    if public.base_has(b, 'guest_of', new.guest_of) then new.guest_of := old.guest_of; end if;
    if public.base_has(b, 'roster_id', new.roster_id) then new.roster_id := old.roster_id; end if;
    if b ? 'paid' and new.paid is not distinct from (b ->> 'paid')::boolean then
      new.paid := old.paid;
    end if;

    -- Geld telt op.
    if b ? 'paid_cents' then
      new.paid_cents := greatest(0, old.paid_cents + new.paid_cents - coalesce((b ->> 'paid_cents')::integer, 0));
    end if;
    if b ? 'paid_at' and new.paid_at is not distinct from (b ->> 'paid_at')::timestamptz then
      candidate := old.paid_at;
    else
      candidate := new.paid_at;
    end if;
    new.paid_at := case when new.paid_cents = 0 then null else greatest(candidate, old.paid_at) end;

    -- Weggehaald en door wie horen bij elkaar.
    if b ? 'removed_at' and new.removed_at is not distinct from (b ->> 'removed_at')::timestamptz then
      new.removed_at := old.removed_at;
      new.removed_by := old.removed_by;
    end if;
  else
    new.applied_ops := old.applied_ops;
    -- Een app zonder basis: een betaling alleen als hij nieuwer is.
    if new.paid_at is null or (old.paid_at is not null and new.paid_at <= old.paid_at) then
      new.paid := old.paid;
      new.paid_cents := old.paid_cents;
      new.paid_at := old.paid_at;
    end if;
    -- Weghalen kan, terugzetten of anders weghalen niet.
    if old.removed_at is not null then
      new.removed_at := old.removed_at;
      new.removed_by := old.removed_by;
    end if;
  end if;

  if not public.is_admin(old.session_id) then
    new.paid := old.paid;
    new.paid_cents := old.paid_cents;
    new.paid_at := old.paid_at;
    new.removed_at := old.removed_at;
    new.removed_by := old.removed_by;
    new.billing := old.billing;
    new.member_id := old.member_id;
  end if;
  return new;
end;
$$;

create or replace function public.guard_menu()
returns trigger language plpgsql security definer
set search_path = public as $$
declare
  b jsonb;
  op text;
begin
  if tg_op = 'DELETE' then
    if auth.uid() is null then return old; end if;
    -- Deleting a whole list cascades here, and that was already checked.
    if not exists (select 1 from public.sessions s where s.id = old.session_id) then
      return old;
    end if;
    if public.is_admin(old.session_id) then
      return old;
    end if;
    return null;
  end if;

  b := new.base;
  op := b ->> 'op';

  if tg_op = 'INSERT' then
    if exists (select 1 from public.session_items i where i.id = new.id) then
      return new;
    end if;
    new.base := null;
    new.applied_ops := public.remember_op('{}', op);
    if auth.uid() is null or public.is_admin(new.session_id) then
      return new;
    end if;
    return null;
  end if;

  -- UPDATE
  new.base := null;
  if auth.uid() is null then
    new.applied_ops := old.applied_ops;
    return new;
  end if;
  if not public.is_admin(old.session_id) then
    return old;
  end if;
  new.session_id := old.session_id;

  if b is not null then
    if op is not null and op = any(old.applied_ops) then
      return old;
    end if;
    new.applied_ops := public.remember_op(old.applied_ops, op);
    if public.base_has(b, 'name', new.name) then new.name := old.name; end if;
    if b ? 'price_cents' and new.price_cents is not distinct from (b ->> 'price_cents')::integer then
      new.price_cents := old.price_cents;
    end if;
    if public.base_has(b, 'category', new.category) then new.category := old.category; end if;
    if b ? 'hidden' and new.hidden is not distinct from (b ->> 'hidden')::boolean then
      new.hidden := old.hidden;
    end if;
    if public.base_has(b, 'ledger', new.ledger) then new.ledger := old.ledger; end if;
  else
    new.applied_ops := old.applied_ops;
  end if;
  return new;
end;
$$;

-- De triggers zelf bestaan al (009) en roepen deze functies aan.

notify pgrst, 'reload schema';
