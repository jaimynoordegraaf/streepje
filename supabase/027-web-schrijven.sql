-- 027: beheer op het web, fase 2: menu, prijzen en personen aanpassen.
--
-- Wie op de webpagina is gekoppeld met recht 2 of hoger (group_web_access.level,
-- 024) mag het menu en de prijzen van een lijst van de groep aanpassen, en namen
-- op een lijst hernoemen, weghalen en terugzetten. Dat is alles. Een streep
-- weghalen of een correctie kan het web niet, in geen enkel recht: dat blijft op
-- de telefoon, met de code. Betalingen en afsluiten komen pas in een volgende
-- stap (recht 3); de bewakers hieronder houden die nu dicht.
--
-- Hoe het werkt
--   Een webgebruiker is geen beheerder van de lijst (session_admins) en wordt dat
--   ook niet: dat zou ook het recht geven om strepen weg te halen. De bewakers
--   guard_menu en guard_people laten dus alleen een beheerder van de lijst
--   wijzigen. Ze krijgen hier één uitzondering bij: binnen een van de functies
--   hieronder, nadat die het recht van de gebruiker heeft gecontroleerd, staat
--   voor de duur van die ene transactie "deze lijst, dit recht" ingesteld
--   (streepje.web_session en streepje.web_level, zoals streepje.reopen bij 023).
--   Buiten die functies, en voor een andere lijst, is dat niet ingesteld en
--   verandert er niets.
--
-- Samenvoegen met de telefoons (026)
--   De functies schrijven niet de hele rij maar alleen wat er veranderd moet
--   worden, en geven bij een persoon een basis mee, zodat de samenvoeging van 026
--   alles wat niet veranderd is zoals het op de server staat laat. Een betaling
--   van de iPad raakt zo nooit door een hernoeming op het web, en andersom.
--
-- Wat het web mag
--   Menu:    naam, prijs, kolom van de penningmeester, soort, weghalen (verbergen).
--            Een nieuwe prijs geldt voor wat je vanaf nu turft; een streep houdt
--            zijn eigen prijs (008).
--   Personen: naam, toevoeging, weghalen en terugzetten. Nooit een betaling.
--
-- Draai dit na 024 en 026. Het mag twee keer gedraaid worden. De bewakers worden
-- vervangen door dezelfde als in 026, plus de uitzondering.

-- ----------------------------------------------------------- hulpfunctie ----

-- Wat een webbeheerder in deze transactie mag voor deze lijst: 0 (niets), 2 of 3.
create or replace function public.web_edit_level(p_session_id text)
returns integer language sql stable as $$
  select case
    when coalesce(current_setting('streepje.web_session', true), '') = p_session_id
      then coalesce(nullif(current_setting('streepje.web_level', true), ''), '0')::integer
    else 0
  end;
$$;

-- ------------------------------------------------------------- bewakers ----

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
    -- Een webbeheerder (027): met recht 2 mag hij weghalen en terugzetten, met
    -- recht 3 ook een betaling vastleggen. Nooit de manier van afrekenen of het
    -- lid waar iemand bij hoort.
    if public.web_edit_level(old.session_id) < 3 then
      new.paid := old.paid;
      new.paid_cents := old.paid_cents;
      new.paid_at := old.paid_at;
    end if;
    if public.web_edit_level(old.session_id) < 2 then
      new.removed_at := old.removed_at;
      new.removed_by := old.removed_by;
    end if;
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
    if auth.uid() is null
       or public.is_admin(new.session_id)
       or public.web_edit_level(new.session_id) >= 2 then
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
  if not (public.is_admin(old.session_id) or public.web_edit_level(old.session_id) >= 2) then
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

-- ----------------------------------------------------- schrijffuncties ----

-- Een item van het menu wijzigen. p_patch bevat alleen wat verandert, met
-- sleutels uit: name, price_cents, category, ledger, hidden.
create or replace function public.web_edit_menu_item(p_session_id text, p_item_id text, p_patch jsonb)
returns void language plpgsql security definer
set search_path = public as $$
declare
  v_level integer := public.web_session_level(p_session_id);
  k text;
  r public.session_items%rowtype;
  v_text text;
  v_num numeric;
begin
  if auth.uid() is null or v_level < 2 then
    raise exception 'No access';
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'Nothing to change';
  end if;

  for k in select jsonb_object_keys(p_patch) loop
    if k not in ('name', 'price_cents', 'category', 'ledger', 'hidden') then
      raise exception 'Cannot change %', k;
    end if;
  end loop;

  select * into r from public.session_items
   where id = p_item_id and session_id = p_session_id
   for update;
  if not found then
    raise exception 'No such item';
  end if;

  if p_patch ? 'name' then
    v_text := btrim(coalesce(p_patch ->> 'name', ''));
    if v_text = '' or char_length(v_text) > 60 then
      raise exception 'A name is 1 to 60 characters';
    end if;
    r.name := v_text;
  end if;
  if p_patch ? 'price_cents' then
    if jsonb_typeof(p_patch -> 'price_cents') <> 'number' then
      raise exception 'A price is a number of cents';
    end if;
    v_num := (p_patch ->> 'price_cents')::numeric;
    if v_num <> trunc(v_num) or v_num < 0 or v_num > 100000 then
      raise exception 'A price is between 0 and 1000 euro';
    end if;
    r.price_cents := v_num::integer;
  end if;
  if p_patch ? 'category' then
    v_text := p_patch ->> 'category';
    if v_text is null or v_text not in ('drink', 'food') then
      raise exception 'Category is drink or food';
    end if;
    r.category := v_text;
  end if;
  if p_patch ? 'ledger' then
    if jsonb_typeof(p_patch -> 'ledger') = 'null' then
      r.ledger := null;
    else
      v_text := p_patch ->> 'ledger';
      if v_text not in ('bier', 'bier-speciaal', 'fris', 'energie', 'chips', 'snoep', 'overig') then
        raise exception 'Unknown column';
      end if;
      r.ledger := v_text;
    end if;
  end if;
  if p_patch ? 'hidden' then
    if jsonb_typeof(p_patch -> 'hidden') <> 'boolean' then
      raise exception 'Hidden is true or false';
    end if;
    r.hidden := (p_patch ->> 'hidden')::boolean;
  end if;

  perform set_config('streepje.web_session', p_session_id, true);
  perform set_config('streepje.web_level', v_level::text, true);
  update public.session_items
     set name = r.name, price_cents = r.price_cents, category = r.category,
         ledger = r.ledger, hidden = r.hidden
   where id = p_item_id and session_id = p_session_id;
  perform set_config('streepje.web_session', '', true);
  perform set_config('streepje.web_level', '0', true);
end;
$$;

-- Een item aan het menu toevoegen. Geeft het id terug.
create or replace function public.web_add_menu_item(
  p_session_id text, p_name text, p_price_cents integer, p_category text, p_ledger text
)
returns text language plpgsql security definer
set search_path = public as $$
declare
  v_level integer := public.web_session_level(p_session_id);
  v_name text := btrim(coalesce(p_name, ''));
  v_id text := 'web-' || replace(gen_random_uuid()::text, '-', '');
begin
  if auth.uid() is null or v_level < 2 then
    raise exception 'No access';
  end if;
  if v_name = '' or char_length(v_name) > 60 then
    raise exception 'A name is 1 to 60 characters';
  end if;
  if p_price_cents is null or p_price_cents < 0 or p_price_cents > 100000 then
    raise exception 'A price is between 0 and 1000 euro';
  end if;
  if p_category is null or p_category not in ('drink', 'food') then
    raise exception 'Category is drink or food';
  end if;
  if p_ledger is not null
     and p_ledger not in ('bier', 'bier-speciaal', 'fris', 'energie', 'chips', 'snoep', 'overig') then
    raise exception 'Unknown column';
  end if;

  perform set_config('streepje.web_session', p_session_id, true);
  perform set_config('streepje.web_level', v_level::text, true);
  insert into public.session_items (id, session_id, name, price_cents, category, ledger)
  values (v_id, p_session_id, v_name, p_price_cents, p_category, p_ledger);
  perform set_config('streepje.web_session', '', true);
  perform set_config('streepje.web_level', '0', true);
  return v_id;
end;
$$;

-- Een persoon op een lijst wijzigen. p_patch bevat alleen wat verandert, met
-- sleutels uit: name, note, removed (true: van de lijst halen, false: terugzetten).
-- Een betaling of de manier van afrekenen kan hier niet.
create or replace function public.web_edit_person(p_session_id text, p_person_id text, p_patch jsonb)
returns void language plpgsql security definer
set search_path = public as $$
declare
  v_level integer := public.web_session_level(p_session_id);
  k text;
  r public.session_people%rowtype;
  v_text text;
  v_base jsonb;
  v_name text;
  v_note text;
  v_removed boolean;
begin
  if auth.uid() is null or v_level < 2 then
    raise exception 'No access';
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'Nothing to change';
  end if;

  for k in select jsonb_object_keys(p_patch) loop
    if k not in ('name', 'note', 'removed') then
      raise exception 'Cannot change %', k;
    end if;
  end loop;

  select * into r from public.session_people
   where id = p_person_id and session_id = p_session_id
   for update;
  if not found then
    raise exception 'No such person';
  end if;

  v_name := r.name;
  v_note := r.note;
  if p_patch ? 'name' then
    v_text := btrim(coalesce(p_patch ->> 'name', ''));
    if v_text = '' or char_length(v_text) > 60 then
      raise exception 'A name is 1 to 60 characters';
    end if;
    v_name := v_text;
  end if;
  if p_patch ? 'note' then
    if jsonb_typeof(p_patch -> 'note') = 'null' then
      v_note := null;
    else
      v_text := btrim(coalesce(p_patch ->> 'note', ''));
      if char_length(v_text) > 80 then
        raise exception 'A note is at most 80 characters';
      end if;
      v_note := nullif(v_text, '');
    end if;
  end if;
  if p_patch ? 'removed' then
    if jsonb_typeof(p_patch -> 'removed') <> 'boolean' then
      raise exception 'Removed is true or false';
    end if;
    v_removed := (p_patch ->> 'removed')::boolean;
  end if;

  -- De basis: alles wat NIET verandert, zoals het nu is. De samenvoeging van 026
  -- laat dat zoals het op de server staat, en neemt alleen over wat hier anders is.
  v_base := to_jsonb(r) - 'id' - 'session_id' - 'base' - 'applied_ops';
  if p_patch ? 'name' then v_base := v_base - 'name'; end if;
  if p_patch ? 'note' then v_base := v_base - 'note'; end if;
  if p_patch ? 'removed' then v_base := v_base - 'removed_at' - 'removed_by'; end if;
  v_base := v_base || jsonb_build_object('op', 'web:' || gen_random_uuid()::text);

  perform set_config('streepje.web_session', p_session_id, true);
  perform set_config('streepje.web_level', v_level::text, true);
  update public.session_people
     set name = v_name,
         note = v_note,
         removed_at = case
           when v_removed is null then r.removed_at
           when v_removed then coalesce(r.removed_at, now())
           else null end,
         removed_by = case
           when v_removed is null then r.removed_by
           when v_removed then coalesce(r.removed_by, 'Beheerpagina')
           else null end,
         base = v_base
   where id = p_person_id and session_id = p_session_id;
  perform set_config('streepje.web_session', '', true);
  perform set_config('streepje.web_level', '0', true);
end;
$$;

-- ------------------------------------------------------------ wie mag wat ----

do $$
declare
  f text;
begin
  execute 'revoke all on function public.web_edit_level(text) from public, anon, authenticated';

  foreach f in array array[
    'web_edit_menu_item(text, text, jsonb)',
    'web_add_menu_item(text, text, integer, text, text)',
    'web_edit_person(text, text, jsonb)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
