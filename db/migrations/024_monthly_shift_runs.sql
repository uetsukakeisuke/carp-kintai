-- Monthly automation audit; no employee publication, no real data migration.
create table if not exists monthly_shift_runs (
 store_id int not null references stores(id), year int not null, month int not null check (month between 1 and 12),
 ledger_id bigint not null, added int not null, issues jsonb not null, savings jsonb not null, allocations jsonb not null default '[]'::jsonb,
 created_at timestamptz not null default now(), primary key(store_id,year,month)
);
alter table monthly_shift_runs enable row level security;
revoke all on table monthly_shift_runs from public;
do $$ begin
  if exists(select 1 from pg_roles where rolname='anon') then execute 'revoke all on table monthly_shift_runs from anon'; end if;
  if exists(select 1 from pg_roles where rolname='authenticated') then execute 'revoke all on table monthly_shift_runs from authenticated'; end if;
end $$;
