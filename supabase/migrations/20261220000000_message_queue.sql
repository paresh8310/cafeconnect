-- CafeConnect: message queue. The 9 AM job only adds rows here. A worker sends them.

drop function if exists public.claim_daily_messages();
drop function if exists public.daily_audience();
drop function if exists public.due_daily_messages();
drop function if exists public.get_dashboard(uuid);
drop table if exists public.messages_log;

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes (id) on delete cascade,
  customer_id uuid not null references public.customers (id) on delete cascade,
  kind text not null check (kind in ('welcome', 'birthday', 'winback')),
  mobile text not null check (mobile ~ '^\+91[6-9][0-9]{9}$'),
  template_vars jsonb not null check (
    jsonb_typeof(template_vars) = 'array' and jsonb_array_length(template_vars) = 4
  ),
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed')),
  attempts integer not null default 0 check (attempts between 0 and 3),
  next_try_at timestamptz default now(),
  sending_at timestamptz,
  sent_at timestamptz,
  error text,
  cycle_key text not null,
  coupon_id uuid references public.coupons (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (customer_id, kind, cycle_key)
);

create index messages_worker_idx on public.messages (next_try_at) where status = 'pending';
create index messages_sending_idx on public.messages (sending_at) where status = 'sending';
create index messages_cafe_created_at_idx on public.messages (cafe_id, created_at desc);

alter table public.messages enable row level security;

create policy "messages_select_own_cafe" on public.messages
  for select to authenticated
  using (
    exists (
      select 1 from public.cafes c
      where c.id = messages.cafe_id and c.owner_id = (select auth.uid())
    )
  );

revoke all on table public.messages from anon, authenticated;
grant select on table public.messages to authenticated;
grant select, insert, update, delete on table public.messages to service_role;

-- Today's due birthday and win-back customers who agreed to offers and are not in the queue yet.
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
        select 1 from public.messages m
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
        select 1 from public.messages m
        where m.customer_id = a.customer_id
          and m.kind = 'winback'
          and m.cycle_key = to_char(a.last_visit_day, 'YYYY-MM-DD')
      )
  )
  select * from birthdays
  union all
  select * from winbacks;
$$;

-- Service role only: the optional n8n daily check reads this list. It does not enqueue or send.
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

-- Service role only: the 9 AM job. Add pending rows and coupons. Send nothing.
create or replace function public.enqueue_daily_messages()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_message_id uuid;
  v_coupon_id uuid;
  v_coupon_code text;
  v_enqueued integer := 0;
  v_birthdays integer := 0;
  v_winbacks integer := 0;
begin
  for r in select * from public.due_daily_messages() loop
    v_message_id := null;
    v_coupon_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

    insert into public.messages (cafe_id, customer_id, kind, mobile, template_vars, cycle_key)
    values (
      r.cafe_id,
      r.customer_id,
      r.kind,
      r.mobile,
      jsonb_build_array(r.customer_name, r.cafe_name, r.discount_percent::text, v_coupon_code),
      r.cycle_key
    )
    on conflict (customer_id, kind, cycle_key) do nothing
    returning id into v_message_id;

    continue when v_message_id is null;

    insert into public.coupons (cafe_id, customer_id, code, kind, discount_percent, expires_at)
    values (
      r.cafe_id,
      r.customer_id,
      v_coupon_code,
      r.kind,
      r.discount_percent,
      now() + make_interval(days => r.valid_days)
    )
    returning id into v_coupon_id;

    update public.messages
    set coupon_id = v_coupon_id
    where id = v_message_id;

    v_enqueued := v_enqueued + 1;
    if r.kind = 'birthday' then
      v_birthdays := v_birthdays + 1;
    else
      v_winbacks := v_winbacks + 1;
    end if;
  end loop;

  return jsonb_build_object(
    'enqueued', v_enqueued,
    'birthdays', v_birthdays,
    'winbacks', v_winbacks
  );
end;
$$;

-- Service role only: a row stuck in 'sending' for more than 10 minutes goes back to pending.
-- If it already used all 3 attempts, it becomes failed instead of trying a fourth time.
create or replace function public.recover_stuck_messages()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.messages m
  set status = case when m.attempts >= 3 then 'failed' else 'pending' end,
      error = case
        when m.attempts >= 3 then 'Send timed out after 3 tries.'
        else 'Previous send timed out. Trying again.'
      end,
      next_try_at = case when m.attempts >= 3 then null else now() end,
      sending_at = null,
      updated_at = now()
  where m.status = 'sending'
    and coalesce(m.sending_at, m.updated_at) < now() - interval '10 minutes';

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Service role only: when WhatsApp secrets are absent, leave due rows pending with a clear note.
create or replace function public.note_whatsapp_not_setup()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_waiting integer;
begin
  update public.messages m
  set error = 'WhatsApp not set up',
      updated_at = now()
  where m.status = 'pending'
    and m.next_try_at <= now()
    and m.error is distinct from 'WhatsApp not set up';

  select count(*)::integer into v_waiting
  from public.messages m
  where m.status = 'pending'
    and m.next_try_at <= now();

  return v_waiting;
end;
$$;

-- Service role only: claim up to 20 due rows for this worker run.
create or replace function public.claim_message_batch(p_limit integer default 20)
returns table (
  message_id uuid,
  cafe_id uuid,
  customer_id uuid,
  kind text,
  mobile text,
  template_vars jsonb,
  attempts integer,
  cycle_key text,
  coupon_id uuid,
  marketing_consent boolean
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  with picked as (
    select m.id
    from public.messages m
    where m.status = 'pending'
      and m.next_try_at <= now()
      and m.attempts < 3
    order by m.next_try_at, m.created_at
    limit greatest(1, least(coalesce(p_limit, 20), 20))
    for update skip locked
  )
  update public.messages m
  set status = 'sending',
      attempts = m.attempts + 1,
      sending_at = now(),
      updated_at = now()
  from picked p
  where m.id = p.id
  returning
    m.id,
    m.cafe_id,
    m.customer_id,
    m.kind,
    m.mobile,
    m.template_vars,
    m.attempts,
    m.cycle_key,
    m.coupon_id,
    (select cu.marketing_consent from public.customers cu where cu.id = m.customer_id);
end;
$$;

-- Owner only: the seven dashboard counts. Win-back recovery now reads the queue table.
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
      from public.messages m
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

-- Function permissions. Revoke the grants Supabase adds by default, then grant only what is needed.
revoke all on function public.due_daily_messages() from public, anon, authenticated, service_role;

revoke all on function public.daily_audience() from public, anon, authenticated, service_role;
grant execute on function public.daily_audience() to service_role;

revoke all on function public.enqueue_daily_messages() from public, anon, authenticated, service_role;
grant execute on function public.enqueue_daily_messages() to service_role;

revoke all on function public.recover_stuck_messages() from public, anon, authenticated, service_role;
grant execute on function public.recover_stuck_messages() to service_role;

revoke all on function public.note_whatsapp_not_setup() from public, anon, authenticated, service_role;
grant execute on function public.note_whatsapp_not_setup() to service_role;

revoke all on function public.claim_message_batch(integer) from public, anon, authenticated, service_role;
grant execute on function public.claim_message_batch(integer) to service_role;

revoke all on function public.get_dashboard(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_dashboard(uuid) to authenticated;
