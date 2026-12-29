create table if not exists public.garage_sync (
  user_id uuid not null references auth.users (id) on delete cascade,
  entity text not null check (entity in ('vehicle', 'record')),
  id text not null,
  data jsonb not null,
  updated_at timestamptz not null,
  primary key (user_id, entity, id)
);

alter table public.garage_sync enable row level security;
alter table public.garage_sync force row level security;

revoke all on table public.garage_sync from public, anon, authenticated;
grant select, insert, update on table public.garage_sync to authenticated;

drop policy if exists "Read own garage data" on public.garage_sync;
create policy "Read own garage data"
  on public.garage_sync for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Insert own garage data" on public.garage_sync;
create policy "Insert own garage data"
  on public.garage_sync for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Update own garage data" on public.garage_sync;
create policy "Update own garage data"
  on public.garage_sync for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
