-- Sensitive attendance evidence: no anonymous/PostgREST access; app authorizes each view.
create table if not exists punch_photos (
  punch_id bigint primary key references punches(id) on delete cascade,
  encrypted_jpeg bytea not null check (octet_length(encrypted_jpeg) between 33 and 150000),
  capture_source text not null check (capture_source in ('camera','file')),
  notice_version text not null check (notice_version = 'punch-photo-v1'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now()+interval '60 days'
);
create index if not exists punch_photos_expiry_idx on punch_photos(expires_at);
alter table punch_photos enable row level security;
revoke all on punch_photos from public;
