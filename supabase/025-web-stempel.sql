-- 025: een stempel per lijst, zodat de webpagina goedkoop kan zien of er iets nieuw is.
--
-- De beheerpagina ververst zichzelf. Een lijst met een paar duizend streepjes is
-- enkele honderden kilobytes, dus elke halve minuut alles ophalen kost op een dag
-- meer dan de pagina waard is. In plaats daarvan vraagt de pagina elke halve
-- minuut om deze stempel (een paar tientallen tekens), en haalt de lijst pas
-- opnieuw op als de stempel anders is dan de vorige.
--
-- De stempel verandert als:
--   - er een streep, correctie of rondje bij komt, ook een die een telefoon met
--     een oude tijd en pas later verstuurt (daarom wordt er geteld, en niet naar
--     de laatste tijd gekeken: een telefoon die dagen offline was, stuurt turven
--     met de tijd van toen);
--   - iemand wordt hernoemd, betaald, verwijderd of teruggezet;
--   - het menu of een prijs verandert;
--   - de lijst een andere naam krijgt of wordt afgesloten.
--
-- Turven worden nooit gewijzigd of gewist (alleen een hele lijst kan verdwijnen),
-- dus tellen is genoeg voor de turven.
--
-- Net als de andere web_*-functies: alleen voor wie via de webpagina is gekoppeld,
-- alleen leesbaar, en zonder codes. Het is een nieuwe functie; er verandert niets
-- voor de telefoons, en voor de webpagina zelf niets als deze ontbreekt (dan
-- ververst ze alleen niet vanzelf).
--
-- Draai dit na 024. Het mag twee keer gedraaid worden.

create or replace function public.web_session_stamp(p_session_id text)
returns jsonb language plpgsql stable security definer
set search_path = public as $$
begin
  if public.web_session_level(p_session_id) < 1 then
    raise exception 'No access';
  end if;

  return jsonb_build_object(
    'entries', (select count(*) from public.order_entries where session_id = p_session_id),
    'session', (select md5(concat_ws('|', s.name, s.closed::text))
                  from public.sessions s where s.id = p_session_id),
    'people',  (select md5(coalesce(string_agg(to_jsonb(p)::text, '' order by p.id), ''))
                  from public.session_people p where p.session_id = p_session_id),
    'items',   (select md5(coalesce(string_agg(to_jsonb(i)::text, '' order by i.id), ''))
                  from public.session_items i where i.session_id = p_session_id)
  );
end;
$$;

revoke all on function public.web_session_stamp(text) from public, anon;
grant execute on function public.web_session_stamp(text) to authenticated;
