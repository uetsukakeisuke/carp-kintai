-- 2026/12/08 シフト希望の提出依頼の自動通知（SQL Editor に全文を貼り付けて Run。何回実行しても同じ結果）
set lock_timeout = '10s';
alter table settings add column if not exists hope_notice_day int check (hope_notice_day between 1 and 28);
insert into schema_migrations (name) values ('016_hope_notice.sql') on conflict do nothing;
select count(*) as done_if_1 from information_schema.columns where table_name = 'settings' and column_name = 'hope_notice_day';
