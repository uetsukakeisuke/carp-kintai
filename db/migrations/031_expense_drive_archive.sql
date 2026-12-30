-- Immutable report download bytes are queued for the existing company GAS project.
-- The worker clears the duplicate bytes only after Drive checksum verification.
create table if not exists expense_drive_exports (
  id bigint generated always as identity primary key,
  ym text not null check (ym ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  folder text not null,
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  bytes bytea,
  created_at timestamptz not null default now(),
  archived_at timestamptz,
  drive_file_id text,
  unique (ym,sha256),
  check ((archived_at is null and bytes is not null and drive_file_id is null)
    or (archived_at is not null and bytes is null and drive_file_id is not null))
);
create index if not exists expense_drive_exports_pending on expense_drive_exports(id) where archived_at is null;
create table if not exists expense_drive_receipts (
  claim_id bigint primary key references staff_expense_claims(id) on delete restrict,
  fingerprint text not null,
  drive_file_id text not null,
  archived_at timestamptz not null default now()
);
alter table expense_drive_exports enable row level security;
alter table expense_drive_receipts enable row level security;
revoke all on expense_drive_exports,expense_drive_receipts from public;
do $$ begin
 if exists(select 1 from pg_roles where rolname='anon') then
  execute 'revoke all on expense_drive_exports,expense_drive_receipts from anon';
 end if;
 if exists(select 1 from pg_roles where rolname='authenticated') then
  execute 'revoke all on expense_drive_exports,expense_drive_receipts from authenticated';
 end if;
end $$;
