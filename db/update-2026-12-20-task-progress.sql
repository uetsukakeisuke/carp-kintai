-- 2026/12/20 予定表の作業に「途中」と引き継ぎのメモ（SQL Editor に全文を貼り付けて Run。何回実行しても同じ結果）
set lock_timeout = '10s';
alter table day_tasks add column if not exists progress text;
alter table day_tasks add column if not exists progress_at timestamptz;
alter table day_tasks add column if not exists progress_by int references staff(id) on delete set null;
insert into schema_migrations (name) values ('020_task_progress.sql') on conflict do nothing;
select count(*) as done_if_3 from information_schema.columns where table_name = 'day_tasks' and column_name in ('progress', 'progress_at', 'progress_by');
