-- 8時間超勤務報告。実際の打刻や給与を変更しない。
create table if not exists workday_reports (
  staff_id int not null references staff(id) on delete cascade,
  work_date date not null,
  punch_snapshot text not null check (length(punch_snapshot) = 64),
  actual_min integer not null check (actual_min >= 0),
  actual_break_min integer not null check (actual_break_min >= 0),
  work_details text not null check (length(trim(work_details)) between 1 and 1000),
  reason text not null check (length(trim(reason)) between 1 and 1000),
  status text not null default 'submitted' check (status in ('submitted','reviewed')),
  submitted_at timestamptz not null default now(),
  reviewed_by int references staff(id),
  reviewed_at timestamptz,
  review_note text,
  primary key (staff_id, work_date, punch_snapshot)
);
alter table workday_reports enable row level security;
revoke all on table workday_reports from public;
do $$ begin
  if exists(select 1 from pg_roles where rolname='anon') then execute 'revoke all on table workday_reports from anon'; end if;
  if exists(select 1 from pg_roles where rolname='authenticated') then execute 'revoke all on table workday_reports from authenticated'; end if;
end $$;
