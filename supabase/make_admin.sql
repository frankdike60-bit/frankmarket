-- Make yourself the FrankMarket administrator.
-- 1. Create your normal customer account in the app first.
-- 2. Replace the email below with the email you signed up with, then run this in Supabase > SQL Editor.
update public.profiles
   set role = 'admin'
 where id = (select id from auth.users where email = 'YOUR-EMAIL@example.com');
-- It should say "Success. 1 row affected" (0 rows = the email does not match).
