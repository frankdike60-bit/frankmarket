# BlitzMarket go-live checklist

Do these in order. Nothing here needs code changes.

1. Paystack: finish business verification (Settings > Compliance). Wait for "Live" access.
2. Paystack (desktop site, switch to LIVE mode): Settings > API Keys & Webhooks.
   - Generate/copy the LIVE secret key (sk_live_...). Never paste it in chat or in code.
   - Live Webhook URL: https://rsgzuglvnisedynfyaeg.supabase.co/functions/v1/paystack  (Save changes)
3. Supabase > Edge Functions > Secrets: replace PAYSTACK_SECRET_KEY with the live key.
4. Open /health while logged in as admin: "Paystack key is saved and accepted by Paystack" must say "live mode".
5. Each seller opens Seller dashboard > Payout account and saves their account again (test-mode accounts do not carry over).
6. Run supabase/golive_cleanup.sql in the SQL editor to remove test orders/payments.
7. Make one real small order (e.g. NGN 100) by card from a customer account. Check: order shows Paid, the seller's bank receives 95%, Paystack shows the split.
8. Turn Confirm email back on in Supabase (needs a real email sender / SMTP first).
