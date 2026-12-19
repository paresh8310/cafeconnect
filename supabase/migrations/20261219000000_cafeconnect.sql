-- CafeConnect: tables, row level security, and functions.

create table public.cafes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 80),
  qr_token uuid not null unique default gen_random_uuid(),
  inactive_days integer not null default 20 check (inactive_days in (15, 20)),
  welcome_discount integer not null default 10 check (welcome_discount between 1 and 100),
  birthday_discount integer not null default 20 check (birthday_discount between 1 and 100),
  winback_discount integer not null default 15 check (winback_discount between 1 and 100),
  created_at timestamptz not null default now()
);

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 80),
  mobile text not null check (mobile ~ '^\+91[6-9][0-9]{9}$'),
  dob date not null check (dob >= date '1900-01-01'),
  marketing_consent boolean not null default false,
  consent_updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (cafe_id, mobile)
);

create index customers_cafe_id_idx on public.customers (cafe_id);

create table public.visits (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes (id) on delete cascade,
  customer_id uuid not null references public.customers (id) on delete cascade,
  visited_at timestamptz not null default now(),
  source text not null default 'manual' check (source in ('registration', 'manual'))
);

create index visits_cafe_id_idx on public.visits (cafe_id);
create index visits_customer_id_visited_at_idx on public.visits (customer_id, visited_at desc);

create table public.coupons (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes (id) on delete cascade,
  customer_id uuid not null references public.customers (id) on delete cascade,
  code text not null unique default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
  kind text not null check (kind in ('welcome', 'birthday', 'winback')),
  discount_percent integer not null check (discount_percent between 1 and 100),
  expires_at timestamptz not null,
  redeemed_at timestamptz,
  created_at timestamptz not null default now()
);

create index coupons_cafe_id_idx on public.coupons (cafe_id);
create index coupons_customer_id_idx on public.coupons (customer_id);

create table public.messages_log (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes (id) on delete cascade,
  customer_id uuid not null references public.customers (id) on delete cascade,
  kind text not null check (kind in ('welcome', 'birthday', 'winback')),
  cycle_key text not null,
  coupon_id uuid references public.coupons (id) on delete set null,
  status text not null default 'pending' check (
    status in ('pending', 'sent', 'failed', 'not_sent_not_configured', 'skipped_no_consent')
  ),
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (customer_id, kind, cycle_key)
);

create index messages_log_cafe_created_at_idx on public.messages_log (cafe_id, created_at desc);

-- Row level security: owners see only their own cafe data. Customers never read tables directly.
alter table public.cafes enable row level security;
alter table public.customers enable row level security;
alter table public.visits enable row level security;
alter table public.coupons enable row level security;
alter table public.messages_log enable row level security;

create policy "cafes_select_own" on public.cafes
  for select to authenticated
  using (owner_id = (select auth.uid()));

create policy "cafes_insert_own" on public.cafes
  for insert to authenticated
  with check (owner_id = (select auth.uid()));

create policy "cafes_update_own" on public.cafes
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy "customers_select_own_cafe" on public.customers
  for select to authenticated
  using (
    exists (
      select 1 from public.cafes c
      where c.id = customers.cafe_id and c.owner_id = (select auth.uid())
    )
  );

create policy "visits_select_own_cafe" on public.visits
  for select to authenticated
  using (
    exists (
      select 1 from public.cafes c
      where c.id = visits.cafe_id and c.owner_id = (select auth.uid())
    )
  );

create policy "coupons_select_own_cafe" on public.coupons
  for select to authenticated
  using (
    exists (
      select 1 from public.cafes c
      where c.id = coupons.cafe_id and c.owner_id = (select auth.uid())
    )
  );

create policy "messages_log_select_own_cafe" on public.messages_log
  for select to authenticated
  using (
    exists (
      select 1 from public.cafes c
      where c.id = messages_log.cafe_id and c.owner_id = (select auth.uid())
    )
  );

revoke all on table public.cafes, public.customers, public.visits, public.coupons, public.messages_log from anon, authenticated;
grant select on table public.cafes, public.customers, public.visits, public.coupons, public.messages_log to authenticated;
grant insert, update on table public.cafes to authenticated;

-- Normalise an Indian mobile number to +91XXXXXXXXXX.
create or replace function public.normalize_indian_mobile(p_mobile text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_digits text := regexp_replace(coalesce(p_mobile, ''), '[^0-9]', '', 'g');
begin
  if char_length(v_digits) = 12 and left(v_digits, 2) = '91' then
    v_digits := right(v_digits, 10);
  elsif char_length(v_digits) = 11 and left(v_digits, 1) = '0' then
    v_digits := right(v_digits, 10);
  end if;

  if v_digits !~ '^[6-9][0-9]{9}$' then
    raise exception 'Enter a valid 10-digit Indian mobile number.' using errcode = 'P0001';
  end if;

  return '+91' || v_digits;
end;
$$;

-- Public: get the cafe name for a QR code, without exposing other cafe data.
create or replace function public.get_cafe_name(p_qr_token uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select c.name from public.cafes c where c.qr_token = p_qr_token;
$$;

-- Public: register a customer from the table QR code. Also records today's visit.
create or replace function public.register_customer(
  p_qr_token uuid,
  p_name text,
  p_mobile text,
  p_dob date,
  p_marketing_consent boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cafe public.cafes%rowtype;
  v_customer public.customers%rowtype;
  v_coupon public.coupons%rowtype;
  v_name text := btrim(coalesce(p_name, ''));
  v_mobile text;
  v_consent boolean := coalesce(p_marketing_consent, false);
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_is_new boolean := false;
begin
  select * into v_cafe from public.cafes where qr_token = p_qr_token;
  if not found then
    raise exception 'This QR code is not valid.' using errcode = 'P0001';
  end if;

  if char_length(v_name) < 2 then
    raise exception 'Please enter your name.' using errcode = 'P0001';
  end if;

  v_mobile := public.normalize_indian_mobile(p_mobile);

  if p_dob is null or p_dob > v_today or p_dob < date '1900-01-01' then
    raise exception 'Please enter a valid date of birth.' using errcode = 'P0001';
  end if;

  insert into public.customers (cafe_id, name, mobile, dob, marketing_consent, consent_updated_at)
  values (v_cafe.id, v_name, v_mobile, p_dob, v_consent, now())
  on conflict (cafe_id, mobile) do nothing
  returning * into v_customer;

  if v_customer.id is not null then
    v_is_new := true;

    insert into public.coupons (cafe_id, customer_id, kind, discount_percent, expires_at)
    values (v_cafe.id, v_customer.id, 'welcome', v_cafe.welcome_discount, now() + interval '30 days')
    returning * into v_coupon;
  else
    update public.customers
    set name = v_name,
        dob = p_dob,
        marketing_consent = v_consent,
        consent_updated_at = case
          when marketing_consent is distinct from v_consent then now()
          else consent_updated_at
        end
    where cafe_id = v_cafe.id and mobile = v_mobile
    returning * into v_customer;

    select * into v_coupon
    from public.coupons
    where customer_id = v_customer.id
      and kind = 'welcome'
      and redeemed_at is null
      and expires_at > now()
    order by created_at desc
    limit 1;
  end if;

  insert into public.visits (cafe_id, customer_id, source)
  values (v_cafe.id, v_customer.id, 'registration');

  return jsonb_build_object(
    'cafe_name', v_cafe.name,
    'customer_name', v_customer.name,
    'is_new', v_is_new,
    'coupon', case
      when v_coupon.id is null then null
      else jsonb_build_object(
        'code', v_coupon.code,
        'kind', v_coupon.kind,
        'discount_percent', v_coupon.discount_percent,
        'expires_at', v_coupon.expires_at
      )
    end
  );
end;
$$;

-- Public: check a coupon code.
create or replace function public.get_coupon(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_coupon public.coupons%rowtype;
  v_cafe_name text;
  v_customer_name text;
  v_status text;
begin
  select * into v_coupon from public.coupons where code = v_code;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  select name into v_cafe_name from public.cafes where id = v_coupon.cafe_id;
  select name into v_customer_name from public.customers where id = v_coupon.customer_id;

  if v_coupon.redeemed_at is not null then
    v_status := 'redeemed';
  elsif v_coupon.expires_at <= now() then
    v_status := 'expired';
  else
    v_status := 'valid';
  end if;

  return jsonb_build_object(
    'status', v_status,
    'code', v_coupon.code,
    'kind', v_coupon.kind,
    'discount_percent', v_coupon.discount_percent,
    'expires_at', v_coupon.expires_at,
    'redeemed_at', v_coupon.redeemed_at,
    'cafe_name', v_cafe_name,
    'customer_name', v_customer_name
  );
end;
$$;

-- Public: mark a valid coupon as used. This also records the visit.
create or replace function public.redeem_coupon(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_coupon_id uuid;
begin
  update public.coupons
  set redeemed_at = now()
  where code = v_code and redeemed_at is null and expires_at > now()
  returning id into v_coupon_id;

  if v_coupon_id is null then
    return public.get_coupon(v_code);
  end if;

  insert into public.visits (cafe_id, customer_id, source)
  select cp.cafe_id, cp.customer_id, 'manual'
  from public.coupons cp
  where cp.id = v_coupon_id;

  return public.get_coupon(v_code);
end;
$$;

-- Owner only: record a visit by mobile number. This resets the win-back counter.
create or replace function public.record_visit(p_cafe_id uuid, p_mobile text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mobile text := public.normalize_indian_mobile(p_mobile);
  v_customer public.customers%rowtype;
  v_visited_at timestamptz := now();
  v_visit_count integer;
begin
  if not exists (
    select 1 from public.cafes c where c.id = p_cafe_id and c.owner_id = auth.uid()
  ) then
    raise exception 'You can only record visits for your own cafe.' using errcode = '42501';
  end if;

  select * into v_customer
  from public.customers
  where cafe_id = p_cafe_id and mobile = v_mobile;

  if not found then
    raise exception 'No customer found with this mobile number.' using errcode = 'P0001';
  end if;

  insert into public.visits (cafe_id, customer_id, visited_at, source)
  values (p_cafe_id, v_customer.id, v_visited_at, 'manual');

  select count(*) into v_visit_count from public.visits where customer_id = v_customer.id;

  return jsonb_build_object(
    'customer_name', v_customer.name,
    'visited_at', v_visited_at,
    'visit_count', v_visit_count
  );
end;
$$;

-- Owner only: the seven dashboard counts.
create or replace function public.get_dashboard(p_cafe_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cafe public.cafes%rowtype;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_result jsonb;
begin
  select * into v_cafe from public.cafes where id = p_cafe_id and owner_id = auth.uid();
  if not found then
    raise exception 'Cafe not found.' using errcode = '42501';
  end if;

  with customer_last_visit as (
    select
      cu.id as customer_id,
      (select max(v.visited_at) from public.visits v where v.customer_id = cu.id) as last_visit_at
    from public.customers cu
    where cu.cafe_id = p_cafe_id
  )
  select jsonb_build_object(
    'total_customers', (select count(*) from customer_last_visit),
    'active_customers', (
      select count(*) from customer_last_visit clv
      where clv.last_visit_at is not null
        and (clv.last_visit_at at time zone 'Asia/Kolkata')::date > v_today - v_cafe.inactive_days
    ),
    'inactive_customers', (
      select count(*) from customer_last_visit clv
      where clv.last_visit_at is null
        or (clv.last_visit_at at time zone 'Asia/Kolkata')::date <= v_today - v_cafe.inactive_days
    ),
    'birthdays_today', (
      select count(*) from public.customers cu
      where cu.cafe_id = p_cafe_id and to_char(cu.dob, 'MM-DD') = to_char(v_today, 'MM-DD')
    ),
    'total_visits', (select count(*) from public.visits v where v.cafe_id = p_cafe_id),
    'coupons_redeemed', (
      select count(*) from public.coupons cp
      where cp.cafe_id = p_cafe_id and cp.redeemed_at is not null
    ),
    'winback_recovered', (
      select count(distinct m.customer_id)
      from public.messages_log m
      where m.cafe_id = p_cafe_id
        and m.kind = 'winback'
        and m.status = 'sent'
        and m.sent_at is not null
        and exists (
          select 1 from public.visits v
          where v.customer_id = m.customer_id and v.visited_at > m.sent_at
        )
    )
  ) into v_result;

  return v_result;
end;
$$;

-- Internal: today's due birthday and win-back customers who agreed to offers.
create or replace function public.due_daily_messages()
returns table (
  cafe_id uuid,
  cafe_name text,
  customer_id uuid,
  customer_name text,
  mobile text,
  marketing_consent boolean,
  kind text,
  cycle_key text,
  discount_percent integer,
  valid_days integer
)
language sql
stable
security definer
set search_path = ''
as $$
  with today as (
    select (now() at time zone 'Asia/Kolkata')::date as d
  ),
  activity as (
    select
      cu.id as customer_id,
      cu.name as customer_name,
      cu.mobile,
      cu.marketing_consent,
      cu.dob,
      c.id as cafe_id,
      c.name as cafe_name,
      c.inactive_days,
      c.birthday_discount,
      c.winback_discount,
      (
        coalesce(
          (select max(v.visited_at) from public.visits v where v.customer_id = cu.id),
          cu.created_at
        ) at time zone 'Asia/Kolkata'
      )::date as last_visit_day
    from public.customers cu
    join public.cafes c on c.id = cu.cafe_id
  ),
  birthdays as (
    select
      a.cafe_id,
      a.cafe_name,
      a.customer_id,
      a.customer_name,
      a.mobile,
      a.marketing_consent,
      'birthday'::text as kind,
      to_char(t.d, 'YYYY') as cycle_key,
      a.birthday_discount as discount_percent,
      7 as valid_days
    from activity a
    cross join today t
    where a.marketing_consent is true
      and to_char(a.dob, 'MM-DD') = to_char(t.d, 'MM-DD')
      and not exists (
        select 1 from public.messages_log m
        where m.customer_id = a.customer_id
          and m.kind = 'birthday'
          and m.cycle_key = to_char(t.d, 'YYYY')
      )
  ),
  winbacks as (
    select
      a.cafe_id,
      a.cafe_name,
      a.customer_id,
      a.customer_name,
      a.mobile,
      a.marketing_consent,
      'winback'::text as kind,
      to_char(a.last_visit_day, 'YYYY-MM-DD') as cycle_key,
      a.winback_discount as discount_percent,
      14 as valid_days
    from activity a
    cross join today t
    where a.marketing_consent is true
      and a.last_visit_day <= t.d - a.inactive_days
      and not exists (
        select 1 from public.messages_log m
        where m.customer_id = a.customer_id
          and m.kind = 'winback'
          and m.cycle_key = to_char(a.last_visit_day, 'YYYY-MM-DD')
      )
  )
  select * from birthdays
  union all
  select * from winbacks;
$$;

-- Service role only: the n8n daily check reads this list. It does not claim or send.
create or replace function public.daily_audience()
returns table (
  kind text,
  cafe_name text,
  customer_name text,
  mobile text,
  discount_percent integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select d.kind, d.cafe_name, d.customer_name, d.mobile, d.discount_percent
  from public.due_daily_messages() d
  order by d.kind, d.cafe_name, d.customer_name;
$$;

-- Service role only: claim today's due messages and make one coupon for each.
-- The unique key (customer_id, kind, cycle_key) stops a second send.
create or replace function public.claim_daily_messages()
returns table (
  message_id uuid,
  cafe_id uuid,
  cafe_name text,
  customer_id uuid,
  customer_name text,
  mobile text,
  marketing_consent boolean,
  kind text,
  discount_percent integer,
  coupon_code text,
  coupon_expires_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_message_id uuid;
  v_coupon_id uuid;
  v_coupon_code text;
  v_coupon_expires_at timestamptz;
begin
  for r in select * from public.due_daily_messages() loop
    v_message_id := null;

    insert into public.messages_log (cafe_id, customer_id, kind, cycle_key, status)
    values (r.cafe_id, r.customer_id, r.kind, r.cycle_key, 'pending')
    on conflict do nothing
    returning id into v_message_id;

    continue when v_message_id is null;

    insert into public.coupons (cafe_id, customer_id, kind, discount_percent, expires_at)
    values (r.cafe_id, r.customer_id, r.kind, r.discount_percent, now() + make_interval(days => r.valid_days))
    returning id, code, expires_at into v_coupon_id, v_coupon_code, v_coupon_expires_at;

    update public.messages_log set coupon_id = v_coupon_id where id = v_message_id;

    message_id := v_message_id;
    cafe_id := r.cafe_id;
    cafe_name := r.cafe_name;
    customer_id := r.customer_id;
    customer_name := r.customer_name;
    mobile := r.mobile;
    marketing_consent := r.marketing_consent;
    kind := r.kind;
    discount_percent := r.discount_percent;
    coupon_code := v_coupon_code;
    coupon_expires_at := v_coupon_expires_at;
    return next;
  end loop;
end;
$$;

-- Service role only: data for the optional n8n welcome message. Only for consented customers.
create or replace function public.get_welcome_coupon(p_customer_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  select jsonb_build_object(
    'cafe_id', c.id,
    'cafe_name', c.name,
    'customer_id', cu.id,
    'customer_name', cu.name,
    'mobile', cu.mobile,
    'coupon_id', cp.id,
    'coupon_code', cp.code,
    'discount_percent', cp.discount_percent
  ) into v_result
  from public.customers cu
  join public.cafes c on c.id = cu.cafe_id
  join lateral (
    select *
    from public.coupons cp0
    where cp0.customer_id = cu.id
      and cp0.kind = 'welcome'
      and cp0.redeemed_at is null
      and cp0.expires_at > now()
    order by cp0.created_at desc
    limit 1
  ) cp on true
  where cu.id = p_customer_id
    and cu.marketing_consent is true;

  if v_result is null then
    raise exception 'No active welcome coupon for a consented customer.' using errcode = 'P0001';
  end if;

  return v_result;
end;
$$;

-- Function permissions. Supabase adds anon and authenticated grants when a function is created,
-- so revoke from those roles too, then grant only what each function needs.
revoke all on function public.normalize_indian_mobile(text) from public, anon, authenticated, service_role;

revoke all on function public.get_cafe_name(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_cafe_name(uuid) to anon, authenticated;

revoke all on function public.register_customer(uuid, text, text, date, boolean) from public, anon, authenticated, service_role;
grant execute on function public.register_customer(uuid, text, text, date, boolean) to anon, authenticated;

revoke all on function public.get_coupon(text) from public, anon, authenticated, service_role;
grant execute on function public.get_coupon(text) to anon, authenticated;

revoke all on function public.redeem_coupon(text) from public, anon, authenticated, service_role;
grant execute on function public.redeem_coupon(text) to anon, authenticated;

revoke all on function public.record_visit(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.record_visit(uuid, text) to authenticated;

revoke all on function public.get_dashboard(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_dashboard(uuid) to authenticated;

revoke all on function public.due_daily_messages() from public, anon, authenticated, service_role;

revoke all on function public.daily_audience() from public, anon, authenticated, service_role;
grant execute on function public.daily_audience() to service_role;

revoke all on function public.claim_daily_messages() from public, anon, authenticated, service_role;
grant execute on function public.claim_daily_messages() to service_role;

revoke all on function public.get_welcome_coupon(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_welcome_coupon(uuid) to service_role;
