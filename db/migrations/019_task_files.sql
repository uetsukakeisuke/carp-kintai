-- 予定表（指示）に付ける画像・PDF。スタッフは打刻画面・カレンダーで見る。
-- ファイルの中身もデータベースに入れる（1件 4MB まで、1つの予定に 6件まで。画像は送る前に縮める）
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
