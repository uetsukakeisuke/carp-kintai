-- 2026/12/09 欠員のお知らせとGmail通知（SQL Editor に全文を貼り付けて Run。何回実行しても同じ結果。先に update-2026-12-09-notify.sql を実行）
set lock_timeout = '10s';
alter table shift_notices add column if not exists taken_by int references staff(id) on delete set null;
-- 管理者あてのメール（Gmail）。Google Apps Script が取りに来て info@ のアドレスへ送る
alter table notify_settings add column if not exists mail_to text;
create table if not exists notify_mail (
  id         bigserial primary key,
  to_addr    text not null,
  subject    text not null,
  body       text not null,
  created_at timestamptz not null default now(),
  sent_at    timestamptz
);
create index if not exists notify_mail_unsent_idx on notify_mail(created_at) where sent_at is null;
alter table notify_mail enable row level security;
insert into schema_migrations (name) values ('018_vacancy_mail.sql') on conflict do nothing;
select count(*) as done_if_2 from information_schema.columns where (table_name, column_name) in (('shift_notices','taken_by'),('notify_settings','mail_to'));
