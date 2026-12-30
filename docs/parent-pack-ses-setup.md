# Amazon SES for the weekly parent pack

The parent pack promises "no tracking pixel". Brevo adds one to every mail and only removes
it on its Enterprise plan, so the pack goes through Amazon SES in Frankfurt (`lib/ses.js`).
Everything else (sign-in codes, contact form, alerts) stays on Brevo. Without the two keys
below the pack cannot be switched on and nothing is sent; there is no fallback to Brevo.

Cost: $0.16 per 1,000 mails (Essentials plan, checked 2026-12-30).

## Owner, once (about 30 minutes, then wait for Amazon's approval)

1. **AWS account**: https://aws.amazon.com → create, with a payment card. Turn on MFA for the
   root login.
2. Top right, choose the region **Europe (Frankfurt) eu-central-1**. It applies to every step.
3. **SES → Identities → Create identity → Domain** `lalabuba.com`
   - Easy DKIM, RSA 2048
   - "Use a custom MAIL FROM domain": `ses.lalabuba.com`
   - SES then lists 3 CNAME records, 1 MX and 1 TXT. Add them in Cloudflare → DNS, the
     CNAMEs as **DNS only** (grey cloud). Do not change the existing records: Zoho (inbox)
     and Brevo keep using them.
   - If SES also suggests a `_dmarc` record: skip it, there is one.
4. **SES → Get set up → Request production access**: type **Marketing** (a weekly mail to
   subscribers), website `https://lalabuba.com`, and this text:

   > Lalabuba is a free coloring website for children. Parents can ask for a weekly email
   > with one link to five new coloring pages. Double opt-in: nothing is sent until the
   > parent confirms on our site; unconfirmed addresses are deleted after 72 hours. Every
   > email has an unsubscribe link and the RFC 8058 one-click header; unsubscribing deletes
   > the address at once. Addresses on the account suppression list (bounces, complaints) are
   > deleted hourly. Expected volume: below 100 emails a week, plain text, no attachments.
5. **SES → Account dashboard / Virtual Deliverability Manager**: leave engagement tracking
   off. (Our mails refuse tracking one by one anyway.)
6. **IAM → Users → Create user** `lalabuba-ses`, no console access, inline policy:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       { "Effect": "Allow", "Action": "ses:SendEmail", "Resource": "*",
         "Condition": { "StringEquals": { "ses:FromAddress": "no-reply@lalabuba.com" } } },
       { "Effect": "Allow", "Action": "ses:ListSuppressedDestinations", "Resource": "*" }
     ]
   }
   ```

   Then **Security credentials → Create access key** ("Application running outside AWS").
   Save both values in the private secrets folder, never in this repo or in a chat.

## Then (Claude)

1. `printf '%s' "$VALUE" | ssh … "bash scripts/remote-secret.sh prod SES_ACCESS_KEY_ID"`, the
   same for `SES_SECRET_ACCESS_KEY`.
2. Uncomment the four SES lines in `docker-stack.prod.yml`, deploy. (Not before: the stack
   does not start when a listed secret is missing.)
3. /admin/stats → Parent pack → "Send the 3 test mails". They go to our own inbox, which works
   before Amazon's approval too, because the domain is verified.
4. Read the source of all three: no `<img>`, no HTML part, links only to lalabuba.com, DKIM
   and DMARC pass. Then "Test mail has no tracking pixel".
5. Real parents can only be reached once production access is granted: check it before the
   switch-on (SES → Account dashboard, no "sandbox" box).
