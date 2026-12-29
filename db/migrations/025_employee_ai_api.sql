-- Employee-scoped, read-only API. Separate from the existing organization-wide keys.
create table if not exists employee_ai_api_keys (
 id bigserial primary key,
 staff_id int not null references staff(id),
 provider text not null check (provider in ('company_claude','private_muse')),
 key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
 prefix text not null,
 created_by int not null references staff(id),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null,
 revoked_at timestamptz,
 last_used_at timestamptz,
 window_start timestamptz not null default now(),
 window_count int not null default 0 check(window_count >= 0),
 check(expires_at > created_at)
);
create table if not exists employee_ai_api_access (
 id bigserial primary key,
 key_id bigint not null references employee_ai_api_keys(id),
 accessed_at timestamptz not null default now(),
 from_date date not null,
 to_date date not null
);
create index if not exists employee_ai_api_access_key on employee_ai_api_access(key_id, accessed_at desc);
alter table employee_ai_api_keys enable row level security;
alter table employee_ai_api_access enable row level security;
revoke all on employee_ai_api_keys, employee_ai_api_access from public;
do $$ begin
 if exists(select 1 from pg_roles where rolname='anon') then
  execute 'revoke all on employee_ai_api_keys, employee_ai_api_access from anon';
 end if;
 if exists(select 1 from pg_roles where rolname='authenticated') then
  execute 'revoke all on employee_ai_api_keys, employee_ai_api_access from authenticated';
 end if;
end $$;
