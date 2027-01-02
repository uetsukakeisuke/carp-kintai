-- An administrator can submit their own still-open previous month's receipt from the admin form.
-- Actual acceptance timestamp and submission_month remain immutable; no existing rows are changed.
alter table staff_expense_claims add column if not exists admin_pay_month text
  check (admin_pay_month is null or admin_pay_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
alter table staff_expense_claims drop constraint if exists staff_expense_submission_month_approval;
alter table staff_expense_claims add constraint staff_expense_submission_month_approval
  check (coalesce(admin_pay_month,submission_month) is null or pay_month is null or pay_month=coalesce(admin_pay_month,submission_month));
create or replace function set_staff_expense_submission_month() returns trigger
language plpgsql as $$
declare accepted_month text; accepted_day date; pay_day_config int;
begin
  if tg_op='INSERT' then
    new.created_at := clock_timestamp();
    accepted_day := (new.created_at at time zone 'Asia/Tokyo')::date;
    accepted_month := to_char(accepted_day,'YYYY-MM');
    new.submission_month := case when accepted_month >= '2027-01' then accepted_month else null end;
    if new.admin_pay_month is not null then
      select pay_day into pay_day_config from settings where id=1;
      if new.submission_month is null or not exists(select 1 from staff where id=new.staff_id and role='admin' and active)
        or pay_day_config is null or pay_day_config not between 1 and 28
        or extract(day from accepted_day)>pay_day_config
        or new.admin_pay_month<>to_char(accepted_day-interval '1 month','YYYY-MM')
        or new.admin_pay_month<>to_char(new.receipt_date,'YYYY-MM')
      then raise exception 'Invalid administrator expense month'; end if;
    end if;
  elsif new.created_at is distinct from old.created_at or new.submission_month is distinct from old.submission_month
    or new.admin_pay_month is distinct from old.admin_pay_month
    or (old.admin_pay_month is not null and (new.staff_id is distinct from old.staff_id or new.receipt_date is distinct from old.receipt_date)) then
    raise exception 'Submission timestamp/month cannot be changed';
  end if;
  return new;
end $$;
create index if not exists staff_expense_admin_pay_month on staff_expense_claims(admin_pay_month,status) where admin_pay_month is not null;
