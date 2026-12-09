-- 通知：スマホのポップアップ（Web Push）と、公式LINE「AI工場長」への送り先
-- スマホごとの通知の受け取り先（ブラウザが発行する宛先）
create table if not exists push_subscriptions (
  id         serial primary key,
  staff_id   int  not null references staff(id) on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  ua         text,
  created_at timestamptz not null default now(),
  last_ok_at timestamptz,
  fails      int not null default 0
);
create index if not exists push_subscriptions_staff_idx on push_subscriptions(staff_id);
-- 通知の鍵と送り先（1行だけ）。鍵はサーバーが自分で作る
create table if not exists notify_settings (
  id             int primary key default 1 check (id = 1),
  vapid_public   text,
  vapid_private  text,
  webhook_url    text,
  webhook_secret text,
  updated_at     timestamptz not null default now()
);
insert into notify_settings (id) values (1) on conflict do nothing;
-- 送った通知の記録（同じ通知を2回送らないための鍵つき）
create table if not exists notify_log (
  id         bigserial primary key,
  kind       text not null,
  key        text unique,
  title      text not null,
  recipients int  not null default 0,
  pushed     int  not null default 0,
  webhook    text,
  created_at timestamptz not null default now()
);
create index if not exists notify_log_created_idx on notify_log(created_at desc);
alter table push_subscriptions enable row level security;
alter table notify_settings enable row level security;
alter table notify_log enable row level security;
