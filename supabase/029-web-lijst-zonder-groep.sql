-- 029: een lijst zonder groep is voor het web echt dicht (reparatie van 024).
--
-- De fout: web_session_level (024) gaf voor een lijst zonder groep, of een lijst
-- die niet bestaat, geen 0 terug maar niets (NULL). Elke web_*-functie weigert met
-- "als het recht lager is dan N". NULL < N is niet waar en niet onwaar, en dan
-- weigert de functie niet. Wie het id van zo'n lijst kende kon daardoor, met elk
-- account (ook een anoniem toestel), de namen, het menu en de streepjes lezen, en
-- namen en toevoegingen wijzigen. Prijzen, weghalen, betalingen en afsluiten hielden
-- de bewakers wel tegen, en lijsten die bij een groep horen waren niet geraakt.
--
-- De reparatie: de functie geeft altijd een getal, 0 als er geen groep is. Verder
-- verandert er niets. Alle web_*-functies gebruiken haar, dus ze zijn er allemaal
-- mee dicht.
--
-- Dit staat los van 028 en kan er voor of na. Draai het zo snel mogelijk na 024.
-- Het mag twee keer gedraaid worden.

create or replace function public.web_session_level(p_session_id text)
returns integer language sql stable security definer
set search_path = public as $$
  select coalesce(
    (select public.web_level(s.group_id)
       from public.sessions s
      where s.id = p_session_id and s.group_id is not null),
    0);
$$;

-- De rechten blijven zoals in 024: alleen de andere functies roepen haar aan.
revoke all on function public.web_session_level(text) from public, anon, authenticated;

notify pgrst, 'reload schema';
