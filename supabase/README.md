# Turning on multi-device sharing

Until you do this, the app works exactly as before: everything stays on one
phone, and the Share screen explains that sharing is not set up. Nothing here
is needed to keep using streepje on its own.

You need to do this once. Steps 1-3 are things only you can do -- they involve
creating an account, which I can't do on your behalf.

## 1. Create the project

1. Go to https://supabase.com and sign up (free tier is plenty -- this app
   stores a few kilobytes per event).
2. Create a new project. Pick the region closest to you (Frankfurt or London
   for the Netherlands). Save the database password somewhere safe; you will
   not need it for this app, but you cannot recover it later.
3. Wait for the project to finish provisioning, about two minutes.

## 2. Allow anonymous sign-in

Each phone signs itself in silently so the database can tell devices apart.
Nobody types a password, and no email is collected.

- Go to **Authentication -> Sign In / Providers**
- Turn on **Anonymous sign-ins** and save

## 3. Create the tables

- Go to **SQL Editor -> New query**
- Paste the entire contents of `schema.sql` (next to this file) and press **Run**
- It should finish with "Success. No rows returned"

## 4. Point the app at your project

Supabase replaced the old anon/service_role keys with **publishable** and
**secret** keys. Use the publishable one.

- Go to **Settings -> API Keys**, tab **Publishable and secret API keys**
  (press **Create new API keys** if the project has none yet)
- Copy the key starting `sb_publishable_`
- The **Project URL** is on **Settings -> Data API**. Use the bare URL, with no
  `/rest/v1/` on the end
- In the project root (next to `package.json`), create a file called `.env`:

```
EXPO_PUBLIC_SUPABASE_URL=https://yourproject.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=eyJhbGciOi...
```

- Stop the dev server and start it again. Environment variables are read at
  startup, so a reload is not enough.

`.env` is listed in `.gitignore` and will not be committed.

### Later migrations

`schema.sql` does not contain everything. After it, run in order the numbered
files that came later, starting with `018-rondjes.sql` and `019-group-roster.sql`.
`022-groep-beheer.sql` lets a group admin delete lists of the group and appoint
other group admins. Its test is `node supabase/test/groep-beheer.mjs`.
`023-lijst-afsluiten.sql` lets a season tab be closed, and makes reopening any
list go through `reopen_session`. Run it before the app that closes lists reaches
the phones. Its test is `node supabase/test/lijst-afsluiten.mjs`.
`024-web-beheer.sql` is the database side of the web page for the treasurer (`web/`):
a group admin links an e-mail address, and that address reads the lists of the group
through the `web_*` functions, never through the tables, and never sees a join code.
Run it after 022 and 023, before the app with "Beheer op het web" reaches the phones.
Its test is `node supabase/test/web-beheer.mjs`; `cd web && npm test` proves the page reads
a list correctly through those functions.
`025-web-stempel.sql` adds `web_session_stamp`: a tiny value that changes when anything in a list
changes, so the web page can check every half minute whether to reload. Run it after 024.
Without it the page still works, it just does not refresh by itself.
`027-web-schrijven.sql` lets a web user with right 2 change the menu and prices of a list and rename,
remove and restore people, through `web_edit_menu_item`, `web_add_menu_item` and `web_edit_person`.
It replaces `guard_menu` and `guard_people` (the 026 versions) with the same code plus one exception
that only those functions can switch on. Run it after 026. Its test is
`node supabase/test/web-schrijven.mjs`; `EXTRA_MIGRATIONS=024-web-beheer.sql,027-web-schrijven.sql
node supabase/test/geen-overschrijven.mjs` proves the 026 behaviour is unchanged with 027 on top.
`029-web-lijst-zonder-groep.sql` fixes a hole in 024: for a list without a group `web_session_level`
returned NULL instead of 0, so the `web_*` functions did not refuse. Run it as soon as possible after 024
(it is independent of 028). Its test is `node supabase/test/web-geen-groep.mjs`.
`028-web-fase3.sql` is right 3 for the web page: record or reverse a payment (`web_add_payment`, an
amount added to what was paid, with a unique number per request so a retry is not counted twice), close and
reopen a list (`web_set_closed`), and manage the group roster (`web_roster*`, `web_section_*`). It replaces
Every change of `paid_cents`, from the web or a phone, also goes into `payment_log` (nobody reads or writes
it directly; the page reads it with `web_payment_log`). It replaces
`guard_session` (the 023 version) with the same code plus the same kind of exception as 027. Run it after
027. Its test is `node supabase/test/web-fase3.mjs`; `EXTRA_MIGRATIONS=...,028-web-fase3.sql` on
`lijst-afsluiten.mjs` and `geen-overschrijven.mjs` proves the phone behaviour is unchanged.
`026-geen-overschrijven.sql` merges edits to people and the menu per field, so a
phone with an old copy can no longer undo a payment made on another phone. Run it
before the app that sends `base` reaches the phones: without the column, that app
cannot save any edit to people or the menu. Its test is
`node supabase/test/geen-overschrijven.mjs`.
`031-voorraad.sql` is the stock of a group next to the turfs: products (each tied to a column of the
treasurer) and rows that are only ever added (a count, stock in, stock out with a reason, or striking out an
earlier row). `stock_overview` counts the turfs of every list of the group per column between two counts.
A group admin, and right 2 or 3 on the web page, may write; right 1 may read; nobody else gets anything, and
the tables have no policy at all. Run it after 024 and 029. Its test is `node supabase/test/voorraad.mjs`;
`cd web && npm test` runs the web page's side of it.

`032-lid-weghalen.sql` lets a group admin remove another phone from the group with
`remove_group_member`, for example the old account of a phone that signed in anew. It also drops
that phone's own sign-ins to lists of the group, except on lists it is an admin of, so no list is
left without an admin. Run it after 022; until then the app says the server cannot remove phones
yet. Its test is `node supabase/test/lid-weghalen.mjs`.

To check for group admins who left the group before 022 (they kept write access
to the member list), paste this read-only query:

```sql
select a.group_id, a.user_id from public.group_admins a
where not exists (select 1 from public.group_members m
                  where m.group_id = a.group_id and m.user_id = a.user_id);
```

## Using it

The group is the basis. The first phone opens the app and picks **Groep maken**;
the others pick **Meedoen met een groepscode** and scan the QR shown on the
first phone under **Beheer -> Groep -> QR tonen** (or type the code). From then
on every list of the group appears on every phone, and every new list goes into
the group by itself. A list made on a phone without a connection goes in as soon
as there is one.

Sharing one list with its own code no longer exists in the app. Lists that were
shared that way keep working; under **Beheer -> Groep** their admin phone can
put them in the group.

## What to know

**The publishable key is not a secret.** It ships inside the app, and it is
meant to. What protects your data is the row-level security in `schema.sql`: a
device can only read a session it has actually joined, and joining requires the
code. Never put a `sb_secret_` key (or the old `service_role` key) in the app --
those bypass every policy and would give anyone who extracted them full access
to the database.

**Orders can never overwrite each other.** Every tap is a separate row, so two
phones logging at the same moment both succeed. Entries can only be inserted,
never edited or deleted, so an order cannot silently disappear.

**Names, prices and payments are merged per field (026).** A phone sends only
the rows it changed, together with the server state it started from. What it did
not change stays as the server has it, and payments add up: two phones that both
took money while offline both count. If two phones change the same field, the
last one wins. An app from before 026 sends no base; then a payment only changes
if it is newer, and a removed person stays removed.

**Offline is normal, not an error.** A phone that loses signal keeps logging;
the orders queue on the device and are sent when the connection returns. The
Share screen shows how many are waiting.

**Deleting an event only deletes it from that phone.** The shared copy stays in
Supabase. To remove it there, delete the row from the `sessions` table -- the
rest cascades.

## Cost

The free tier covers this use easily. Supabase pauses free projects after a
week with no activity; opening the app wakes it, which takes a few seconds.
If you plan to use it for a real event after a quiet period, open it once
beforehand rather than at the bar.
