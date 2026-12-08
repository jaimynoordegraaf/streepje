-- 031: de voorraad van de groep, naast de streepjes.
--
-- Streepje begon omdat er bij evenementen een groot verschil zat tussen wat er op
-- was en wat er gestreept was. Hier komt een telling per product bij: wat er
-- staat, wat er bij kwam (inkoop) en wat er af ging zonder dat iemand het dronk
-- (kapot, over de datum, weggegeven). Over de tijd tussen twee tellingen is
--
--     op = begin + erbij - eraf - eind
--
-- en dat zet de app naast de streepjes uit alle lijsten van de groep in dezelfde
-- tijd, per kolom van de penningmeester (Bier B, Fris, ...). Overig telt niet
-- mee: dat is geld, geen aantal.
--
-- Twee tabellen, allebei van de groep:
--   stock_products  wat er geteld wordt: naam, kolom, eenheid (wat één streepje
--                   is) en een verpakking om sneller te tellen (krat = 24,
--                   fust = 75 glazen, geschat).
--   stock_moves     alles wat er gebeurt, als regels die alleen worden
--                   toegevoegd: een telling (count), erbij (in), eraf (out), en
--                   een fout wegstrepen (void). Een regel wordt nooit aangepast.
--
-- Waarom alleen toevoegen: de bar-iPad is vaak offline. Een telling die daar
-- wordt ingevoerd, gaat later mee, met een id dat de iPad zelf maakte. Wordt hij
-- twee keer verstuurd, dan staat hij er één keer (on conflict do nothing). Twee
-- toestellen kunnen elkaar zo nooit overschrijven; dat is de les van 026. Een
-- product aanpassen kan wel, maar alleen per veld: wat niet in de wijziging
-- staat, blijft zoals het was.
--
-- Wie mag wat (stock_level):
--   0  niets. Een gewoon lid van de groep, een vreemde, anon.
--   1  kijken en exporteren. Op het web: recht 1.
--   2  ook tellen, inkoop en eraf invoeren, wegstrepen en producten beheren.
--      Een groepsbeheerder (019/022), en op het web recht 2 en 3 (024).
-- De tabellen hebben geen enkele leesregel: alles gaat via de functies
-- hieronder, die eerst het recht nakijken. Dat recht is altijd een getal, nooit
-- NULL (zie 029, waar dat misging).
--
-- Draai dit na 024 en 029. Het mag twee keer gedraaid worden. Geen bestaande
-- tabel, functie of regel wordt aangeraakt.

-- ------------------------------------------------------------ tabellen ----

create table if not exists public.stock_products (
  id          text primary key,
  group_id    text not null references public.groups(id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 60),
  -- De kolom van de penningmeester. Overig niet: dat is geld.
  ledger      text not null check (ledger in ('bier', 'bier-speciaal', 'fris', 'energie', 'chips', 'snoep')),
  -- Wat één streepje is: flesje, glas, blikje, zakje.
  unit        text not null default 'stuk' check (char_length(btrim(unit)) between 1 and 20),
  -- Optioneel: de verpakking en hoeveel eenheden erin gaan. Bij een fust of een
  -- fles fris is dat een schatting, en die mag een halve zijn.
  pack_name   text check (pack_name is null or char_length(btrim(pack_name)) between 1 and 20),
  pack_size   numeric(8, 2) check (pack_size is null or (pack_size > 0 and pack_size <= 10000)),
  -- De verpakking in halven tellen: een half fust, een halve fles.
  halves      boolean not null default false,
  sort        integer not null default 0,
  -- Weggehaald, niet verwijderd: oude tellingen blijven kloppen.
  removed_at  timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists stock_products_group_idx on public.stock_products (group_id);

create table if not exists public.stock_moves (
  -- Gemaakt door het toestel, zodat een tweede verzending niets dubbel doet.
  id          text primary key check (char_length(id) between 8 and 64),
  group_id    text not null references public.groups(id) on delete cascade,
  kind        text not null check (kind in ('count', 'in', 'out', 'void')),
  product_id  text references public.stock_products(id) on delete cascade,
  -- In de eenheid van het product: 37.5 glazen is een half fust van 75.
  quantity    numeric(12, 2),
  -- Bij inkoop: wat het kostte, in centen, voor deze hele regel. Leeg mag.
  cost_cents  integer check (cost_cents is null or (cost_cents >= 0 and cost_cents <= 100000000)),
  -- Bij een telling: welke telling. Alle regels van één telling delen dit id.
  count_id    text check (count_id is null or char_length(count_id) between 8 and 64),
  -- Bij wegstrepen: welke regel.
  voids       text references public.stock_moves(id) on delete cascade,
  note        text check (note is null or char_length(note) <= 200),
  -- Het moment van de telling of de inkoop, zoals het toestel het zag.
  at          timestamptz not null,
  -- De naam van het toestel, of het e-mailadres op het web. Voor het logboek.
  who         text check (who is null or char_length(who) <= 120),
  source      text not null check (source in ('app', 'web')),
  created_by  uuid not null default auth.uid(),
  created_at  timestamptz not null default now(),

  constraint stock_moves_shape check (
    case kind
      when 'count' then product_id is not null and quantity is not null and quantity >= 0
                         and quantity <= 1000000 and count_id is not null and voids is null
                         and cost_cents is null
      when 'in'    then product_id is not null and quantity is not null and quantity > 0
                         and quantity <= 1000000 and voids is null and count_id is null
      when 'out'   then product_id is not null and quantity is not null and quantity > 0
                         and quantity <= 1000000 and voids is null and count_id is null
                         and cost_cents is null and char_length(btrim(coalesce(note, ''))) > 0
      when 'void'  then voids is not null and product_id is null and quantity is null
                         and count_id is null and cost_cents is null
    end
  )
);

create index if not exists stock_moves_group_idx on public.stock_moves (group_id, at);

-- Geen enkele regel: niemand leest of schrijft hier rechtstreeks.
alter table public.stock_products enable row level security;
alter table public.stock_moves    enable row level security;
revoke all on public.stock_products from anon, authenticated;
revoke all on public.stock_moves    from anon, authenticated;

-- ------------------------------------------------------------- recht ----

-- 2 voor een groepsbeheerder en voor recht 2 of 3 op het web, 1 voor recht 1 op
-- het web, anders 0. Altijd een getal.
create or replace function public.stock_level(p_group_id text)
returns integer language sql stable security definer
set search_path = public as $$
  select coalesce(
    case
      when auth.uid() is null then 0
      when coalesce(public.is_group_admin(p_group_id), false) then 2
      when coalesce(public.web_level(p_group_id), 0) >= 2 then 2
      when coalesce(public.web_level(p_group_id), 0) >= 1 then 1
      else 0
    end,
    0)::integer;
$$;

-- ------------------------------------------------------------- lezen ----

-- De producten en alle regels van de groep, plus het eigen recht. Eén jsonb-waarde,
-- dus niet afgekapt bij de rijgrens van de API.
create or replace function public.stock_read(p_group_id text)
returns jsonb language plpgsql stable security definer
set search_path = public as $$
declare
  v_level integer := public.stock_level(p_group_id);
begin
  if v_level < 1 then
    raise exception 'No access';
  end if;
  return jsonb_build_object(
    'level', v_level,
    'products', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', p.id, 'name', p.name, 'ledger', p.ledger, 'unit', p.unit,
               'pack_name', p.pack_name, 'pack_size', p.pack_size, 'halves', p.halves,
               'sort', p.sort, 'removed_at', p.removed_at, 'created_at', p.created_at)
             order by p.sort, p.created_at, p.id), '[]'::jsonb)
        from public.stock_products p where p.group_id = p_group_id),
    'moves', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', m.id, 'kind', m.kind, 'product_id', m.product_id, 'quantity', m.quantity,
               'cost_cents', m.cost_cents, 'count_id', m.count_id, 'voids', m.voids,
               'note', m.note, 'at', m.at, 'who', m.who, 'source', m.source,
               'created_at', m.created_at)
             order by m.at, m.created_at, m.id), '[]'::jsonb)
        from public.stock_moves m where m.group_id = p_group_id)
  );
end;
$$;

-- De streepjes van alle lijsten van de groep, per kolom, voor elke periode tussen
-- twee opeenvolgende momenten in p_bounds: [bound i, bound i+1). Met de prijs van
-- het moment van turven, zoals de export van de penningmeester. Een correctie
-- (delta -1) telt mee, en wie weggehaald is ook: wat er gedronken is, is op.
create or replace function public.stock_overview(p_group_id text, p_bounds timestamptz[])
returns jsonb language plpgsql stable security definer
set search_path = public as $$
declare
  v_result jsonb := '[]'::jsonb;
  v_count  integer := coalesce(array_length(p_bounds, 1), 0);
  v_from   timestamptz;
  v_to     timestamptz;
  i        integer;
begin
  if public.stock_level(p_group_id) < 1 then
    raise exception 'No access';
  end if;
  if v_count > 200 then
    raise exception 'Too many periods';
  end if;
  for i in 1 .. v_count - 1 loop
    v_from := p_bounds[i];
    v_to := p_bounds[i + 1];
    if v_from is null or v_to is null or v_to <= v_from then
      continue;
    end if;
    v_result := v_result || jsonb_build_array(jsonb_build_object(
      'from', v_from,
      'to', v_to,
      'columns', (
        select coalesce(jsonb_agg(jsonb_build_object('ledger', c.ledger, 'count', c.n, 'cents', c.cents)
                                  order by c.ledger), '[]'::jsonb)
          from (
            select i2.ledger,
                   sum(e.delta)::integer as n,
                   sum(e.delta * coalesce(e.price_cents, i2.price_cents, 0))::bigint as cents
              from public.order_entries e
              join public.sessions s on s.id = e.session_id
              join public.session_items i2 on i2.id = e.item_id and i2.session_id = e.session_id
             where s.group_id = p_group_id
               and e.created_at >= v_from and e.created_at < v_to
               and i2.ledger in ('bier', 'bier-speciaal', 'fris', 'energie', 'chips', 'snoep')
             group by i2.ledger
          ) c),
      'lists', (
        select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'count', l.n)
                                  order by l.n desc, l.name), '[]'::jsonb)
          from (
            select s.id, s.name, sum(e.delta)::integer as n
              from public.order_entries e
              join public.sessions s on s.id = e.session_id
             where s.group_id = p_group_id
               and e.created_at >= v_from and e.created_at < v_to
             group by s.id, s.name
          ) l)
    ));
  end loop;
  return v_result;
end;
$$;

-- ---------------------------------------------------------- schrijven ----

-- Regels toevoegen, ook een hele wachtrij van een iPad die offline was. Elke
-- regel staat op zichzelf: een id dat er al is wordt overgeslagen (een tweede
-- verzending), en een regel die niet klopt wordt geweigerd zonder de rest tegen
-- te houden. Het antwoord zegt welke ids er nu staan (done) en welke nooit
-- zullen lukken (refused), zodat het toestel beide uit zijn wachtrij haalt.
create or replace function public.stock_add(p_group_id text, p_rows jsonb)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_row     jsonb;
  v_id      text;
  v_kind    text;
  v_product text;
  v_voids   text;
  v_at      timestamptz;
  v_web     boolean;
  v_who     text;
  v_done    jsonb := '[]'::jsonb;
  v_refused jsonb := '[]'::jsonb;
begin
  if public.stock_level(p_group_id) < 2 then
    raise exception 'No access';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 500 then
    raise exception 'Rows must be an array of at most 500';
  end if;

  -- Een groepsbeheerder schrijft vanuit de app, met de naam van zijn toestel.
  -- Anders is het een webgebruiker, en staat zijn e-mailadres erbij.
  v_web := not coalesce(public.is_group_admin(p_group_id), false);
  v_who := case when v_web then public.web_email() end;

  for v_row in select value from jsonb_array_elements(p_rows) loop
    v_id := v_row->>'id';
    if v_id is null then
      continue;
    end if;

    -- Al binnen: een tweede verzending. Hoort hij bij een andere groep, dan is
    -- het een botsing van ids, en die weigeren we.
    if exists (select 1 from public.stock_moves m where m.id = v_id) then
      if exists (select 1 from public.stock_moves m where m.id = v_id and m.group_id = p_group_id) then
        v_done := v_done || to_jsonb(v_id);
      else
        v_refused := v_refused || to_jsonb(v_id);
      end if;
      continue;
    end if;

    begin
      v_kind := v_row->>'kind';
      v_product := v_row->>'product_id';
      v_voids := v_row->>'voids';
      v_at := coalesce((v_row->>'at')::timestamptz, now());

      if v_at > now() + interval '1 day' or v_at < timestamptz '2020-01-01' then
        raise exception 'Moment out of range';
      end if;
      if v_product is not null and not exists (
        select 1 from public.stock_products p where p.id = v_product and p.group_id = p_group_id
      ) then
        raise exception 'Unknown product';
      end if;
      if v_voids is not null and not exists (
        select 1 from public.stock_moves m
         where m.id = v_voids and m.group_id = p_group_id and m.kind <> 'void'
      ) then
        raise exception 'Unknown row to void';
      end if;

      insert into public.stock_moves
        (id, group_id, kind, product_id, quantity, cost_cents, count_id, voids, note, at, who, source)
      values (
        v_id, p_group_id, v_kind, v_product,
        (v_row->>'quantity')::numeric,
        (v_row->>'cost_cents')::integer,
        v_row->>'count_id',
        v_voids,
        nullif(btrim(coalesce(v_row->>'note', '')), ''),
        v_at,
        case when v_web then v_who else left(nullif(btrim(coalesce(v_row->>'who', '')), ''), 120) end,
        case when v_web then 'web' else 'app' end
      )
      on conflict (id) do nothing;
      v_done := v_done || to_jsonb(v_id);
    exception when others then
      -- Iets in deze regel klopt niet (vorm, getal, product). Hij komt er nooit in.
      v_refused := v_refused || to_jsonb(v_id);
    end;
  end loop;

  return jsonb_build_object('done', v_done, 'refused', v_refused);
end;
$$;

-- Een product maken of aanpassen, per veld: alleen de sleutels in p_patch
-- veranderen. Zo kunnen de app en het web hetzelfde product tegelijk aanpassen
-- zonder elkaars wijziging weg te schrijven. "removed": true haalt het weg,
-- false zet het terug. Geeft het product terug zoals het nu is.
create or replace function public.stock_save_product(p_group_id text, p_id text, p_patch jsonb)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_row public.stock_products;
begin
  if public.stock_level(p_group_id) < 2 then
    raise exception 'No access';
  end if;
  if p_id is null or char_length(p_id) not between 8 and 64 then
    raise exception 'Invalid id';
  end if;
  if jsonb_typeof(p_patch) is distinct from 'object' then
    raise exception 'Patch must be an object';
  end if;
  if exists (select 1 from public.stock_products p where p.id = p_id and p.group_id <> p_group_id) then
    raise exception 'Unknown product';
  end if;

  if not exists (select 1 from public.stock_products p where p.id = p_id) then
    insert into public.stock_products (id, group_id, name, ledger, unit, pack_name, pack_size, halves, sort)
    values (
      p_id, p_group_id,
      btrim(p_patch->>'name'),
      p_patch->>'ledger',
      coalesce(nullif(btrim(coalesce(p_patch->>'unit', '')), ''), 'stuk'),
      nullif(btrim(coalesce(p_patch->>'pack_name', '')), ''),
      (p_patch->>'pack_size')::numeric,
      coalesce((p_patch->>'halves')::boolean, false),
      coalesce((p_patch->>'sort')::integer, 0)
    );
  else
    update public.stock_products p set
      name      = case when p_patch ? 'name' then btrim(p_patch->>'name') else p.name end,
      ledger    = case when p_patch ? 'ledger' then p_patch->>'ledger' else p.ledger end,
      unit      = case when p_patch ? 'unit'
                       then coalesce(nullif(btrim(coalesce(p_patch->>'unit', '')), ''), 'stuk') else p.unit end,
      pack_name = case when p_patch ? 'pack_name'
                       then nullif(btrim(coalesce(p_patch->>'pack_name', '')), '') else p.pack_name end,
      pack_size = case when p_patch ? 'pack_size' then (p_patch->>'pack_size')::numeric else p.pack_size end,
      halves    = case when p_patch ? 'halves' then coalesce((p_patch->>'halves')::boolean, false) else p.halves end,
      sort      = case when p_patch ? 'sort' then coalesce((p_patch->>'sort')::integer, 0) else p.sort end,
      removed_at = case when p_patch ? 'removed'
                        then case when (p_patch->>'removed')::boolean then coalesce(p.removed_at, now()) end
                        else p.removed_at end,
      updated_at = now()
     where p.id = p_id;
  end if;

  select * into v_row from public.stock_products where id = p_id;
  return jsonb_build_object(
    'id', v_row.id, 'name', v_row.name, 'ledger', v_row.ledger, 'unit', v_row.unit,
    'pack_name', v_row.pack_name, 'pack_size', v_row.pack_size, 'halves', v_row.halves,
    'sort', v_row.sort, 'removed_at', v_row.removed_at, 'created_at', v_row.created_at);
end;
$$;

-- ------------------------------------------------------ wie mag wat ----

do $$
declare
  f text;
begin
  execute 'revoke all on function public.stock_level(text) from public, anon, authenticated';
  foreach f in array array[
    'stock_read(text)', 'stock_overview(text, timestamptz[])',
    'stock_add(text, jsonb)', 'stock_save_product(text, text, jsonb)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
