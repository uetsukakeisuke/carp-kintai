-- New submissions only: immutable JST month based on database acceptance time.
-- Existing claims remain NULL and retain the pre-2027 rules.
alter table staff_expense_claims add column if not exists submission_month text
  check (submission_month is null or submission_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
alter table staff_expense_claims add column if not exists card_payment_hint boolean not null default false;
-- Keep personal/company as the reimbursement classification. This identifies the actual instrument.
alter table staff_expense_claims add column if not exists payment_method text;
alter table staff_expense_claims add constraint staff_expense_payment_method_kind
  check (payment_method is null or (payment_kind='personal' and payment_method in ('cash','personal_card','personal_other'))
    or (payment_kind='company' and payment_method in ('company_card','company_other')));
alter table staff_expense_claims add constraint staff_expense_submission_month_approval
  check (submission_month is null or pay_month is null or pay_month=submission_month);
create or replace function set_staff_expense_submission_month() returns trigger
language plpgsql as $$
declare accepted_month text;
begin
  if tg_op='INSERT' then
    -- Ignore any supplied timestamp or month; receipt date and client clock are not the cutoff.
    new.created_at := clock_timestamp();
    accepted_month := to_char(new.created_at at time zone 'Asia/Tokyo','YYYY-MM');
    new.submission_month := case when accepted_month >= '2027-01' then accepted_month else null end;
  elsif new.created_at is distinct from old.created_at or new.submission_month is distinct from old.submission_month then
    raise exception 'Submission timestamp/month cannot be changed';
  end if;
  return new;
end $$;
drop trigger if exists staff_expense_submission_month_lock on staff_expense_claims;
create trigger staff_expense_submission_month_lock
before insert or update on staff_expense_claims
for each row execute function set_staff_expense_submission_month();
create index if not exists staff_expense_submission_month on staff_expense_claims(submission_month,status);
