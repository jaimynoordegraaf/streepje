-- 033: reparaties uit de beveiligingsaudit van 8 december 2026.
--
-- De publishable sleutel zit in de app en in de website, en iedereen kan zonder
-- e-mailadres een account krijgen. Wat een aangemeld toestel bij de database mag,
-- mag dus iedereen. Deze migratie dicht vijf dingen:
--
--   1. Een toestel kon zijn eigen rij in group_members of session_members naar een
--      andere groep of lijst verplaatsen, en was daar dan lid zonder code. Vanaf nu
--      mag een toestel alleen nog zijn naam wijzigen.
--   2. Turven hadden geen grenzen: een duizendtal in één regel mocht, en bij een
--      onbekend item gold de prijs van de telefoon, ook een negatieve.
--   3. Een groepscode mocht eindeloos geraden worden, en een code van een losse
--      lijst gaf toegang tot die lijst.
--   4. Een toestel dat uit de groep is gehaald (032), of zelf vertrok, bleef
--      beheerder van zijn oude lijsten.
--   5. Wat Supabase zelf aanwees: functies die anon mocht aanroepen, en drie
--      hulpfuncties zonder vaste search_path.
--
-- Wat NIET verandert: bestaande codes blijven geldig, en aan bestaande turven,
-- prijzen en toestellen verandert het draaien van dit bestand niets. Een app van
-- vóór deze migratie blijft werken.
--
-- Draai dit na 032. Het is veilig om twee keer te draaien, en het raakt niets uit
-- 030 (betaallink). De proef is `node supabase/test/beveiliging.mjs`.

-- ------------------------------------------------ 1. lid blijft lid van ----

-- De policies (members_name_own, group_members_name_own) keken alleen of de rij
-- van de aanroeper zelf is, niet welke kolom er wijzigt. Een wijziging zonder
-- filter kwam er daardoor langs. (Filtert het verzoek op een kolom, dan weigerde
-- Postgres al: hij toetst de nieuwe rij dan ook aan de leesregel.) Dit recht per
-- kolom sluit beide. Lid worden en vertrekken loopt via de functies, die zijn er
-- niet van afhankelijk.
revoke update on public.group_members, public.session_members from public, anon, authenticated;
grant update (name) on public.group_members   to authenticated;
grant update (name) on public.session_members to authenticated;

-- --------------------------------------------- 2. grenzen aan een turf ----

-- De prijs van een turf komt van het menu op de server, nooit van de telefoon.
--
-- Kent de server het item (nog) niet, dan blijft de prijs leeg. Dat gebeurt als
-- een beheertoestel zonder internet een item toevoegde en de turf eerder aankomt
-- dan het item. Leeg betekent: telt tegen de menuprijs zodra het item er is. Een
-- prijs van 0 zou zo'n turf voorgoed gratis maken, en de prijs van de telefoon
-- overnemen is precies het lek. Een item dat nooit komt, telt nergens mee.
--
-- De grens van 0 tot 100000 cent is die van de website (027).
create or replace function public.fill_entry_price()
returns trigger language plpgsql security definer
set search_path = public as $$
declare
  v_price integer;
begin
  select i.price_cents into v_price
    from public.session_items i
   where i.id = new.item_id
     and i.session_id = new.session_id;

  if found then
    new.price_cents := least(greatest(v_price, 0), 100000);
  elsif auth.uid() is not null then
    new.price_cents := null;
  end if;
  return new;
end;
$$;

-- Komt het item alsnog, dan krijgen de turven die erop wachtten de prijs van dat
-- moment. Anders zou een latere prijswijziging ze nog verschuiven.
create or replace function public.price_waiting_entries()
returns trigger language plpgsql security definer
set search_path = public as $$
begin
  update public.order_entries e
     set price_cents = least(greatest(new.price_cents, 0), 100000)
   where e.session_id = new.session_id
     and e.item_id = new.id
     and e.price_cents is null;
  return null;
end;
$$;

revoke all on function public.price_waiting_entries() from public, anon, authenticated;

drop trigger if exists session_items_price_waiting on public.session_items;
create trigger session_items_price_waiting
  after insert on public.session_items
  for each row execute function public.price_waiting_entries();

-- Een regel is 1 tot en met 100 erbij, of van een beheerder 1 tot en met 100 eraf.
-- Al het andere wordt stil overgeslagen, niet geweigerd (012): een fout zou de
-- hele verzending van die telefoon tegenhouden, en dan blijft hij voorgoed
-- offline. De app ziet dat de regel er niet is en haalt hem ook bij zichzelf weg.
create or replace function public.guard_entry()
returns trigger language plpgsql security definer
set search_path = public as $$
begin
  -- De SQL-editor en ander werk op de server hebben geen gebruiker.
  if auth.uid() is null then
    return new;
  end if;
  if new.delta = 0 or new.delta < -100 or new.delta > 100 then
    return null;
  end if;
  if new.delta < 0 and not public.is_admin(new.session_id) then
    return null;
  end if;
  return new;
end;
$$;

-- ------------------------------------------------- 3. codes raden ----

-- Verkeerde groepscodes, per toestel. Niemand leest of schrijft hier rechtstreeks.
create table if not exists public.join_attempts (
  user_id  uuid not null,
  at       timestamptz not null default now()
);
create index if not exists join_attempts_user_idx on public.join_attempts (user_id, at);
alter table public.join_attempts enable row level security;
revoke all on public.join_attempts from public, anon, authenticated;

-- Meedoen met een groepscode, hooguit tien verkeerde codes per uur.
--
-- Bij een verkeerde code komt er een leeg antwoord en geen fout. Een fout draait
-- alles terug wat de functie deed, ook het onthouden van de poging, en dan telt er
-- nooit iets. De app maakt van een leeg antwoord dezelfde melding als eerst.
create or replace function public.join_group(p_join_code text)
returns text language plpgsql security definer
set search_path = public as $$
declare
  v_id text;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;

  -- Om de beurt per toestel. Anders zien honderd pogingen tegelijk allemaal nog
  -- nul mislukte.
  perform pg_advisory_xact_lock(hashtextextended('join_group:' || auth.uid()::text, 0));

  -- Bewust vóór het opzoeken: in een verzoek dat niets mag schrijven stopt het
  -- dan hier, voor er iets over de code te merken is.
  delete from public.join_attempts where at < now() - interval '1 hour';

  if (select count(*) from public.join_attempts where user_id = auth.uid()) >= 10 then
    raise exception 'Too many attempts';
  end if;

  select id into v_id from public.groups where join_code = upper(trim(p_join_code));
  if v_id is null then
    insert into public.join_attempts (user_id) values (auth.uid());
    return null;
  end if;

  insert into public.group_members (group_id, user_id)
  values (v_id, auth.uid())
  on conflict do nothing;

  return v_id;
end;
$$;

revoke all on function public.join_group(text) from public, anon;
grant execute on function public.join_group(text) to authenticated;

-- Een groep maken met een code die al bestaat geeft een fout. Zonder grens is dat
-- een tweede manier om codes te raden, langs join_group heen. Tien groepen per uur
-- is voor gewoon gebruik ruim genoeg. Verder is dit de versie van 019.
create or replace function public.create_group(p_id text, p_name text, p_join_code text)
returns void language plpgsql security definer
set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('create_group:' || auth.uid()::text, 0));
  if (
    select count(*) from public.groups
     where created_by = auth.uid() and created_at > now() - interval '1 hour'
  ) >= 10 then
    raise exception 'Too many attempts';
  end if;

  insert into public.groups (id, name, join_code, created_by)
  values (p_id, p_name, upper(p_join_code), auth.uid());

  insert into public.group_members (group_id, user_id)
  values (p_id, auth.uid());

  insert into public.group_admins (group_id, user_id, added_by)
  values (p_id, auth.uid(), auth.uid());
end;
$$;

revoke all on function public.create_group(text, text, text) from public, anon;
grant execute on function public.create_group(text, text, text) to authenticated;

-- Je aanmelden bij een lijst kan alleen nog als je er al bij mag: de lijst hoort
-- bij jouw groep, of je deed er al aan mee. De code van een lijst geeft dus zelf
-- geen toegang meer, en raden heeft geen zin.
--
-- Daarom telt deze functie geen pogingen. Elk "nee" is hetzelfde antwoord, of de
-- code nu bestaat of niet, dus er valt niets uit te leren. En wel tellen zou een
-- gewoon toestel straffen: een teruggezet bewaarbestand met losse lijsten probeert
-- ze allemaal opnieuw, en kon dan een uur lang ook niet bij de groep.
create or replace function public.join_session(p_join_code text)
returns text language plpgsql security definer
set search_path = public as $$
declare
  v_id text;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;

  select id into v_id from public.sessions where join_code = upper(trim(p_join_code));
  if v_id is null or not coalesce(public.is_member(v_id), false) then
    raise exception 'No session with that code';
  end if;

  insert into public.session_members (session_id, user_id)
  values (v_id, auth.uid())
  on conflict do nothing;

  return v_id;
end;
$$;

revoke all on function public.join_session(text) from public, anon;
grant execute on function public.join_session(text) to authenticated;

-- ------------------------------ 4. weg uit de groep is weg uit de lijsten ----

-- Haalt een toestel uit alle lijsten van een groep, ook als beheerder.
--
-- Een lijst houdt altijd minstens één beheerder, anders kan niemand er nog iets
-- corrigeren (013). Was dit toestel de laatste, dan neemt p_heir het over: een
-- groepsbeheerder, want die is verantwoordelijk voor de groep. Op zijn telefoon
-- stelt hij voor die lijst een eigen correctiecode in, zoals elke nieuwe
-- beheerder. Is er niemand om het over te nemen, dan blijft het toestel staan.
--
-- Alleen voor de twee functies hieronder; niemand kan hem zelf aanroepen.
create or replace function public.drop_from_group_lists(p_group_id text, p_user_id uuid, p_heir uuid)
returns void language plpgsql security definer
set search_path = public as $$
declare
  v_session text;
  v_last boolean;
begin
  for v_session in
    select s.id from public.sessions s
     where s.group_id = p_group_id
       and (
         exists (select 1 from public.session_admins a where a.session_id = s.id and a.user_id = p_user_id)
         or exists (select 1 from public.session_members m where m.session_id = s.id and m.user_id = p_user_id)
       )
     order by s.id
       for update of s
  loop
    select exists (
      select 1 from public.session_admins a where a.session_id = v_session and a.user_id = p_user_id
    ) and not exists (
      select 1 from public.session_admins a where a.session_id = v_session and a.user_id <> p_user_id
    ) into v_last;

    if v_last then
      continue when p_heir is null;

      insert into public.session_members (session_id, user_id, name)
      values (
        v_session, p_heir,
        (select g.name from public.group_members g where g.group_id = p_group_id and g.user_id = p_heir)
      )
      on conflict do nothing;

      insert into public.session_admins (session_id, user_id, added_by)
      values (v_session, p_heir, auth.uid())
      on conflict do nothing;
    end if;

    delete from public.session_admins  where session_id = v_session and user_id = p_user_id;
    delete from public.session_members where session_id = v_session and user_id = p_user_id;
  end loop;
end;
$$;

revoke all on function public.drop_from_group_lists(text, uuid, uuid) from public, anon, authenticated;

-- De versie van 032, met een ander einde: ook het beheer van de lijsten gaat weg.
-- Wie weghaalt, neemt een lijst over die anders geen beheerder meer zou hebben.
create or replace function public.remove_group_member(p_group_id text, p_user_id uuid)
returns void language plpgsql security definer
set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;

  -- Eerst vergrendelen, dan pas kijken of de aanroeper beheerder is. Zo kunnen
  -- twee beheerders die elkaar tegelijk weghalen dat niet allebei doen: de
  -- tweede is dan al geen beheerder meer.
  perform 1 from public.groups where id = p_group_id for update;

  if not public.is_group_admin(p_group_id) then
    raise exception 'Only a group admin may remove phones from the group';
  end if;

  if p_user_id = auth.uid() then
    raise exception 'Use leave_group to leave the group yourself';
  end if;

  if not exists (
    select 1 from public.group_members m
     where m.group_id = p_group_id and m.user_id = p_user_id
  ) and not exists (
    select 1 from public.group_admins a
     where a.group_id = p_group_id and a.user_id = p_user_id
  ) then
    raise exception 'That phone is not in this group';
  end if;

  delete from public.group_admins
   where group_id = p_group_id and user_id = p_user_id;

  delete from public.group_members
   where group_id = p_group_id and user_id = p_user_id;

  perform public.drop_from_group_lists(p_group_id, p_user_id, auth.uid());
end;
$$;

revoke all on function public.remove_group_member(text, uuid) from public, anon;
grant execute on function public.remove_group_member(text, uuid) to authenticated;

-- De versie van 022, met hetzelfde einde. Een lijst waarvan dit toestel de laatste
-- beheerder was, gaat naar de groepsbeheerder die dat het langst is en die nog in
-- de groep zit.
create or replace function public.leave_group(p_group_id text)
returns void language plpgsql security definer
set search_path = public as $$
declare
  v_other_admins int;
  v_other_members int;
  v_heir uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;

  -- Wie niet in de groep zit, heeft hier niets te verlaten.
  if not public.is_group_member(p_group_id) and not public.is_group_admin(p_group_id) then
    return;
  end if;

  perform 1 from public.groups where id = p_group_id for update;

  if public.is_group_admin(p_group_id) then
    select count(*) into v_other_admins
      from public.group_admins
     where group_id = p_group_id and user_id <> auth.uid();

    select count(*) into v_other_members
      from public.group_members
     where group_id = p_group_id and user_id <> auth.uid();

    if v_other_admins = 0 and v_other_members > 0 then
      raise exception 'last admin of this group';
    end if;

    delete from public.group_admins
     where group_id = p_group_id and user_id = auth.uid();
  end if;

  delete from public.group_members
   where group_id = p_group_id and user_id = auth.uid();

  select a.user_id into v_heir
    from public.group_admins a
    join public.group_members m on m.group_id = a.group_id and m.user_id = a.user_id
   where a.group_id = p_group_id
   order by a.added_at, a.user_id
   limit 1;

  perform public.drop_from_group_lists(p_group_id, auth.uid(), v_heir);
end;
$$;

revoke all on function public.leave_group(text) from public, anon;
grant execute on function public.leave_group(text) to authenticated;

-- ------------------------------------- 5. waarschuwingen van Supabase ----

-- Postgres geeft elke nieuwe functie aan iedereen (public), dus ook aan anon:
-- wie alleen de publishable sleutel heeft en zich niet aanmeldt. Alle functies
-- hieronder weigeren dat al zelf ('Not signed in'), maar dat hoort de deur te
-- doen, niet de functie. Voortaan mogen alleen aangemelde toestellen ze aanroepen.
-- De app meldt zich altijd aan (anoniem is ook aangemeld: rol authenticated), de
-- website ook. Voor hen verandert er dus niets.
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.add_admin(text, uuid)',
    'public.add_group_admin(text, uuid)',
    'public.create_group(text, text, text)',
    'public.create_session(text, text, text, text)',
    'public.delete_session(text)',
    'public.join_group(text)',
    'public.join_session(text)',
    'public.leave_group(text)',
    'public.leave_session(text)',
    'public.remove_admin(text, uuid)',
    'public.remove_group_admin(text, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;

-- Functies die alleen als trigger draaien. Een trigger heeft geen recht nodig om
-- af te gaan, dus hier mag niemand ze rechtstreeks aanroepen.
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.fill_entry_price()',
    'public.guard_entry()',
    'public.guard_menu()',
    'public.guard_people()',
    'public.guard_roster()',
    'public.guard_session()'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end;
$$;

-- is_member, is_admin, is_host, is_group_member en is_group_admin blijven voor
-- anon open, bewust. De leesregels van de tabellen roepen ze aan, ook bij een
-- verzoek zonder aanmelding, zoals de dagelijkse wekker (supabase-wakker.yml)
-- dat doet. Zonder recht zou zo'n verzoek een fout geven in plaats van een lege
-- lijst. Ze zeggen alleen iets over auth.uid(), en dat is voor anon leeg: het
-- antwoord is dan altijd nee. Supabase blijft over deze vijf waarschuwen.

-- Een vaste search_path, zodat niemand ze met een eigen schema kan omleiden.
alter function public.base_has(jsonb, text, text) set search_path = public;
alter function public.remember_op(text[], text) set search_path = public;
alter function public.web_edit_level(text) set search_path = public;
