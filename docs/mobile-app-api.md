# Mobile app: API handover

For the developer building the staff mobile app. The first version covers three things:
**sign-in, the dashboard and the list of cases**. Everything here is the same API the website
uses, so nothing extra has to be built on the server for these three features.

The full description of every endpoint is in Swagger (OpenAPI 3). You'll get it as a file
(`openapi.json`) to import into Postman, Swagger Editor or a code generator.

## Before you start

- **Test against a test server, never production.** Production holds real whistleblower
  reports. Every case you open is recorded in the audit log under your account. Ask for the
  test server's address and a test account. Production is `https://ethicspoint.moa.gov.et/api`
  and is only for the finished app.
- **HTTPS only.** The session cookie is marked `Secure` and is never sent over plain HTTP.
- **Times** are ISO 8601 in UTC (`2026-12-27T06:30:00.000Z`). **Days** (`YYYY-MM-DD`) are
  Addis Ababa calendar days, and so are the `from`/`to` filters.
- **Names** of categories and offices come in several languages:
  `{ "en": "...", "am": "..." | null, "om"?: ..., "ti"?: ... }`. Show `am` when the app is in
  Amharic and it isn't null; otherwise show `en`.

## 1. Sign-in

The API uses a **session cookie**, not bearer tokens. Use an HTTP client with a persistent
cookie jar (for example OkHttp with a `CookieJar`, `URLSession` with `HTTPCookieStorage`, or Dio
with `cookie_jar`).

| Cookie | Value                                   |
| ------ | --------------------------------------- |
| Name   | `cms_session`                           |
| Path   | `/api`                                  |
| Flags  | `HttpOnly`, `Secure`, `SameSite=Strict` |

**Every request that changes something** (`POST`, `PATCH`, `PUT`, `DELETE`) must also send the
header `x-cms-csrf: 1`, including sign-in itself. Without it the API answers
`403 CSRF_HEADER_MISSING`. Adding it to every request is simplest.

### Sign in

```http
POST /api/auth/login
Content-Type: application/json
x-cms-csrf: 1

{ "email": "name@moa.gov.et", "password": "..." }
```

`200 OK` sets the `cms_session` cookie and returns:

```json
{
  "user": {
    "id": "uuid",
    "email": "name@moa.gov.et",
    "fullName": "...",
    "role": "SENIOR_MANAGER",
    "permissions": ["VIEW_DASHBOARD", "READ_ALL_CASES"],
    "workUnitId": "uuid or null",
    "mustChangePassword": false
  },
  "sessionExpiresAt": "2026-12-27T18:30:00.000Z",
  "passwordMinLength": 12
}
```

| Answer                    | Meaning                                                                | What to show                    |
| ------------------------- | ---------------------------------------------------------------------- | ------------------------------- |
| `401 INVALID_CREDENTIALS` | Wrong email or password                                                | The `message` from the answer   |
| `429 ACCOUNT_LOCKED`      | Too many wrong passwords. `retryAt` says when to try again             | "Try again later" with the time |
| `400 VALIDATION_FAILED`   | A field is missing or malformed. `errors` lists the messages per field | The messages next to the fields |

Sign-in is limited to 10 tries a minute. 5 wrong passwords in a row lock the account for 15
minutes (both can differ per server).

### Who is signed in

`GET /api/auth/me` returns the same body as sign-in. Call it when the app starts: `200` means
the saved cookie is still good, `401 UNAUTHENTICATED` means show the sign-in screen.

### Temporary passwords

New accounts and administrator resets give a temporary password, and `user.mustChangePassword`
is `true`. Until it's changed, everything except `me`, `logout` and `change-password` answers
`403 PASSWORD_CHANGE_REQUIRED`, so send the person straight to a change-password screen:

```http
POST /api/auth/change-password
x-cms-csrf: 1

{ "currentPassword": "...", "newPassword": "..." }
```

The new password needs at least `passwordMinLength` characters. Weak ones come back as
`400 VALIDATION_FAILED` with the reason. Changing it signs out the person's other sessions.

### Forgot password (optional for version 1)

1. `POST /api/auth/forgot-password` with `{ "email": "..." }` always answers `202`, whether or
   not the account exists. If the account has a mobile number, a 6-digit code is sent by SMS.
2. `POST /api/auth/reset-password` with `{ "email", "code", "newPassword" }`. `204` means done;
   sign in with the new password. A wrong or expired code is `400 VALIDATION_FAILED` on `code`.

### Sign out

`POST /api/auth/logout` (with `x-cms-csrf: 1`) returns `204`. Clear the cookie jar as well.

### Session length

A session ends after **30 minutes without use** or **12 hours** at most (server defaults). Any
`401 UNAUTHENTICATED` means the session is over: clear the cookie jar and show sign-in. For
requests the app sends on its own, like a refresh timer, add the header
`x-cms-background: 1`. The API then checks the session without counting it as use, so an idle
phone still times out.

## 2. Dashboard

```http
GET /api/staff/dashboard?from=2026-12-01&to=2026-12-27
```

Only for accounts whose `permissions` include `VIEW_DASHBOARD`; others get `403 FORBIDDEN`.
Hide the tab when the permission is missing.

**Filters** (all optional; none means every report): `from`, `to` (`YYYY-MM-DD`, both
included), `workUnitId`, `tipTypeId`, `channel` (`WEB` or `SMS`), `kind` (`TIP` or `COMPLAINT`).

**The main figures in the answer:**

| Field                                              | Meaning                                                                                                                                     |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `totals.all`                                       | Reports received                                                                                                                            |
| `totals.open` / `totals.closed`                    | Still open / finished                                                                                                                       |
| `totals.overdue`                                   | Open and past the target date                                                                                                               |
| `totals.dueSoon`                                   | Open and due within 7 days                                                                                                                  |
| `totals.receivedToday`, `totals.receivedLast7Days` | Recent intake                                                                                                                               |
| `totals.anonymous`                                 | Sent without a name                                                                                                                         |
| `byStatus`, `byChannel`, `byPriority`              | Counts per value                                                                                                                            |
| `byTipType`                                        | Per category, with `name`. One report can have several categories, so these add up to more than `totals.all`. `categoryId: null` is "Other" |
| `byWorkUnit`                                       | Per office or department named in the report                                                                                                |
| `receivedPerDay`                                   | `{ date, count }` for the last 14 days, oldest first                                                                                        |
| `perMonth`                                         | `{ month: "YYYY-MM", received, closed }` for the last 6 months                                                                              |
| `generatedAt`                                      | When the figures were worked out                                                                                                            |

The website's dashboard opens the matching case list when a figure is tapped. To do the same,
pass the same filters to the case list below, for example the overdue tile →
`GET /api/staff/complaints?due=overdue`.

## 3. Cases

### The list

```http
GET /api/staff/complaints?page=1&pageSize=25
```

Newest first. The answer is one page:

```json
{ "items": [ ... ], "total": 240, "page": 1, "pageSize": 25 }
```

`pageSize` is 25 by default and at most 100. Load the next page as the person scrolls.

**Which cases come back is decided on the server.** Each account sees only what its role and
permissions allow. For example, a case officer sees only the cases assigned to them. Don't
filter for this in the app, and don't treat `total` as the number of cases in the system.

**Each item:**

| Field                            | Meaning                                                                               |
| -------------------------------- | ------------------------------------------------------------------------------------- |
| `id`                             | Case id, for the detail call                                                          |
| `referenceNumber`                | What people quote, e.g. `CMP-2026-00000123`                                           |
| `summary`                        | The start of the description, for the list                                            |
| `status`                         | See statuses below                                                                    |
| `receivedAt`                     | When it arrived                                                                       |
| `seen`                           | `false` until this person has opened the case. Show these as "New"                    |
| `kind`, `channel`, `isAnonymous` | `TIP` or `COMPLAINT`; `WEB` or `SMS`; sent without a name                             |
| `tipTypes`                       | Categories, each `{ id, name, isSensitive }`. `otherTipType` is free text for "Other" |
| `workUnit`                       | Where it happened (may be null). `responsibleUnit` is the unit handling it            |
| `assignee`                       | `{ id, name }` or null                                                                |
| `priority`                       | `CRITICAL`, `HIGH`, `MEDIUM`, `LOW`, or null before registration                      |
| `dueAt`, `overdue`               | Target date, and whether it has passed while still open                               |
| `escalatedAt`                    | Set when an overdue case was escalated                                                |

**Filters** (all optional, can be combined):

| Parameter                                      | Values                                                     |
| ---------------------------------------------- | ---------------------------------------------------------- |
| `q`                                            | Search: reference number, words in the description, names  |
| `status`                                       | One status                                                 |
| `flag`                                         | `unseen` (not opened by me yet), `awaiting_info`, `appeal` |
| `due`                                          | `overdue`, `soon` (within 7 days), `today`                 |
| `priority`                                     | `CRITICAL`, `HIGH`, `MEDIUM`, `LOW`                        |
| `from`, `to`                                   | Received between these days (`YYYY-MM-DD`)                 |
| `tipTypeId`, `workUnitId`, `responsibleUnitId` | Ids from the dashboard or the lists                        |
| `channel`, `kind`                              | As on the dashboard                                        |
| `assignee`                                     | `me` or `none`                                             |

For a "New" badge, use `GET /api/staff/complaints?flag=unseen&pageSize=1` and read `total`.

**Statuses:** `SUBMITTED` (new, not yet registered), `REGISTERED`, `UNDER_REVIEW`, `ASSIGNED`,
`UNDER_INVESTIGATION`, `AWAITING_INFORMATION`, `RESOLUTION_PROPOSED`, `AWAITING_DECISION`,
`DECISION_MADE`, `ESCALATED`, `REOPENED`, `APPEALED` (still open), and `RESOLVED`, `CLOSED`,
`REJECTED`, `WITHDRAWN`, `DUPLICATE`, `REFERRED` (finished). Use the website's wording for each
label; the English and Amharic labels are in `frontend/src/i18n/locales/` under `status`.

### One case

`GET /api/staff/complaints/{id}` returns the full case with its history. **Every call is recorded
in the audit log as a view and marks the case as seen**, so call it only when the person opens
the case, never to prefetch. The reporter's name and contact details are left out for accounts
without permission to see them.

## Errors

Errors are JSON with a stable `code` and a `message` written to show people:

```json
{ "code": "UNAUTHENTICATED", "message": "Sign in to continue." }
```

| Status | `code`                     | What the app should do                                 |
| ------ | -------------------------- | ------------------------------------------------------ |
| 400    | `VALIDATION_FAILED`        | Show `errors[field]` next to each field                |
| 401    | `UNAUTHENTICATED`          | Session over: clear cookies, show sign-in              |
| 403    | `PASSWORD_CHANGE_REQUIRED` | Show change password                                   |
| 403    | `FORBIDDEN`                | Hide or disable that feature for this account          |
| 403    | `CSRF_HEADER_MISSING`      | A bug: the `x-cms-csrf: 1` header is missing           |
| 404    | `COMPLAINT_NOT_FOUND`      | The case doesn't exist, or this account may not see it |
| 429    | `ACCOUNT_LOCKED` or none   | Too many tries: wait (`retryAt` when given)            |

Switch on `code`, not on `message`; messages can change.

## Data protection

These are whistleblowing reports. A lost or shared phone must not expose them.

- **Don't store case content on the device.** No offline copy and no caching of case lists or
  details to disk; keep them in memory only. Clear everything on sign-out and on
  `401 UNAUTHENTICATED`.
- **Store the session cookie securely** (Android Keystore / EncryptedSharedPreferences, iOS
  Keychain), never in plain preferences or files.
- **Hide content from the app switcher**: Android `FLAG_SECURE` on case screens; on iOS, cover
  the screen when the app goes to the background.
- **No case content in push notifications, logs or crash reports.** A notification can say
  "You have new tips", never what a tip says.
- **Ask the person to unlock the app** (biometric or device PIN) when it comes back after a while
  in the background.
- **Don't add analytics or third-party SDKs** that can see screens or network traffic.

## Not covered by version 1

Case actions (assign, decide, notes), downloading evidence files, reports and the public
tip-reporting endpoints (`/api/public/...`) are all in Swagger, but aren't part of this first
version. Ask before building on them, since some need extra rules, for example the audit log for
evidence downloads.

## Contacts

Ask the project team for the test server address, test accounts and the `openapi.json` file.
Report anything in the API that's unclear or seems wrong to the project team rather than
working around it.
