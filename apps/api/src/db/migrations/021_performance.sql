-- Indexes for the hot read paths found in the performance pass (no new tables, so no new row-level security).

-- Row-level security helpers look a signed-in person up by user id on every protected read:
-- app_user_orgs(), app_user_projects() and app_buyer_listings(). Their primary keys lead with the other column.
create index if not exists org_members_user on org_members (user_id);
create index if not exists project_members_user on project_members (user_id);
create index if not exists threads_buyer on threads (buyer_user_id);
create index if not exists quote_requests_buyer on quote_requests (buyer_user_id);

-- Search marks each result verified (an exists() per row), seller cards and matching list passed checks.
create index if not exists verification_checks_org on verification_checks (org_id, state);

-- Browsing and "newest" read live listings newest first.
create index if not exists listings_live_published on listings (published_at desc) where status = 'live';

-- Seller cards and seller pages: published reviews and reply times per seller.
create index if not exists reviews_seller on reviews (seller_org_id, created_at desc) where status = 'published';
create index if not exists threads_seller on threads (seller_org_id, created_at);

-- Moderation queue and listing owner view: decisions per listing, open reports per target.
create index if not exists moderation_decisions_listing on moderation_decisions (listing_id, created_at desc);
create index if not exists reports_open_target on reports (target_type, target_id) where status = 'open';

-- Comparison, liquidity and the provider's view read quote versions per request.
create index if not exists quote_versions_rfq on quote_versions (rfq_id, submitted_at);
