-- Daily backups of real data (beta readiness, item 10). Each row is one encrypted copy of the database in storage
-- (`backups/db/…`); listing photos are copied once each to `backups/files/…` and tracked here, and a copy is removed
-- some days after its photo is gone. Server-only: app_user never reads or writes them.
create table backups (
  id uuid primary key,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  storage_key text,
  bytes bigint,
  tables int,
  row_count bigint,
  ok boolean not null default false,
  error text,
  removed_at timestamptz
);
create index backups_recent on backups (started_at desc);
create table backup_files (
  key text primary key,
  copied_at timestamptz not null default now(),
  gone_at timestamptz
);
alter table backups enable row level security;
revoke all on backups from app_user;
alter table backup_files enable row level security;
revoke all on backup_files from app_user;
