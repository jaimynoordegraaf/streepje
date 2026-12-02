-- 024: beheer op het web, fase 1 (alleen kijken en exporteren).
--
-- De penningmeester gebruikt de app niet, maar heeft de totalen en de exports
-- nodig. Voor hem komt een webpagina, waarop je inlogt met een e-mailadres en
-- een link. Dit bestand is de database-kant daarvan.
--
-- Hoe het werkt
--   1. Een groepsbeheerder (is_group_admin, 019/022) koppelt in de app een
--      e-mailadres aan de groep: invite_web_access. Dat staat dan in
--      group_web_access, nog zonder gebruiker.
--   2. Op de webpagina logt iemand in met een link per e-mail. Daarmee is het
--      adres bevestigd. claim_web_access zet dan de gebruiker bij het adres.
--   3. De pagina leest via de web_*-functies hieronder. Alleen wie gekoppeld is
--      krijgt iets terug.
--
-- Waarom functies en geen leesregels op de tabellen
--   Een leesregel op sessions of groups geeft alle kolommen mee, dus ook de
--   groepscode en de code van elke lijst. Wie zo'n code kent kan met een nieuw
--   toestel-account meedoen en dan wel turven en mensen hernoemen. De functies
--   hieronder geven alleen terug wat de pagina nodig heeft, zonder codes.
--   Er komt dus GEEN beleid op bestaande tabellen bij, en een webgebruiker is
--   geen lid van de groep: rechtstreeks lezen of schrijven levert niets op.
--
-- Rechten (kolom level)
--   1 kijken en exporteren. Dit is wat fase 1 gebruikt.
--   2 en 3 worden al bewaard, maar doen nog niets: ze zijn voor latere fasen
--   (menu en personen; betalingen, afsluiten en ledenlijst). Strepen weghalen
--   komt er nooit bij, in geen enkel recht.
--
-- Draai dit na 022 en 023. Het mag twee keer gedraaid worden. Er verandert niets
-- voor de telefoons: geen bestaande tabel, functie of regel wordt aangeraakt.

-- ------------------------------------------------------------- tabel ----

create table if not exists public.group_web_access (
  group_id    text not null references public.groups(id) on delete cascade,
  -- Altijd kleine letters. Een ander adres is een andere uitnodiging.
  email       text not null check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  level       smallint not null default 1 check (level between 1 and 3),
  -- Leeg tot de eigenaar van het adres voor het eerst inlogt (claim_web_access).
  user_id     uuid,
  invited_by  uuid,
  invited_at  timestamptz not null default now(),
  primary key (group_id, email)
);

create index if not exists group_web_access_user_idx on public.group_web_access (user_id);

-- Bewust zonder enig beleid: niemand leest of schrijft deze tabel rechtstreeks.
-- Alles gaat via de functies hieronder, die van de eigenaar zijn en dus langs
-- de beveiliging van de rijen heen mogen.
alter table public.group_web_access enable row level security;

-- ------------------------------------------------------- hulpfuncties ----

-- Het bevestigde e-mailadres van wie nu ingelogd is, of niets. Een anoniem
-- toestel heeft er geen, en een adres telt pas als de link uit de mail
-- gebruikt is (email_confirmed_at).
create or replace function public.web_email()
returns text language sql stable security definer
set search_path = public as $$
  select lower(u.email)
    from auth.users u
   where u.id = auth.uid()
     and u.email is not null
     and u.email_confirmed_at is not null
     and coalesce(u.is_anonymous, false) = false;
$$;

-- Het hoogste recht van wie nu ingelogd is in deze groep. 0: geen toegang.
create or replace function public.web_level(p_group_id text)
returns integer language sql stable security definer
set search_path = public as $$
  select coalesce(max(w.level), 0)::integer
    from public.group_web_access w
   where w.group_id = p_group_id
     and w.user_id = auth.uid()
     and auth.uid() is not null;
$$;

-- Hetzelfde, voor een lijst: via de groep waar hij bij hoort. Een lijst zonder
-- groep is voor het web onzichtbaar.
create or replace function public.web_session_level(p_session_id text)
returns integer language sql stable security definer
set search_path = public as $$
  select coalesce(public.web_level(s.group_id), 0)
    from public.sessions s
   where s.id = p_session_id and s.group_id is not null;
$$;

-- --------------------------------------------- koppelen, vanuit de app ----

-- Een e-mailadres aan de groep koppelen. Alleen een groepsbeheerder. Staat het
-- adres er al, dan wordt alleen het recht aangepast en blijft de gebruiker.
create or replace function public.invite_web_access(p_group_id text, p_email text, p_level integer default 1)
returns void language plpgsql security definer
set search_path = public as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
begin
  if auth.uid() is null or not public.is_group_admin(p_group_id) then
    raise exception 'Only a group admin may link an e-mail address';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Not a valid e-mail address';
  end if;
  if p_level is null or p_level < 1 or p_level > 3 then
    raise exception 'Level must be 1, 2 or 3';
  end if;

  insert into public.group_web_access (group_id, email, level, invited_by)
  values (p_group_id, v_email, p_level, auth.uid())
  on conflict (group_id, email)
  do update set level = excluded.level;
end;
$$;

create or replace function public.revoke_web_access(p_group_id text, p_email text)
returns void language plpgsql security definer
set search_path = public as $$
begin
  if auth.uid() is null or not public.is_group_admin(p_group_id) then
    raise exception 'Only a group admin may unlink an e-mail address';
  end if;
  delete from public.group_web_access
   where group_id = p_group_id and email = lower(btrim(coalesce(p_email, '')));
end;
$$;

-- Wie er gekoppeld is, voor het scherm in de app. Alleen een groepsbeheerder.
create or replace function public.list_web_access(p_group_id text)
returns table (email text, level integer, claimed boolean, invited_at timestamptz)
language plpgsql stable security definer
set search_path = public as $$
begin
  if auth.uid() is null or not public.is_group_admin(p_group_id) then
    raise exception 'Only a group admin may see who is linked';
  end if;
  return query
    select w.email, w.level::integer, (w.user_id is not null), w.invited_at
      from public.group_web_access w
     where w.group_id = p_group_id
     order by w.invited_at;
end;
$$;

-- ------------------------------------------- inloggen, vanaf de pagina ----

-- Na het inloggen: de gebruiker bij zijn uitnodigingen zetten. Zonder
-- bevestigd e-mailadres (dus ook voor een telefoon) is dat een fout. Mag
-- vaker aangeroepen worden; het antwoord is het aantal nieuwe koppelingen.
create or replace function public.claim_web_access()
returns integer language plpgsql security definer
set search_path = public as $$
declare
  v_email text := public.web_email();
  v_count integer;
begin
  if v_email is null then
    raise exception 'No confirmed e-mail address';
  end if;
  update public.group_web_access
     set user_id = auth.uid()
   where email = v_email and user_id is distinct from auth.uid();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ------------------------------------------------ lezen, voor de pagina ----

create or replace function public.web_groups()
returns table (id text, name text, level integer)
language sql stable security definer
set search_path = public as $$
  select g.id, g.name, w.level::integer
    from public.group_web_access w
    join public.groups g on g.id = w.group_id
   where w.user_id = auth.uid() and auth.uid() is not null
   order by g.name;
$$;

-- De lijsten van een groep, nieuwste eerst. Zonder de code van de lijst.
create or replace function public.web_sessions(p_group_id text)
returns table (id text, name text, kind text, closed boolean, created_at timestamptz)
language plpgsql stable security definer
set search_path = public as $$
begin
  if public.web_level(p_group_id) < 1 then
    raise exception 'No access';
  end if;
  return query
    select s.id, s.name, s.kind, s.closed, s.created_at
      from public.sessions s
     where s.group_id = p_group_id
     order by s.created_at desc;
end;
$$;

-- Eén lijst: wat het is, wie erop staat en het menu. De turven komen apart, in
-- stukken (web_entries). Een enkele jsonb-waarde, zodat de rijgrens van de
-- API (standaard 1000) hier niets afkapt.
create or replace function public.web_session(p_session_id text)
returns jsonb language plpgsql stable security definer
set search_path = public as $$
declare
  v_session record;
begin
  if public.web_session_level(p_session_id) < 1 then
    raise exception 'No access';
  end if;
  select s.id, s.name, s.kind, s.closed, s.created_at, s.group_id
    into v_session
    from public.sessions s where s.id = p_session_id;

  return jsonb_build_object(
    'session', jsonb_build_object(
      'id', v_session.id, 'name', v_session.name, 'kind', v_session.kind,
      'closed', v_session.closed, 'created_at', v_session.created_at,
      'group_id', v_session.group_id),
    'people', (select coalesce(jsonb_agg(to_jsonb(p) order by p.name, p.id), '[]'::jsonb)
                 from public.session_people p where p.session_id = p_session_id),
    'items',  (select coalesce(jsonb_agg(to_jsonb(i) order by i.name, i.id), '[]'::jsonb)
                 from public.session_items i where i.session_id = p_session_id)
  );
end;
$$;

-- De turven van een lijst, hoogstens p_limit per keer, op tijd en dan op id.
-- Om verder te lezen geeft de pagina created_at en id van de laatste terug.
-- Het antwoord is één jsonb-lijst, dus niet afgekapt bij 1000 rijen.
create or replace function public.web_entries(
  p_session_id text,
  p_after_at timestamptz default null,
  p_after_id text default null,
  p_limit integer default 1000
)
returns jsonb language plpgsql stable security definer
set search_path = public as $$
begin
  if public.web_session_level(p_session_id) < 1 then
    raise exception 'No access';
  end if;
  return (
    select coalesce(jsonb_agg(to_jsonb(e) order by e.created_at, e.id), '[]'::jsonb)
      from (
        select o.*
          from public.order_entries o
         where o.session_id = p_session_id
           and (p_after_at is null or (o.created_at, o.id) > (p_after_at, coalesce(p_after_id, '')))
         order by o.created_at, o.id
         limit greatest(1, least(coalesce(p_limit, 1000), 2000))
      ) e
  );
end;
$$;

-- ------------------------------------------------------ wie mag wat ----

-- Een nieuwe functie is in Supabase standaard voor iedereen aan te roepen. De
-- hulpfuncties zijn alleen voor de andere functies; de rest alleen voor wie is
-- ingelogd. Wat een functie daarna terugkrijgt, bepaalt hijzelf hierboven.
do $$
declare
  f text;
begin
  foreach f in array array[
    'web_email()', 'web_level(text)', 'web_session_level(text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;

  foreach f in array array[
    'invite_web_access(text, text, integer)', 'revoke_web_access(text, text)',
    'list_web_access(text)', 'claim_web_access()', 'web_groups()',
    'web_sessions(text)', 'web_session(text)',
    'web_entries(text, timestamptz, text, integer)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
