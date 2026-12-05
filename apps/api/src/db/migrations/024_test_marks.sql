-- Real data and test data, told apart (beta readiness, item 10). Sellers list real products before launch, so a reset
-- may only ever remove rows marked as test. Test rows are the demo seed's accounts, businesses and listings (and
-- anything an operator marks); everything else is real. A listing posted by a real seller before launch (payments
-- still off) is a founding seller's listing: shown with a "Founding seller" tag and never touched by a reset.
alter table users add column is_test boolean not null default false;
alter table organizations add column is_test boolean not null default false;
alter table listings add column is_test boolean not null default false;
alter table listings add column prelaunch_seller boolean not null default false;

-- The demo seed signs every account in with the device label 'seed'.
update users set is_test = true where id in (select user_id from sessions where device_label = 'seed');
update organizations set is_test = true where created_by in (select id from users where is_test);
update listings set is_test = true where seller_org_id in (select id from organizations where is_test);
-- Every real listing so far was posted before launch.
update listings set prelaunch_seller = true where not is_test;
