-- 023: ook een lopende rekening kan dicht, en heropenen is een eigen vraag.
--
-- Er komt elk tertaal een nieuwe lopende rekening. De oude moet dan dicht
-- terwijl hij zichtbaar blijft. 011 (en 014) zetten een rekening altijd weer
-- open; die regel verdwijnt. Er wordt hier niets open- of dichtgezet.
--
-- Heropenen gaat voortaan alleen via reopen_session. Een gewone wijziging van
-- de lijst kan hem wel dichtzetten, maar nooit weer open: een beheertelefoon
-- die lang niet verbonden was stuurt zijn oude stand mee, en maakte daarmee een
-- afgesloten lijst ongemerkt weer open. Dat werkt meteen op elke telefoon, ook
-- met een oudere versie van de app.
--
-- Turven worden op een afgesloten lijst nog steeds aangenomen (zie 011): een
-- telefoon die offline was kan turven hebben van voor het afsluiten.
--
-- Draai dit na 022 en VOORDAT de app met het afsluiten naar de telefoons gaat.
-- Het mag nog een keer gedraaid worden.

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

  -- Afsluiten is aan een beheerder. Van ieder ander wordt de wijziging genegeerd
  -- in plaats van geweigerd, zodat een oudere app blijft synchroniseren.
  if not public.is_admin(old.id) then
    new.closed := old.closed;
  end if;

  -- Weer open kan alleen als reopen_session het voor precies deze lijst vraagt.
  if old.closed and new.closed is distinct from true
     and coalesce(current_setting('streepje.reopen', true), '') <> old.id then
    new.closed := true;
  end if;
  return new;
end;
$$;

create or replace function public.reopen_session(p_session_id text)
returns void language plpgsql security definer
set search_path = public as $$
begin
  if auth.uid() is null or not public.is_admin(p_session_id) then
    raise exception 'Only an admin may reopen a list';
  end if;
  -- Geldt alleen binnen deze transactie, en wordt meteen weer leeggemaakt.
  perform set_config('streepje.reopen', p_session_id, true);
  update public.sessions set closed = false where id = p_session_id;
  perform set_config('streepje.reopen', '', true);
end;
$$;

revoke all on function public.reopen_session(text) from public, anon;
grant execute on function public.reopen_session(text) to authenticated;

-- Zodat de server de nieuwe functie meteen kent.
notify pgrst, 'reload schema';
