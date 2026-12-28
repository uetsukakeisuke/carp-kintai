-- Employee receipt claims; separate from wages and company-paid expenses.
create table if not exists staff_expense_claims (
  id bigserial primary key,
  staff_id int not null references staff(id),
  receipt_date date not null,
  payee text not null,
  payee_key text not null,
  category text not null,
  purpose text not null,
  amount int not null check (amount > 0 and amount <= 99999999),
  payment_kind text not null check (payment_kind in ('personal','company')),
  image_name text not null,
  image_mime text not null check (image_mime in ('image/jpeg','image/png','image/webp')),
  image_data bytea not null check (octet_length(image_data) between 1 and 4000000),
  image_hash text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  pay_month text check (pay_month is null or pay_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  decided_by int references staff(id),
  decided_at timestamptz,
  reject_reason text,
  settled_at timestamptz,
  settled_by int references staff(id),
  settlement_ref text,
  created_at timestamptz not null default now(),
  check ((settled_at is null and settled_by is null and settlement_ref is null) or (status='approved' and payment_kind='personal' and settled_at is not null and settled_by is not null and settlement_ref is not null)),
  check ((status='approved' and pay_month is not null and decided_by is not null) or (status<>'approved' and pay_month is null))
);
create unique index if not exists staff_expense_active_image on staff_expense_claims(image_hash) where status <> 'rejected';
create index if not exists staff_expense_person on staff_expense_claims(staff_id, created_at desc);
create index if not exists staff_expense_month on staff_expense_claims(pay_month,status);
-- Data is only accessed through authenticated server actions; deny public API access.
alter table staff_expense_claims enable row level security;
