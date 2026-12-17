# Moony cloud in the app, part 2: plans and payments — design

Date: 2026-12-12. Status: **built; the decisions not marked (owner) await his ruling** (the open
questions were at the end of the plan, deleted when the work merged; it stays readable in git history). Builds on part 1
(`docs/specs/2026-12-11-cloud-flows-part-1-design.md` with its "As built", ADR 0040).

Part 1 let people use Moony cloud with given accounts and vouchers. Part 2 lets a person **buy and
manage a plan from the desktop app**, and lets **every device show the paid states**. Decisions the
owner made are marked **(owner)**.

## 1. What part 2 covers

- **A. The wire client** for the plan list, the payment page (checkout), the subscription page
  (portal), the whole `billing` object and the `checkout` feature of `GET /v1/server`. The old
  checkout pieces (written for another body and another payment provider) are reworked, not kept
  beside the new ones.
- **B. Desktop setup with a plan step and a payment step**: `server → plan → pay → kit → device`.
- **C. The subscription row and its notices on the desktop** for every state: trial, active,
  payment failed, cancelled and running out, ended; actions "Změnit tarif…", "Spravovat…",
  "Obnovit…", "Předplatit…".
- **D. The change-plan dialog**, which knows the current usage and continues on the subscription
  page.
- **E. Buying later and renewing** from the sync screen.
- **F. The storage card** near or at the limit offers a larger plan where one exists.
- **G. Leaving**: deleting a paid account says that the subscription ends with it and that the
  paid period is not refunded.
- **H. The phone** shows every paid state as a fact, with no price, no action that buys, manages
  or changes a plan, no link and no hint of where to buy. It never asks for plans or pages.
- **I.** Ten languages, ADR 0041, the privacy text for payments, CHANGELOG, `docs/DEPRECATED.md`.

Not in part 2: the website, purchases inside the phone apps, a new system notification, a change
of the top bar, turning `HOSTED_RELEASED` on.

## 2. Decisions

1. **Branch and flag (owner).** The work stays on its branch; `feature::HOSTED_RELEASED` stays
   off. Nothing here turns it on.
2. **When buying is offered:** only on the desktop, only with the hosted flag on, and only
   when Moony cloud's `GET /v1/server` lists the feature `checkout` (the service lists it only when
   its payments are configured). The same three conditions gate managing and changing a plan.
   Without them the app behaves exactly as part 1 (voucher, connection code), and every paid
   state an account has is still shown.
3. **The app holds no price, no size and no trial length (owner).** All three come from
   `GET /v1/plans`; money is formatted with `Intl.NumberFormat` in the person's language from the
   amount in the currency's minor unit. Plan labels stay in the app (part 1); a plan id the app
   does not know is shown by its id and can be bought when the server lists it, because the server
   is the price list. Plans are read on demand when a screen needs them, never in sync rounds.
4. **The free period is promised carefully.** The plan step says "the first N days are
   free" only for a brand-new account or one whose `billing.source` is `none`, and only when the
   chosen plan's `trialDays` is above 0. Otherwise it says nothing about a free period; the payment
   page states the real terms (the service may turn the rest of a running gift into a free period;
   the app does not compute that).
5. **The payment page is checked before it opens (owner; the subdomain rule and the debug
   origin are the build's).** Rust opens a checkout or subscription
   address only when it is `https` on the default port, without user info, and its host is the
   payment provider's domain or a subdomain of it (one constant in code). A debug build accepts one
   more origin from `MOONY_HOSTED_PAY_ORIGIN`, so a development stack can serve a stand-in page on
   `http://127.0.0.1:<port>`; release builds never read it. The address never reaches the web view:
   Rust checks it and hands it to the system browser itself.
6. **No provider name in the interface.** Strings say "payment page" / "platební
   stránka". The provider is named only in `PRIVACY.md`, ADR 0041 and a code constant. No price,
   cost, margin or tax note appears in any committed file; tests use neutral made-up amounts.
7. **Waiting for the payment.** While the wait shows, the app asks for the account's access
   every 4 seconds, for at most 15 minutes, then stops and offers "Zkontrolovat znovu". The text
   never promises seconds: the service may need a few minutes when its notification from the
   provider was missed. The wait ends when `billing.source` is paid and the state runs (`trialing`,
   `active`, `past_due` or `canceling`); a gift that was already running never ends it. Closing the
   wait loses nothing: the account is kept (part 1's kept or half-set-up account), and opening the
   payment page again asks the server for a new address.
8. **Errors** say what happened: payments unavailable (`503 unavailable`, `502 bad_gateway`), the
   account already has a plan (`409 already_subscribed`), nothing to manage
   (`409 no_subscription`), too many tries (`429`), the account is gone (`404 account_not_found`,
   part 1's handling), offline, an unknown plan (`400 invalid_plan`), and a refused payment
   address (its own text and a warning in the log without the address). After a checkout or
   subscription error the access is read again.
9. **The phone (owner)** states `past_due`, `canceling` and the rest as facts with their dates and
   offers nothing. Reason: the stores accept a free companion app of a paid web service only when
   nothing is bought in it and nothing calls to buy outside it.
10. **No new system notification.** `past_due` and `canceling` are known only from the
    on-demand read, so they are notices on the sync screen. Part 1's two notifications stay.
11. **Each fact once (part 1 ruling H11).** While a notice states a date, the row leaves it out.
    The one hook that words the access (`useAccessText`) is extended; neither shell forks it.
12. **Days are UTC days** (part 1 ruling H1): the trial end, the renewal, the last retry, the end
    and the deletion.
13. **No migration.** Nothing new is stored: the account, its address and the kept account are part
    1's; the wait lives in the dialog.

## 3. The wire contract of part 2

Every route below is Moony cloud's, at its address, with the header `Moony-Account`. Times are unix
seconds, sizes bytes, amounts integers in the currency's minor unit, every error
`{"error":"<code>"}`. Fields and features the app does not know are ignored.

- **`GET /v1/server`**: `features` contains `"checkout"` while payments are configured.
- **`GET /v1/plans`** (no account header) → `[{"id","bytes","monthly","yearly","currency","trialDays"}]`.
  `trialDays` absent or `0`: no free period. The app keeps an entry only when `id` is 1–32
  characters of `a–z 0–9 _ -`, `bytes` is above 0, both amounts are non-negative integers,
  `currency` is three capital letters and `trialDays` (when present) is 0–366; at most 16 entries.
  `429 rate_limited`.
- **`GET /v1/accounts/me` → `billing`** is now read whole:
  `{"source","plan","interval","state","renewsAt","endsAt","retryUntil","deletesAt"}`. `source`:
  `none`, `gift`, anything else paid. `state`: `none`, `trialing`, `active`, `past_due`,
  `canceling`, `ended` (anything else makes the billing unreadable, as in part 1). `interval`:
  `monthly`, `yearly` or `null` (a gift; an unknown value reads as `null`). `renewsAt`: the next
  charge (the trial's end while trialing). `retryUntil`: the last payment retry (`past_due`).
  `endsAt`: the end (`canceling`, `ended`, a gift with an end). `deletesAt`: the day the copy is
  deleted (`ended`).
- **`POST /v1/accounts/me/checkout`** `{"plan","interval"}` → `200 {"url"}`. Errors:
  `400 invalid_plan`, `409 already_subscribed` (a running subscription, and a gift without an end,
  which cannot buy), `404 account_not_found`, `429 rate_limited`, `502 bad_gateway`,
  `503 unavailable`. A new request expires the account's earlier unpaid page.
- **`POST /v1/accounts/me/portal`** `{"flow":"manage"|"change_plan"}` → `200 {"url"}`. Errors:
  `409 no_subscription` (never paid, or no running subscription for `change_plan`),
  `404 account_not_found`, `429 rate_limited`, `502 bad_gateway`, `503 unavailable`. The
  `change_plan` page offers the plans itself; the request names no target plan.
- **Deleting the account** (`DELETE /v1/accounts/me`, part 1) cancels a running subscription at
  once, without a refund.

## 4. How the app reads it

- **Plans and the offer**: one command asks `GET /v1/server` and, when `checkout` is listed,
  `GET /v1/plans`; it answers `{checkout, plans}` (`checkout` false and no plans otherwise, also
  when no entry survives the checks). It refuses on the phone and with the hosted flag off.
- **Checkout**: the account this profile knows (stored or kept); with none and sync off, a new
  account is created and stored for setup first (as part 1's voucher does), so a second attempt
  reuses it. With sync on at an own server: refused. The address is checked (decision 5) and
  opened by Rust; the web view learns only that it opened.
- **Portal**: only for the account this profile syncs with; checked and opened the same way.
- **The wait** re-reads `sync_hosted_access` every 4 s. In setup, once the payment counts, setup
  continues with part 1's `sync_hosted_setup` (no voucher): it stores a kept account, checks that
  the account may write and has no profile yet. "Access is still being set up" (the service writes
  the access to the sync server within a minute) keeps the wait going.
- **"Renew…"** means the subscription page for `canceling` (undo the cancellation) and a new
  checkout for an ended paid subscription.

## 5. What a person sees

**Desktop setup (flag on, `checkout` listed).** The Moony cloud card leads to the plan step; under
it "Mám poukaz" and "Mám připojovací kód" keep part 1's ways in, and "Raději vybrat tarif" brings
the plan step back. A kept or half-set-up account without access goes from "continue" to the plan
step instead of an error. **Plan step:** "Měsíčně / Ročně", one card per plan (name, size, price
per month or year; a plan the data do not fit is disabled and says so), "Vaše data teď zabírají …"
(this device's database, documents and photos), the free period when decision 4 allows it, a line
that payment happens on the payment page (e-mail and card never reach Moony), a line that other
devices join without paying again, "Pokračovat k platbě". **Payment step:** "Dokončete platbu v
prohlížeči", the wait, "Otevřít platbu znovu", "Zpět na tarify"; after 15 minutes "Zkontrolovat
znovu". Then the Recovery Kit and the device name, unchanged. Without `checkout` the server step is
part 1's.

**Desktop sync screen.** The row stays "Moony cloud · plan · size" with one line:

| State | Line | Notice | Actions |
|---|---|---|---|
| Trial | Zkušební doba do … · Potom … měsíčně | — | Změnit tarif…, Spravovat… |
| Active | Obnoví se … · … měsíčně | — | Změnit tarif…, Spravovat… |
| Payment failed | Platba neprošla · Zkoušíme ji znovu do … | quiet, the retry date | Spravovat… (notice) |
| Cancelled | Zrušeno · Běží do … | quiet, the end and the deletion date | Obnovit… (notice, subscription page) |
| Ended | Skončilo … · deletion | red (part 1) | Obnovit… (new checkout), Uplatnit poukaz…, Vypnout synchronizaci |
| Gift with an end | Darováno do … (part 1) | ends soon (part 1) | Uplatnit poukaz…, Předplatit… |
| Gift without an end | Bez data konce (part 1) | — | Uplatnit poukaz… |
| No access | Zatím bez přístupu | — | Uplatnit poukaz…, Předplatit… |

The price is the desktop's only. "Spravovat…" opens the subscription page in the browser.
"Předplatit…" and "Obnovit…" (ended) open the plan choice as a dialog, then the same wait as setup;
when the payment counts the dialog closes and a sync round starts. **Change plan** shows the plans
of the current interval with sizes and prices, the current one marked, one the data do not fit
marked "too small", the rule (a larger plan applies at once, a smaller one from the next period and
only if the data fit), then "Pokračovat na platební stránce". **Storage card:** near or at the limit
a running paid account gets "Změnit tarif…" when a larger plan exists, else only the line to free
space; a gift keeps part 1's voucher line and gains "Předplatit…" where buying is possible.
**Leaving:** for a paid account, "turn off here" says the subscription keeps running, and the
delete row and its confirmation add that the subscription ends with the deletion and the paid
period is not refunded.

**Phone.** The same row line without the price, the same notices without actions, the same
sentences on the delete row. No plan, page, price or action that buys. Part 1's gate over
`src/mobile` grows to cover every payment piece.

## As built

What was decided during the build and differs from, or adds to, the text above. ADR 0041 is the
record that stands; where this document and the code disagree, the code wins.

- **The address that opens is the one that was checked.** `payments::checked_pay_page` refuses
  input with whitespace or control characters and returns the parser's own serialisation; the
  debug-only stand-in origin is honoured only for a loopback host (ruling U14).
- **Bad plan entries.** A plan entry whose size or amounts exceed JavaScript's largest safe
  integer is dropped like other bad entries.
- **More and fewer commands.** The sync command scan stands at 57 commands, 17 demo-gated: three
  commands were added (`sync_hosted_plans`, `sync_hosted_checkout`, `sync_hosted_portal`) and the
  old checkout command was removed.
- **The "ended" notice.** While the fresh access answer says the access runs, the stored end being
  past does not raise it; only a refused round does (ruling U16).
- **"Ends soon" is a gift's notice only;** the cancelled notice uses the server's deletion date.
- **Setup after a payment.** An answer other than "still being set up" is final for that wait
  (shown once, with "try again"; when the profile already exists, the join offer; ruling U15).
  The free period is promised only for a known new account or an account whose access was read and
  has no source; an account whose access could not be read gets no promise.
- **The buy dialog is gated when it opens, not while it is open** (`mayOpenBuyDialog`), so the
  payment's arrival closes it, starts a sync round and refreshes the storage figure. One rule
  (`canPayFor`) keeps both dialogs from buying a plan the data do not fit.
- **The wait** keeps asking while the window is in the background (ruling U18) and starts a fresh
  15 minutes when it starts again.
- **Each action once.** The access row leaves out what the visible notice offers
  (`accessRowActionsBesideNotice`); a cancelled plan without an end date offers "manage" on the row.
- **The plan choice** announces each card's size, price and, when disabled, its reason through
  `aria-describedby` on `ChoiceCard`.
- **The fake relay of the tests** refuses the payment routes while payments are off, as the
  service does.
- **The phone gate** over `src/mobile` checks direct imports; shared hooks import the price
  formatter themselves, and no phone screen shows a price.
- **The service announces `checkout` and sends `trialDays`;** both were "being added" when this
  design was written.
- **After a payment, the join offer leads.** When setup answers that the profile already exists,
  "Join" is the payment step's primary button; "open the payment page again" is not offered, so
  nobody is invited to pay twice (`payStepPrimary`).
- **A paid plan that already runs goes to the wait.** When "continue to payment" is refused
  because the account already has a plan, setup and the buy dialog read the access once; only a
  paid plan that already runs goes to the wait (it moves on at its first read). Any other case, a
  gift without an end or a failed read included, shows the refusal (`paymentStartOutcome`).
- **The wait reads once more when it runs out** (`finalReadDue`), so a person returning after
  throttled timers does not see "nothing arrived" for a payment that did.
- **The access is read when the window returns.** After a payment or subscription page was opened
  from this window, the next focus (or becoming visible) reads the access once; the global refetch
  on focus stays off (`markPaymentPageOpened`, `pageReturnStep`).
- **The buy dialog says when payments are off.** With no plans while it is open it shows the
  "payment is not available right now" line, as setup does.
- **The arrival message** ("Your subscription is active. Sync is running.") holds for a first
  charge and for a free period that just started.
- **The pay step shows only the final answer once it has one.** After the payment arrived and
  setup gave its final answer (for example "this account already has its profile: join it"), the
  sentence about the open payment page is gone and only that answer shows with its button (found
  in the live walk).
