-- 028: beheer op het web, fase 3: betalingen, afsluiten en de ledenlijst.
--
-- Een webgebruiker met recht 3 (group_web_access.level, 024) mag daarnaast:
--   * een betaling vastleggen of terugboeken bij een persoon op een lijst;
--   * een lijst afsluiten en weer openen;
--   * de ledenlijst van de groep beheren: namen en speltakken.
-- Een streep weghalen of een correctie kan het web nog steeds niet, in geen enkel
-- recht: dat blijft op de telefoon, met de code. Recht 2 doet hiervan niets.
--
-- Hoe het werkt (zoals 027)
--   Elke wijziging gaat via een van de functies hieronder. Die controleren het recht
--   van de gebruiker in de groep van de lijst, controleren de waarden, en zetten
--   voor de duur van één transactie "deze lijst, dit recht" in (streepje.web_session
--   en streepje.web_level). De bewakers guard_people en guard_menu (027) kijken
--   daarnaar voor de betaling; guard_session krijgt hieronder dezelfde uitzondering
--   voor afsluiten. De ledenlijst hoeft geen uitzondering: de bewaker daarvan
--   (guard_roster, 019) kijkt niet naar wie schrijft, en de regel dat alleen een
--   groepsbeheerder schrijft zit in het beleid, dat een functie van de eigenaar
--   omzeilt nadat het recht gecontroleerd is.
--
-- Betalingen
--   Een betaling is geen "nieuwe stand" maar een bedrag erbij (of eraf): zo tellen
--   twee toestellen die allebei geld aannamen allebei mee (026). Elke aanroep geeft
--   een eigen verzendnummer mee (p_op). Een verzending die al verwerkt is, bijvoorbeeld
--   omdat het antwoord wegviel en de pagina het opnieuw probeert, telt niet nog een
--   keer: de bewaker kent het nummer al (applied_ops). Het totaal kan niet onder nul.
--
-- Afsluiten
--   Afsluiten zet closed op waar. Weer openen loopt, net als bij reopen_session (023),
--   via streepje.reopen voor precies deze lijst, zodat een toestel met een oude stand
--   een lijst niet per ongeluk heropent. Turven worden op een afgesloten lijst nog
--   steeds aangenomen (011): een telefoon die offline was kan turven van voor het
--   afsluiten hebben.
--
-- Draai dit na 027. Het mag twee keer gedraaid worden. guard_session wordt vervangen
-- door de versie van 023 plus de uitzondering.

-- ------------------------------------------------------------- bewaker ----

create or replace function public.guard_session()
returns trigger language plpgsql security definer
set search_path = public as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  new.id := old.id;
  new.kind := old.kind;
  new.join_code := old.join_code;
  new.host_id := old.host_id;
  new.created_at := old.created_at;

  -- Een lijst bij een groep zetten mag alleen een beheerder van die lijst,
  -- alleen als de lijst nog bij geen enkele groep hoort, en alleen bij een
  -- groep waar de beheerder zelf in zit (014).
  if new.group_id is distinct from old.group_id then
    if old.group_id is null
       and new.group_id is not null
       and public.is_admin(old.id)
       and public.is_group_member(new.group_id) then
      null; -- toegestaan
    else
      new.group_id := old.group_id;
    end if;
  end if;

  -- Afsluiten is aan een beheerder, of aan een webbeheerder met recht 3 (028, alleen
  -- via web_set_closed). Van ieder ander wordt de wijziging genegeerd in plaats van
  -- geweigerd, zodat een oudere app blijft synchroniseren.
  if not (public.is_admin(old.id) or public.web_edit_level(old.id) >= 3) then
    new.closed := old.closed;
  end if;

  -- Weer open kan alleen als reopen_session (of web_set_closed) het voor precies deze
  -- lijst vraagt.
  if old.closed and new.closed is distinct from true
     and coalesce(current_setting('streepje.reopen', true), '') <> old.id then
    new.closed := true;
  end if;
  return new;
end;
$$;

-- ------------------------------------------------------- betalingen ----

-- Een bedrag bij de betaling van een persoon optellen (of aftrekken, bij een negatief
-- bedrag). Geeft het nieuwe totaal terug, in centen.
create or replace function public.web_add_payment(
  p_session_id text, p_person_id text, p_cents integer, p_op text
)
returns integer language plpgsql security definer
set search_path = public as $$
declare
  v_level integer := public.web_session_level(p_session_id);
  r public.session_people%rowtype;
  v_base jsonb;
  v_total integer;
begin
  if auth.uid() is null or v_level < 3 then
    raise exception 'No access';
  end if;
  if p_cents is null or p_cents = 0 or abs(p_cents) > 1000000 then
    raise exception 'An amount is at most 10000 euro, and not zero';
  end if;
  if p_op is null or char_length(btrim(p_op)) < 8 or char_length(p_op) > 80 then
    raise exception 'A payment needs a unique number';
  end if;

  select * into r from public.session_people
   where id = p_person_id and session_id = p_session_id
   for update;
  if not found then
    raise exception 'No such person';
  end if;
  if r.paid_cents + p_cents < 0 then
    raise exception 'A payment cannot go below zero';
  end if;

  -- Alles wat niet verandert zoals het nu is. paid_at mist alleen bij een bedrag erbij:
  -- dan telt het moment van nu.
  v_base := to_jsonb(r) - 'id' - 'session_id' - 'base' - 'applied_ops';
  v_base := v_base || jsonb_build_object('op', 'web:' || btrim(p_op));

  perform set_config('streepje.web_session', p_session_id, true);
  perform set_config('streepje.web_level', v_level::text, true);
  update public.session_people
     set paid_cents = r.paid_cents + p_cents,
         paid_at = case when p_cents > 0 then now() else r.paid_at end,
         base = v_base
   where id = p_person_id and session_id = p_session_id;
  perform set_config('streepje.web_session', '', true);
  perform set_config('streepje.web_level', '0', true);

  select paid_cents into v_total from public.session_people where id = p_person_id;
  return v_total;
end;
$$;

-- --------------------------------------------------------- afsluiten ----

-- Een lijst afsluiten (p_closed waar) of weer openen (onwaar).
create or replace function public.web_set_closed(p_session_id text, p_closed boolean)
returns void language plpgsql security definer
set search_path = public as $$
declare
  v_level integer := public.web_session_level(p_session_id);
begin
  if auth.uid() is null or v_level < 3 then
    raise exception 'No access';
  end if;
  if p_closed is null then
    raise exception 'Closed is true or false';
  end if;

  perform set_config('streepje.web_session', p_session_id, true);
  perform set_config('streepje.web_level', v_level::text, true);
  if not p_closed then
    perform set_config('streepje.reopen', p_session_id, true);
  end if;
  update public.sessions set closed = p_closed where id = p_session_id;
  perform set_config('streepje.reopen', '', true);
  perform set_config('streepje.web_session', '', true);
  perform set_config('streepje.web_level', '0', true);
end;
$$;

-- ------------------------------------------------------- ledenlijst ----

-- De ledenlijst en de speltakken van de groep, voor recht 3.
create or replace function public.web_roster(p_group_id text)
returns jsonb language plpgsql stable security definer
set search_path = public as $$
begin
  if auth.uid() is null or public.web_level(p_group_id) < 3 then
    raise exception 'No access';
  end if;
  return jsonb_build_object(
    'sections', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.name, s.id), '[]'::jsonb)
                   from public.group_sections s where s.group_id = p_group_id),
    'members',  (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'section_id', m.section_id, 'removed_at', m.removed_at) order by m.name, m.id), '[]'::jsonb)
                   from public.group_roster m where m.group_id = p_group_id)
  );
end;
$$;

-- Een naam toevoegen. Een naam die er al staat maar weggehaald is, wordt teruggezet
-- (zoals in de app); een naam die er al staat en meedoet, wordt geweigerd.
create or replace function public.web_roster_add(p_group_id text, p_name text, p_section_id text)
returns text language plpgsql security definer
set search_path = public as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_key text;
  r public.group_roster%rowtype;
  v_id text := 'web-' || replace(gen_random_uuid()::text, '-', '');
begin
  if auth.uid() is null or public.web_level(p_group_id) < 3 then
    raise exception 'No access';
  end if;
  if v_name = '' or char_length(v_name) > 60 then
    raise exception 'A name is 1 to 60 characters';
  end if;
  if p_section_id is not null and not exists (
    select 1 from public.group_sections s where s.id = p_section_id and s.group_id = p_group_id
  ) then
    raise exception 'No such section';
  end if;

  v_key := lower(regexp_replace(v_name, '\s+', ' ', 'g'));
  select * into r from public.group_roster m
   where m.group_id = p_group_id and lower(regexp_replace(btrim(m.name), '\s+', ' ', 'g')) = v_key
   for update;
  if found then
    if r.removed_at is null then
      raise exception 'Name already exists';
    end if;
    update public.group_roster
       set removed_at = null, section_id = coalesce(p_section_id, r.section_id)
     where id = r.id;
    return r.id;
  end if;

  insert into public.group_roster (id, group_id, name, section_id)
  values (v_id, p_group_id, v_name, p_section_id);
  return v_id;
end;
$$;

-- Een naam wijzigen: name, section_id (of leeg), removed (waar: weghalen, onwaar: terugzetten).
create or replace function public.web_roster_edit(p_group_id text, p_id text, p_patch jsonb)
returns void language plpgsql security definer
set search_path = public as $$
declare
  k text;
  r public.group_roster%rowtype;
  v_text text;
begin
  if auth.uid() is null or public.web_level(p_group_id) < 3 then
    raise exception 'No access';
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'Nothing to change';
  end if;
  for k in select jsonb_object_keys(p_patch) loop
    if k not in ('name', 'section_id', 'removed') then
      raise exception 'Cannot change %', k;
    end if;
  end loop;

  select * into r from public.group_roster where id = p_id and group_id = p_group_id for update;
  if not found then
    raise exception 'No such member';
  end if;

  if p_patch ? 'name' then
    v_text := btrim(coalesce(p_patch ->> 'name', ''));
    if v_text = '' or char_length(v_text) > 60 then
      raise exception 'A name is 1 to 60 characters';
    end if;
    r.name := v_text;
  end if;
  if p_patch ? 'section_id' then
    if jsonb_typeof(p_patch -> 'section_id') = 'null' then
      r.section_id := null;
    else
      v_text := p_patch ->> 'section_id';
      if not exists (select 1 from public.group_sections s where s.id = v_text and s.group_id = p_group_id) then
        raise exception 'No such section';
      end if;
      r.section_id := v_text;
    end if;
  end if;
  if p_patch ? 'removed' then
    if jsonb_typeof(p_patch -> 'removed') <> 'boolean' then
      raise exception 'Removed is true or false';
    end if;
    r.removed_at := case when (p_patch ->> 'removed')::boolean then coalesce(r.removed_at, now()) else null end;
  end if;

  begin
    update public.group_roster
       set name = r.name, section_id = r.section_id, removed_at = r.removed_at
     where id = p_id;
  exception when unique_violation then
    raise exception 'Name already exists';
  end;
end;
$$;

-- Een speltak toevoegen, hernoemen of weghalen. De namen die erbij hoorden blijven
-- staan, zonder speltak (zoals in de app).
create or replace function public.web_section_add(p_group_id text, p_name text)
returns text language plpgsql security definer
set search_path = public as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_id text := 'web-' || replace(gen_random_uuid()::text, '-', '');
begin
  if auth.uid() is null or public.web_level(p_group_id) < 3 then
    raise exception 'No access';
  end if;
  if v_name = '' or char_length(v_name) > 60 then
    raise exception 'A name is 1 to 60 characters';
  end if;
  begin
    insert into public.group_sections (id, group_id, name) values (v_id, p_group_id, v_name);
  exception when unique_violation then
    raise exception 'Name already exists';
  end;
  return v_id;
end;
$$;

create or replace function public.web_section_edit(p_group_id text, p_id text, p_name text)
returns void language plpgsql security definer
set search_path = public as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_rows integer;
begin
  if auth.uid() is null or public.web_level(p_group_id) < 3 then
    raise exception 'No access';
  end if;
  if v_name = '' or char_length(v_name) > 60 then
    raise exception 'A name is 1 to 60 characters';
  end if;
  begin
    update public.group_sections set name = v_name where id = p_id and group_id = p_group_id;
    get diagnostics v_rows = row_count;
  exception when unique_violation then
    raise exception 'Name already exists';
  end;
  if v_rows = 0 then
    raise exception 'No such section';
  end if;
end;
$$;

create or replace function public.web_section_remove(p_group_id text, p_id text)
returns void language plpgsql security definer
set search_path = public as $$
begin
  if auth.uid() is null or public.web_level(p_group_id) < 3 then
    raise exception 'No access';
  end if;
  delete from public.group_sections where id = p_id and group_id = p_group_id;
  if not found then
    raise exception 'No such section';
  end if;
end;
$$;

-- ------------------------------------------------------------ wie mag wat ----

do $$
declare
  f text;
begin
  foreach f in array array[
    'web_add_payment(text, text, integer, text)',
    'web_set_closed(text, boolean)',
    'web_roster(text)',
    'web_roster_add(text, text, text)',
    'web_roster_edit(text, text, jsonb)',
    'web_section_add(text, text)',
    'web_section_edit(text, text, text)',
    'web_section_remove(text, text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
