-- 034: onderhoud uit de review van 15 december 2026.
--
-- Drie dingen, geen van alle merkbaar in de app:
--
--   1. Indexen op kolommen waar elke telefoon op zoekt. Een lijst ophalen filtert
--      session_items en session_people op session_id, en daar was geen index op:
--      Postgres las de hele tabel. Nu nog klein, maar het groeit elk tertaal.
--   2. Vijf regels rekenden auth.uid() voor elke rij opnieuw uit. Met
--      (select auth.uid()) gebeurt dat één keer per verzoek (Supabase-advies).
--      Wat de regels toestaan verandert niet.
--   3. De rol anon (alleen de publishable sleutel, niet aangemeld) mocht nog
--      schrijven in de tabellen. De leesregels hielden dat tegen, maar de
--      triggers laten een verzoek zonder gebruiker juist door (dat is de
--      SQL-editor). Een tweede slot dus: anon mag alleen nog lezen. De app en de
--      website melden zich altijd aan; de dagelijkse wekker leest alleen.
--
-- Draai dit na 033. Het is veilig om twee keer te draaien. De proef is
-- `node supabase/test/beveiliging.mjs`, die moet daarna nog net zo slagen.

-- ---------------------------------------------------------- 1. indexen ----

create index if not exists session_items_session_idx  on public.session_items (session_id);
create index if not exists session_people_session_idx on public.session_people (session_id);
create index if not exists group_roster_section_idx   on public.group_roster (section_id);
create index if not exists stock_moves_product_idx    on public.stock_moves (product_id);
create index if not exists stock_moves_voids_idx      on public.stock_moves (voids);

-- --------------------------------------- 2. auth.uid() één keer per verzoek ----

drop policy if exists members_name_own on public.session_members;
create policy members_name_own on public.session_members
  for update using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists group_members_name_own on public.group_members;
create policy group_members_name_own on public.group_members
  for update using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists ideas_insert on public.ideas;
create policy ideas_insert on public.ideas
  for insert with check (
    created_by = (select auth.uid())
    and (group_id is null or public.is_group_member(group_id))
  );

drop policy if exists ideas_read on public.ideas;
create policy ideas_read on public.ideas
  for select using (
    created_by = (select auth.uid())
    or (group_id is not null and public.is_group_member(group_id))
  );

drop policy if exists ideas_delete_own on public.ideas;
create policy ideas_delete_own on public.ideas
  for delete using (created_by = (select auth.uid()));

-- ------------------------------------------- 3. anon leest alleen nog ----

-- Ook voor tabellen die later komen: wat de beheerder (postgres) in public
-- aanmaakt, krijgt anon voortaan niet meer om in te schrijven.
revoke insert, update, delete, truncate, references, trigger
  on all tables in schema public from anon;
alter default privileges for role postgres in schema public
  revoke insert, update, delete, truncate, references, trigger on tables from anon;
