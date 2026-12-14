# Merchant logos

Fortuna puts the merchant's logo on a transaction in place of its category
icon (web and mobile lists, the Review page, and twee's Daily spending card,
which shows `imageId`). The code is in `src/modules/merchant-logos/`.

## How a logo is found

1. **Merchant.** Each transaction is filed under a normalised merchant
   (`merchant.ts`): the bank description without reference numbers, card
   dates, processors (`SMP*`, `PAYPAL *`…) and trailing places, else the label.
   Known brands (Grab, Netflix, Shopee, FairPrice…) are keyed by their website,
   so every ride or outlet is one merchant.
   No logo is ever looked up for people (PayNow/PayLah to a person, "send money
   to"), transfers, ATM withdrawals, Internal rows, fees, interest or SimplyGo
   journeys. A PayNow payment to a business gets one only when its label names
   a known brand.
2. **Website.** Rules first: the brand table, or a domain written in the bank
   text (`OPENAI.COM`). For the rest, the user's chat connection (Codex or
   OpenRouter) is asked once, in a separate call with no tools or history. The
   chat worker runs it (`POST /merchant-domains`, `domain-guess.worker.ts`)
   because that's where the Codex sign-in lives. Merchant text is passed as
   untrusted JSON data. Only answers with confidence ≥ 0.8 and a plain public
   domain are kept.
3. **Logo.** With `LOGO_DEV_TOKEN` set to a logo.dev **secret** key (`sk_…`):
   `GET api.logo.dev/v2/brands/logo?domain=…`, then its signed download URL
   as a 256 px PNG. A 404 means no logo. logo.dev only allows a server to
   store logos fetched with the secret key; fetching img.logo.dev with the
   publishable key from a server isn't fair use, so a `pk_` key is ignored.
   Without a key, or when logo.dev has no logo, the site's own icons are used:
   apple-touch-icon, then the largest manifest or `<link rel=icon>` icon, then
   `/favicon.ico`.
4. **Checks.** Site fetches (`safe-fetch.ts`) are https only on port 443. The
   address actually connected to must be public (checked in the DNS lookup,
   so rebinding can't swap one in). At most 3 redirects, each checked again.
   8 s per request and 30 s per site. 512 KB, image content types only, no
   SVG. Icons are re-encoded as a 128 px square PNG (`logo-image.ts`). Icons
   under 48 px, blank ones and single-colour placeholders are refused.
5. **Store and attach.** Each logo is saved once through the image store and
   put on every transaction of the merchant that has no image of its own.

Every merchant's result is kept in `merchant_logos`, "no logo" included, so a
merchant is looked up once. Temporary failures (no chat connection, site down,
not indexed yet at logo.dev) are retried with backoff, up to 5 times. A
merchant that found nothing before a logo.dev key was set is asked at logo.dev
once when there is one (`logo_dev_checked_at`).

## When it runs

- After an import or an assistant entry: about 15 s after the write commits,
  in the background. The write never waits for it.
- Every 15 minutes, for anything missed (entries written by the chat worker)
  or due for a retry. This also does the backfill: entries not looked at yet
  (`transactions.logo_checked_at` is null) are picked up 2000 at a time, with
  1 s between lookups and at most 40 lookups per pass. Running it again only
  does what isn't done.
- On demand: `POST /api/agent/merchant-logos/run` runs a pass for the caller
  and returns its counts. `GET /api/agent/merchant-logos` lists every merchant
  with its domain, where the logo came from, and why there isn't one.

`MERCHANT_LOGOS=off` turns the job off.

## Hand-set images and corrections

`transactions.image_source` says where an image came from:

| Value | Meaning |
| --- | --- |
| `auto` | The merchant's logo |
| `manual` | Set or cleared by hand (`PUT`/`DELETE …/:id/image`); never replaced |
| null | No image yet |

To correct a merchant, use `PUT /api/agent/transactions/:id/merchant-logo`
with `{ domain }`, `{ url }` or `{ base64 }`. It sets the logo of that
entry's merchant, for all of its entries with an automatic logo.
`DELETE` means no logo for this merchant: its automatic logos are removed and
it isn't looked up again. In the apps, both are under a transaction's Image:
"Use another website" and "No logo for this merchant".

## logo.dev free plan

The free (Community) plan includes $5 of API credits a month. A logo request
costs 2 credits per domain per 24 hours. 404s are free, so the plan covers
about 250 new domains a month. Fortuna asks once per domain.

Attribution is only required for commercial projects on the free plan.
Fortuna is personal, so the app shows no logo.dev link.
