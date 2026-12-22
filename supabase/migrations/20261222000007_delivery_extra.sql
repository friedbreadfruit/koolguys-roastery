-- Delivery fee = minimum fee + an extra for each bag after the included bags.
-- extra_per_bag_sen 0 = no extra. A drip box counts as one bag.
alter table public.delivery_zones
  add column included_bags     integer not null default 3 check (included_bags >= 1),
  add column extra_per_bag_sen integer not null default 0 check (extra_per_bag_sen >= 0);

drop function public.delivery_fee_for(text);
create function public.delivery_fee_for(p_postcode text, p_items jsonb default null) returns integer
language sql stable security definer set search_path = public as $$
  select z.fee_sen + z.extra_per_bag_sen * greatest(
           coalesce((select sum((i->>'qty')::integer) from jsonb_array_elements(p_items) i), 0)::integer - z.included_bags, 0)
  from public.delivery_zones z where z.code = public.delivery_zone_for(p_postcode)
$$;

create or replace function public.quote_order(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_subtotal integer;
  v_fee      integer := 0;
begin
  v_subtotal := public._check_lines(p->'items', false);
  if p->>'fulfilment' = 'delivery' then
    -- the API passes the fee from getDeliveryFee(); the zone table is the fallback
    v_fee := coalesce((p->>'delivery_fee_sen')::integer,
                      public.delivery_fee_for(p#>>'{address,postcode}', p->'items'));
    if v_fee is null or v_fee < 0 then perform public._fail('NO_DELIVERY'); end if;
  end if;
  return jsonb_build_object('subtotal_sen', v_subtotal, 'delivery_fee_sen', v_fee,
                            'total_sen', v_subtotal + v_fee);
end $$;

-- p_included_bags / p_extra_sen: null = keep the value that is there.
drop function public.pos_set_delivery_fee(text, integer);
create function public.pos_set_delivery_fee(
  p_zone text, p_fee_sen integer, p_included_bags integer default null, p_extra_sen integer default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_owner uuid := public._require_owner();
  v_old   public.delivery_zones;
  v_new   public.delivery_zones;
begin
  if p_fee_sen < 0 or p_included_bags < 1 or p_extra_sen < 0 then perform public._fail('BAD_VALUE'); end if;
  select * into v_old from public.delivery_zones where code = p_zone for update;
  if not found then perform public._fail('NOT_FOUND'); end if;
  update public.delivery_zones
     set fee_sen = p_fee_sen,
         included_bags = coalesce(p_included_bags, included_bags),
         extra_per_bag_sen = coalesce(p_extra_sen, extra_per_bag_sen)
   where code = p_zone returning * into v_new;
  perform public._audit('delivery.set_fee', 'delivery_zone', p_zone,
                        jsonb_build_object('old', to_jsonb(v_old), 'new', to_jsonb(v_new)));
  return jsonb_build_object('ok', true);
end $$;

select public._lock_down();
