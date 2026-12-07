Deploy as an Edge Function named `paystack` with "Verify JWT" turned OFF (Paystack's webhook has no Supabase login; the function checks the customer's login itself).
Secrets (Supabase > Edge Functions > Secrets): PAYSTACK_SECRET_KEY (sk_test_... then sk_live_...). SITE_URL is optional (defaults to https://frankmarket.vercel.app).
