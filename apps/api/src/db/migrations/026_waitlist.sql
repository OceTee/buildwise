-- The pre-launch waitlist and the launch gate (owner-only). Every table here is server-only, like sms_usage: the
-- public sign-up and event routes write in system context, the staff routes read in system context, and app_user
-- sees nothing (RLS on, every grant revoked).

-- Sign-ups from /waitlist, in the two tabs of the Google Sheet it used to post to (builders and everyone else).
-- One row per phone number per tab; free text is stored cleaned, with spreadsheet formulas neutralised. IP and
-- device are kept as hashes for the hourly limits only. `sheet_sent_at` marks the copy forwarded to the Sheet.
create table waitlist (
  id uuid primary key,
  tab text not null check (tab in ('builders', 'sellers')),
  role text not null check (role in ('builder', 'materials', 'plant', 'trade', 'professional')),
  name text not null check (char_length(name) between 2 and 120),
  phone text not null check (char_length(phone) between 10 and 20),
  phone_key text not null check (phone_key ~ '^[0-9]{10,15}$'),
  email text check (email is null or char_length(email) <= 120),
  country text not null check (char_length(country) between 2 and 60),
  state text check (state is null or char_length(state) <= 60),
  town text check (town is null or char_length(town) <= 80),
  building text check (building is null or char_length(building) <= 500),
  land text check (land is null or char_length(land) <= 60),
  start text check (start is null or char_length(start) <= 60),
  plan text check (plan is null or char_length(plan) <= 60),
  business text check (business is null or char_length(business) <= 160),
  offers text check (offers is null or char_length(offers) <= 500),
  areas text check (areas is null or char_length(areas) <= 300),
  channels text check (channels is null or char_length(channels) <= 300),
  heard text check (heard is null or char_length(heard) <= 200),
  source text not null check (char_length(source) <= 60),
  page text check (page is null or char_length(page) <= 500),
  referrer text check (referrer is null or char_length(referrer) <= 120),
  flags text[] not null default '{}',
  consent_at timestamptz not null,
  ip_hash text not null,
  device_hash text,
  sheet_sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tab, phone_key)
);
create index waitlist_ip on waitlist (ip_hash, created_at);
create index waitlist_device on waitlist (device_hash, created_at) where device_hash is not null;
create index waitlist_created on waitlist (created_at);
alter table waitlist enable row level security;
revoke all on waitlist from app_user;

-- Targets the owner sets on /moderation/launch, per metric and place (a country or a town key; '' is the total).
create table launch_targets (
  metric text not null check (metric in ('builders_country', 'builders_city', 'sellers_city', 'live_sellers_city')),
  place text not null default '' check (char_length(place) <= 80),
  target int not null check (target between 1 and 10000000),
  updated_by uuid not null references users(id),
  updated_at timestamptz not null default now(),
  primary key (metric, place)
);
alter table launch_targets enable row level security;
revoke all on launch_targets from app_user;

-- The quantity surveyor's check of the materials quantities: who checked, when, and what. Recorded by the owner,
-- never edited (a new check is a new row).
create table launch_qs_checks (
  id uuid primary key,
  checked_by text not null check (char_length(checked_by) between 2 and 120),
  checked_on date not null,
  scope text check (scope is null or char_length(scope) <= 500),
  recorded_by uuid not null references users(id),
  created_at timestamptz not null default now()
);
alter table launch_qs_checks enable row level security;
revoke all on launch_qs_checks from app_user;

-- Journey analytics: one row per event name per anonymous session per day. The session is a keyed hash of the
-- device (or IP) and the day, so it cannot be followed from one day to the next; nothing personal is kept.
create table journey_events (
  day date not null,
  name text not null check (name in ('visit', 'design_started', 'options_seen', 'design_kept', 'materials_list_reached', 'quote_requested')),
  session text not null check (char_length(session) = 32),
  created_at timestamptz not null default now(),
  primary key (day, name, session)
);
create index journey_events_name on journey_events (name, day);
alter table journey_events enable row level security;
revoke all on journey_events from app_user;
