-- Plan patterns read from web references (POST /v1/build/references): the planning ideas inside a published plan in
-- BuildWise's own vocabulary (arrangement, kitchen, bedrooms, upper floor, look, mood tags, a short name and moves),
-- never its geometry or text. Cached per brief (`query_key`: type, storeys, bedrooms, taste, priorities) for 30 days.
-- Uploaded pictures are never stored. Server-only, like the AI caches in 016: read and written in system context, no
-- app_user access at all.
create table plan_patterns (
  id text primary key,
  source_kind text,
  url text,
  title text,
  pattern jsonb not null,
  query_key text not null,
  created_at timestamptz default now()
);
create index plan_patterns_query on plan_patterns (query_key, created_at);
alter table plan_patterns enable row level security;
revoke all on plan_patterns from app_user;
