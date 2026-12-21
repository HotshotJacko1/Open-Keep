-- Which kind of Open Keep an anonymous install is: android, android-fdroid,
-- ios, web, windows or linux. Sent with the daily last_login, so usage and
-- retention can be counted per platform (e.g. how many could buy Cloud on Play).
-- No check on the values beyond length: a newer app version may add one.
alter table public.open_keep_user_entitlements
  add column if not exists platform text
  constraint open_keep_user_entitlements_platform_length check (char_length(platform) <= 32);

comment on column public.open_keep_user_entitlements.platform is
  'android | android-fdroid | ios | web | windows | linux; written with last_login by src/lib/usage-reporting.ts';
