# Al-Ahad Enterprise: build spec

Business software for a khajur (dates) brand in India. One owner, a few staff, a counter PC and phones.
`shared/types.ts` is the API contract. Do not change it without saying so in your final report.

## Architecture

- Node >= 22.18 runs TypeScript directly (type stripping): erasable syntax only, relative imports end in `.ts`. ESM.
- `server/` Hono on @hono/node-server. `web/` React 19 + Vite SPA, built to `dist/`, served by the same server in production.
- `shared/` contract, money and GST maths, GST state list, formatting. Used by both sides, so the bill preview equals the saved bill.
- Database is PostgreSQL SQL everywhere. `DATABASE_URL` set: cloud Postgres through `pg` (Neon, Supabase, RDS). Not set: embedded
  Postgres (PGlite) in `DATA_DIR` (default `./data`). One thin `Db` interface with `query` and `transaction`; same migrations, same SQL.
- Config comes from env, with `.env` loaded if it exists: PORT 4100, HOST 127.0.0.1, DATABASE_URL, DATABASE_CA_FILE, DATA_DIR,
  BACKUP_DIR (default ./backups), PUBLIC_URL, SETUP_TOKEN.

## Money rules (get these exactly right)

- Integers only. qty is in thousandths; amount = round-half-up(qty * price / 1000). Never use floats for stored money.
- Units other than kg must be whole numbers (multiples of 1000).
- Line: gross = qty x price, minus the line discount. The bill discount is then spread over lines in proportion to their
  discounted value using largest remainder, so the parts add up exactly. A discount can never exceed what it applies to.
- GST is worked out per line on the discounted value. pricesIncludeGst: taxable = round(value * 10000 / (10000 + rate)), tax = value - taxable.
  Otherwise tax = round(value * rate / 10000).
- Same state: CGST always equals SGST (`shared/calc.ts` settles the odd paisa). Different state (customer stateCode differs from the business): all IGST.
  A customer with no state code, and any walk-in, counts as same state.
- Business gstin empty: tax is zero on every line whatever the product rate, and prices are taken as they are.
- roundToRupee: total rounds half up to the nearest rupee, the difference is roundOff (may be negative).
- Revenue is taxable value plus roundOff, on active invoices, by invoice date. Profit uses the actual cost of the batches sold.

## Stock rules

- Saving an invoice deducts stock in the same transaction. FEFO: unexpired batches by expiry (nulls last), then receivedOn, then id.
  An explicit batchId uses only that batch, and an expired batch cannot be sold. Expiry on the invoice date is still sellable; the day after is not.
- Lock batches in a stable order with SELECT ... FOR UPDATE. qty_remaining has a CHECK >= 0. Short stock returns 409 `insufficient_stock`
  naming the product and what is available. Two lines for one product share the same pool.
- Every change writes a stock_movements row; the sum of a batch's movements always equals qty_remaining.
- Cancelling restores stock to the same batches, marks the invoice cancelled (never deleted, number never reused), and when money was
  paid records a refund (direction 'out') in the chosen mode. Owner only.

## Billing and payments

- Numbers are gapless per financial year (April to March): `AAE/26-27/0001`, from a counter row locked in the transaction. At most 16 characters.
  Receipts: `RCP/26-27/0001`.
- Paid amounts may not exceed the total. Any balance needs a saved customer (credit). Walk-in bills are paid in full.
- Collections pay the oldest dues first (opening balance, then invoices by date) unless one invoice is picked. Never more than is owed.
- Voiding a mistaken payment (owner) reopens the balance. invoice.paid is always the sum of live allocations.
- Invoice creation and payments are idempotent on idempotencyKey (unique in the database).
- Product name, HSN, rate and customer details are copied onto the invoice, so later edits never change old bills.

## API (JSON under /api; errors use ApiError with a sentence a shopkeeper understands)

| Method and path | Body or query -> result |
|---|---|
| GET /session | -> Session |
| POST /setup, /login | SetupInput, LoginInput -> Session |
| POST /logout | -> {ok} |
| POST /password | {current, next} -> {ok}; signs out other sessions |
| GET, POST /users; PATCH /users/:id | owner. User[], UserInput -> User, UserPatch -> User. The last active owner cannot be removed |
| GET, PUT /settings | Business (PUT is owner) |
| GET /products?q=&archived= ; POST /products | Product[], ProductInput -> Product |
| GET, PUT /products/:id ; POST /products/:id/archive {archived} | ProductDetail, Product, Product |
| POST /products/:id/batches ; POST /products/:id/adjust | BatchInput, AdjustInput -> ProductDetail (adjust is owner) |
| GET /customers?q=&archived= ; POST /customers ; GET, PUT /customers/:id ; POST /customers/:id/archive | Customer[], Customer, CustomerDetail, Customer |
| GET /customers/:id/share | -> Share (polite payment reminder listing open bills, with a UPI link when set) |
| GET /invoices?q=&from=&to=&status=all,paid,partial,unpaid,cancelled&limit=&offset= | -> {items: InvoiceSummary[], total: number} |
| POST /invoices ; GET /invoices/:id ; POST /invoices/:id/cancel | InvoiceInput, CancelInput -> Invoice |
| GET /invoices/:id/pdf?format=a4,receipt&download=1 | PDF |
| GET /invoices/:id/share | -> Share |
| GET /payments?from=&to=&mode= ; POST /payments ; POST /payments/:id/void | Payment[], PaymentInput -> Payment |
| GET /payments/:id/pdf ; GET /payments/:id/share | receipt PDF, Share |
| GET /dues | -> Dues |
| GET /expenses?from=&to=&category= ; POST /expenses ; PUT, DELETE /expenses/:id | Expense |
| GET /dashboard?from=&to= | -> Dashboard (prev = the same length just before; day buckets up to 92 days, else month) |
| GET /daybook?from=&to= | -> DayBook, newest first |
| GET /reports?from=&to= | owner -> ProfitLoss |
| GET /export/:type?from=&to= | owner -> CSV, UTF-8 with BOM, rupees with 2 decimals, cells guarded against formula injection |
| GET /upi-qr?amount=&note= | SVG QR of a upi://pay link; 404 when no UPI ID is set |
| GET /backups ; POST /backups | owner -> BackupStatus |
| GET /backups/:name/download ; POST /backups/import (raw file body) ; POST /backups/:name/restore {password} | owner |
| GET /health | {ok, db} |
| GET /i/:token (outside /api) | public A4 PDF for one invoice by unguessable 128-bit token; noindex, no-store |

Staff can bill, take payments, add stock, customers and expenses. Staff never receive cost, profit, stock value or reports: enforce it
on the server by nulling those fields, not only by hiding them in the UI.

## Security

- Passwords: node:crypto scrypt with a per-user salt, minimum 8 characters, timing-safe compare, equal work for unknown usernames.
- Sessions: 256-bit random token, only its SHA-256 is stored, 30-day sliding expiry. Cookie HttpOnly, SameSite=Strict, Path=/, Secure when https.
- Mutations require a same-origin Origin header and application/json (backup import: application/gzip). Login is rate limited per username and per address.
- Setup works once, only while no user exists. With a PUBLIC_URL that is not localhost it needs SETUP_TOKEN; otherwise only a direct loopback connection may do it.
- zod-validate every input, parameterise every query, cap body sizes, set CSP, nosniff, frame-ancestors none, no-referrer. Never log secrets or bodies.

## Backups

- One gzip JSON file per backup: format version, createdAt, every table except sessions, row counts and a SHA-256 of the content.
  Taken inside one REPEATABLE READ transaction, written to a temp name, then renamed.
- Automatic: at start if the last one is older than 24 hours, then every 24 hours. Keep the newest 30 automatic ones; never auto-delete others.
- Restore: owner's password, verify checksum and version first, take a `before-restore` backup, then replace everything in one transaction. All or nothing.
- Works between embedded and cloud databases, which is also how a shop moves to the cloud. Names from the client must match a strict pattern (no paths).
- The embedded database gets a lock file with the process id, so two servers never open the same folder. A stale lock is recovered.

## PDFs (pdfkit)

- Full Inter TTF from @expo-google-fonts/inter so the rupee sign prints; runs of Devanagari use Noto Sans Devanagari.
- A4: ivory-white page, charcoal text, one thin muted gold rule. "Tax Invoice" when GST registered, else "Invoice". Seller and buyer with GSTIN and
  place of supply, HSN, quantity, rate, discount, taxable, GST split, HSN-wise tax summary, total in words (Indian system), paid and balance,
  UPI QR for the balance when set, bank details, note, signature line. Long bills paginate with a repeated header. Cancelled bills are clearly marked.
- Receipt: 80 mm wide, height fits the content. Payment receipts use the same style.

## WhatsApp

wa.me cannot attach a file. So the message carries the bill itself (number, date, items, total, paid, balance) plus the public PDF link when
PUBLIC_URL is a real https address. On phones the UI uses the native share sheet with the PDF file; on desktop it opens the chat and
downloads the PDF. Ten-digit Indian numbers get the 91 prefix.

## Interface

Feels like a native Apple business app: calm, quick, precise. Not a template dashboard.

**Tokens** (CSS variables; light, then dark; follows the system, with a System / Light / Dark setting and no flash on load)

| | light | dark |
|---|---|---|
| canvas | #F8F5EE | #161513 |
| surface | #FFFFFF | #1F1D1A |
| raised | #FFFFFF | #292622 |
| ink / secondary ink | #24211D / #6B645A | #F4EFE5 / #A8A093 |
| hairline | rgba(36,33,29,.10) | rgba(244,239,229,.10) |
| gold (fills, rules, focus) / gold text | #A9812F / #80601F | #B98F3A / #D4B06A |
| good / warn / danger text | #3F6B3A / #8F5A0A / #A63A2B | #8FBF87 / #E0AE5C / #E98A78 |
| chart 1-4 (fixed order, validated) | #A9812F #0088A0 #A5482F #6B63A8 | #B98F3A #1F96A6 #C8623F #8A7FD0 |

Primary buttons are charcoal with ivory text (inverted in dark). Gold is a sparing accent: selection, focus ring, chart, brand mark.
No gradients, no coloured icon tiles, no row of identical KPI cards, no decorative badges, no emoji, no em dashes in UI copy.

**Type.** `-apple-system, BlinkMacSystemFont, "Inter Variable", "Segoe UI Variable", sans-serif`. Tabular figures for all numbers. Large figures 600 weight with
-0.02em tracking; body 15px; secondary 13px. Hierarchy by size, weight and space. Rupees use en-IN grouping (₹1,24,500); show paise only when non-zero.

**Layout.** Desktop: 232px translucent sidebar (Dashboard, Sales, Inventory, Customers, Payments, Expenses, Reports, then Settings at the foot), content up to 1160px.
Phone: large title, translucent bottom tab bar (Dashboard, Sales, a central New sale, Inventory, More), safe-area insets, 44px targets, 16px inputs so iOS does not zoom.
Radii 10 / 14 / 20. Grouped lists with inset hairlines, as in iOS Settings. Tables on desktop become two-line rows on phones. Nothing scrolls sideways at 360px.

**Motion.** Press feedback on pointer-down (scale .98, 100ms). Sheets spring in without bounce (0.35s) and leave the same way; on phones a sheet is dragged down to
dismiss, tracks 1:1 and uses release velocity. No motion on page load beyond a 150ms fade. Reduced motion: cross-fades. Reduced transparency: solid surfaces.

**Screens**
- Sign in and first-run setup: quiet, centred, brand mark (a simple drawn date fruit) and name.
- Dashboard: period control (Today, 7 days, 30 days, This FY (from 1 April), Custom). One large revenue figure with its change, above a full-width revenue and net profit chart. Under it a single
  hairline-divided strip: net profit, sales, collected, outstanding. Then Needs attention (low stock, expiring, overdue) beside Top varieties, then Recent sales.
- New sale (the most used screen, also the `N` key): search and pick varieties with keyboard, quantity and price editable in place, live stock hint, line and bill discount,
  customer picker with inline add, payment split (Cash, UPI with QR, Bank, On credit) with "Paid in full" as the default. Totals always visible. After saving: a calm confirmation with
  Send on WhatsApp, Print, Download PDF, New sale. The draft survives a refresh.
- Sales: search, status filter, list, invoice page with print, PDF, receipt, WhatsApp, take payment, cancel.
- Inventory: varieties with stock, price, nearest expiry; low and expiring filters; a product page with batches and history; add stock, adjust, edit, archive.
- Customers: list with dues; profile with purchase history, payments, take payment, WhatsApp reminder, edit.
- Payments: total due with ageing, who owes what, collections list with mode filter, receipts. Expenses: list and entry, plus the day book.
- Reports: profit and loss as a readable statement, GST summary, varieties, customers, CSV downloads, print.
- Settings: business and GST, invoices and UPI, team, backups (status, back up now, download, import, restore), appearance, password, sign out.

**States.** Every list has loading, empty (says what to do, with the button for it) and error (with retry). Empty shops never show fake numbers. Buttons show progress and cannot double-submit.
Errors say what happened and how to fix it, next to the field. Destructive actions confirm once and name the thing. Success is a short toast.

**Charts.** Hand-built SVG. 2px lines, area at 10%, hairline solid grid, 4px rounded data ends, one axis, crosshair with tooltip, legend for two series, and a table view toggle.
Net profit can be negative: show the zero line.

**Accessibility.** Real labels, semantic elements, visible focus, focus trapped in and returned from sheets, Escape closes, status never by colour alone, AA contrast.
