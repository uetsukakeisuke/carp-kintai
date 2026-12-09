-- 欠員のお知らせ：シフト枠のない日にやめた分も「空きが出ました」に出し、誰かが入ったら印をつける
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
