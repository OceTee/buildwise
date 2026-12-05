-- Background jobs of the design engine (brief section 7). Server-only tables: app_user never reads or writes them; the
-- catalogue is served by a public route in system context (it holds design ids only, no one's data).

-- Brief shapes people asked for, by day (numbers and building type only: no one's details), for the catalogue top-up.
create table brief_demand (
  day date not null,
  key text not null,
  type text not null,
  storeys int not null,
  bedrooms int not null,
  plot_w numeric not null,
  plot_d numeric not null,
  n int not null default 0,
  primary key (day, key)
);

-- Pre-solved designs: for a plot and brief shape, the ids of a page of checked options (rebuilt in the browser by id).
create table engine_catalogue (
  key text primary key,
  ids text[] not null,
  options int not null,
  engine_version text not null,
  made_at timestamptz not null default now()
);

-- What materials lists needed, by area and category and week (for the seller demand report; no customer data).
create table sourcing_demand (
  week date not null,
  area_code text not null,
  category text not null,
  n int not null default 0,
  primary key (week, area_code, category)
);

-- New plan ideas from the weekly library job wait here until they draw at least one checked house.
alter table plan_patterns add column held boolean not null default false;

alter table brief_demand enable row level security; revoke all on brief_demand from app_user;
alter table engine_catalogue enable row level security; revoke all on engine_catalogue from app_user;
alter table sourcing_demand enable row level security; revoke all on sourcing_demand from app_user;

-- Counting what a materials list needed happens inside the request (as app_user), which may not read the table.
create or replace function app_count_sourcing(p_week date, p_area text, p_categories text[])
returns void language sql security definer set search_path = public as $$
  insert into sourcing_demand (week, area_code, category, n) select p_week, p_area, c, 1 from unnest(p_categories) as c
  on conflict (week, area_code, category) do update set n = sourcing_demand.n + 1;
$$;
revoke all on function app_count_sourcing(date, text, text[]) from public;
grant execute on function app_count_sourcing(date, text, text[]) to app_user;
