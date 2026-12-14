-- 2026/12/14 予定表に画像・PDFを添付（SQL Editor に全文を貼り付けて Run。何回実行しても同じ結果）
set lock_timeout = '10s';
create table if not exists task_files (
  id          bigserial primary key,
  task_id     int not null references day_tasks(id) on delete cascade,
  name        text not null,
  mime        text not null check (mime in ('image/jpeg','image/png','image/webp','image/gif','application/pdf')),
  size        int not null check (size > 0 and size <= 4200000),
  data        bytea not null,
  created_by  int references staff(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists task_files_task_idx on task_files(task_id);
alter table task_files enable row level security;
insert into schema_migrations (name) values ('019_task_files.sql') on conflict do nothing;
select count(*) as done_if_1 from information_schema.tables where table_name = 'task_files';
