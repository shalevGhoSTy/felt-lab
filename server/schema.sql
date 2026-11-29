-- FeltLab online: players (wallets), tables (public state), secrets (deck + hole cards, server only)
create table if not exists public.fl_players(
  id uuid primary key default gen_random_uuid(),
  name text not null,
  secret_hash text not null,
  chips bigint not null default 10000 check (chips >= 0),
  last_bonus timestamptz,
  vid_day date,
  vid_count int not null default 0,
  vid_ticket jsonb,
  stats jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  seen_at timestamptz not null default now()
);
create table if not exists public.fl_tables(
  code text primary key,
  name text not null,
  pub boolean not null default true,
  sb int not null, bb int not null, seats int not null,
  players int not null default 0,
  state jsonb not null,
  ver int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists fl_tables_lobby on public.fl_tables(pub, players, updated_at desc);
create table if not exists public.fl_secrets(
  code text not null references public.fl_tables(code) on delete cascade,
  hand_no int not null,
  data jsonb not null,
  primary key(code, hand_no)
);
-- nobody but the server (service role) may touch these
alter table public.fl_players enable row level security;
alter table public.fl_tables enable row level security;
alter table public.fl_secrets enable row level security;
revoke all on public.fl_players, public.fl_tables, public.fl_secrets from anon, authenticated;

-- save a table's new state and move chips between wallets in one transaction.
-- returns false if someone else changed the table first (caller retries).
create or replace function public.fl_commit(p_code text, p_ver int, p_state jsonb, p_pays jsonb, p_players int, p_stats jsonb default '{}'::jsonb)
returns boolean language plpgsql set search_path = public as $$
declare x jsonb; sp text; sv jsonb;
begin
  update fl_tables set state = p_state, ver = ver + 1, players = p_players, updated_at = now()
   where code = p_code and ver = p_ver;
  if not found then return false; end if;
  for x in select * from jsonb_array_elements(coalesce(p_pays, '[]'::jsonb)) loop
    update fl_players set chips = chips + (x->>'delta')::bigint where id = (x->>'pid')::uuid;
    -- the chips >= 0 check aborts the whole transaction if a buy-in is not covered
  end loop;
  -- add this hand's stat increments to each player's lifetime record
  for sp, sv in select * from jsonb_each(coalesce(p_stats, '{}'::jsonb)) loop
    update fl_players p set stats = (
      select coalesce(jsonb_object_agg(k, coalesce((p.stats->>k)::numeric, 0) + coalesce((sv->>k)::numeric, 0)), '{}'::jsonb)
      from (select jsonb_object_keys(p.stats) k union select jsonb_object_keys(sv)) ks)
    where p.id = sp::uuid;
  end loop;
  delete from fl_secrets where code = p_code and hand_no < coalesce((p_state->>'handNo')::int, 0) - 2;
  return true;
end $$;

-- daily bonus: once every 24 hours
create or replace function public.fl_bonus(p_pid uuid, p_amt int)
returns bigint language sql set search_path = public as $$
  update fl_players set chips = chips + p_amt, last_bonus = now()
   where id = p_pid and (last_bonus is null or last_bonus <= now() - interval '24 hours')
  returning chips;
$$;

-- strategy clips: the server notes when a clip started and pays only after it has had time to play
create or replace function public.fl_vid_start(p_pid uuid, p_clip text)
returns void language sql set search_path = public as $$
  update fl_players set vid_ticket = jsonb_build_object('clip', p_clip, 't', extract(epoch from now())) where id = p_pid;
$$;
create or replace function public.fl_vid_claim(p_pid uuid, p_clip text, p_secs int, p_reward int, p_cap int)
returns jsonb language plpgsql set search_path = public as $$
declare r fl_players; today date := (now() at time zone 'utc')::date; n int;
begin
  select * into r from fl_players where id = p_pid for update;
  if not found then return jsonb_build_object('err','no_player'); end if;
  if r.vid_ticket is null or r.vid_ticket->>'clip' <> p_clip then return jsonb_build_object('err','no_ticket'); end if;
  if extract(epoch from now()) - (r.vid_ticket->>'t')::float8 < p_secs then return jsonb_build_object('err','too_soon'); end if;
  n := case when r.vid_day = today then r.vid_count else 0 end;
  if n >= p_cap then return jsonb_build_object('err','cap'); end if;
  update fl_players set chips = chips + p_reward, vid_day = today, vid_count = n + 1, vid_ticket = null where id = p_pid;
  return jsonb_build_object('chips', r.chips + p_reward, 'left', p_cap - n - 1);
end $$;

revoke execute on function public.fl_commit(text,int,jsonb,jsonb,int,jsonb), public.fl_bonus(uuid,int),
  public.fl_vid_start(uuid,text), public.fl_vid_claim(uuid,text,int,int,int) from public, anon, authenticated;
grant execute on function public.fl_commit(text,int,jsonb,jsonb,int,jsonb), public.fl_bonus(uuid,int),
  public.fl_vid_start(uuid,text), public.fl_vid_claim(uuid,text,int,int,int) to service_role;
grant all on public.fl_players, public.fl_tables, public.fl_secrets to service_role;
