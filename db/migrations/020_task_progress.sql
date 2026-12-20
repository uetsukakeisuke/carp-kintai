-- 予定表の作業に「途中」と引き継ぎのメモ（梱包まで済んだが書類待ちで発送できない、など）
alter table day_tasks add column if not exists progress text;
alter table day_tasks add column if not exists progress_at timestamptz;
alter table day_tasks add column if not exists progress_by int references staff(id) on delete set null;
