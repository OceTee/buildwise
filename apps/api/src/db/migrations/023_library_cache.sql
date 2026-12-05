-- What the weekly library job finds on the web, kept for requests to read (a customer request never searches the web):
-- design references and planning sources (`sources`) and published plans from architects (`plans`), one row per key.
-- Plan patterns stay in plan_patterns (022). `attempted_at` is when the job last tried a key, `refreshed_at` when it
-- last stored a result. Server-only, like the other AI caches.
create table library_cache (
  kind text not null check (kind in ('sources', 'plans')),
  key text not null,
  payload jsonb,
  attempted_at timestamptz not null default now(),
  refreshed_at timestamptz,
  primary key (kind, key)
);
alter table library_cache enable row level security;
revoke all on library_cache from app_user;
