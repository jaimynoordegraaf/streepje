-- 032: een groepsbeheerder haalt een ander toestel uit de groep.
--
-- Tot nu toe kon een toestel alleen zichzelf uit de groep halen (leave_group,
-- 022). Dat is niet genoeg als een toestel een nieuwe anonieme aanmelding
-- krijgt: het oude account blijft dan voor altijd in de groep staan, soms als
-- groepsbeheerder, en het toestel staat er twee keer in. Niemand heeft het oude
-- account nog, dus het kan zichzelf ook niet meer weghalen.
--
-- remove_group_member doet voor een ander wat leave_group voor jezelf doet:
--
--   - uit group_members, dus geen lid meer en geen toegang tot de lijsten van
--     de groep via de groep (is_member);
--   - uit group_admins, dus ook geen groepsbeheerder meer;
--   - uit session_members van de lijsten van de groep, zodat er geen
--     achterdeur blijft via een eigen aanmelding bij een lijst. Behalve waar het
--     toestel beheerder van die lijst is (session_admins): beheer van een lijst
--     is niet van de groepsbeheerder (022), en een lijst mag niet zonder
--     beheerder achterblijven. Die rijen blijven dus staan.
--
-- Alleen een groepsbeheerder mag het, en niet voor zichzelf: daarvoor is
-- leave_group, met zijn eigen regel voor de laatste beheerder. Omdat de aanroeper
-- zelf groepsbeheerder is en blijft, houdt de groep altijd minstens één
-- beheerder over.
--
-- Een weggehaald toestel kan met de groepscode gewoon weer meedoen. Dit is
-- opruimen, geen ban.
--
-- Draai dit in de SQL-editor van het Supabase-project, na 022. Het is veilig om
-- twee keer te draaien, en het raakt geen andere functie.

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

  delete from public.session_members m
   using public.sessions s
   where s.id = m.session_id
     and s.group_id = p_group_id
     and m.user_id = p_user_id
     and not exists (
       select 1 from public.session_admins a
        where a.session_id = m.session_id and a.user_id = p_user_id
     );
end;
$$;

revoke all on function public.remove_group_member(text, uuid) from public, anon;
grant execute on function public.remove_group_member(text, uuid) to authenticated;
