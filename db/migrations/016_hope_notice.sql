-- シフト希望の提出依頼を、毎月決まった日にスタッフのアプリへ自動で出す（null＝出さない）
alter table settings add column if not exists hope_notice_day int check (hope_notice_day between 1 and 28);
