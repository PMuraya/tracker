# The mutall application server, and the tracker as a PWA using it

## Context
**The server.** The user is setting up **one Node.js/Express server** on the remote machine (port 3000):
- It **never stops** once started.
- **Programmers can't access it directly;** they put code under the root folder `mutall_projects`.
- It's the general application server; push is one of its services.
- **App code is loaded on request.**
- **Calls** are `/<app>/<method>`, like the PHP `index.php`.
- **The server's own code** lives in `schema\v\server`.

**The tracker** becomes an installable PWA:
- **Installable on this PC first** (`http://localhost`); other devices follow once it's hosted with a trusted HTTPS certificate.
- **A friendly offline page.**
- **The closed app** shows a **dot** on its icon and one quiet notification when the tracker database changes. **The tracker triggers the push** after it saves, and the server sends it to **everyone except the sender**. (Sockets for the open app come later.)
- **Subscribing is done through a header button,** "Alert me to changes", and **needs sign-in**.
- **Subscriptions are stored in `mutall_users`,** in a new table, reached by the server directly with mysql2.

**Code organisation (the user's wish):** as few files as possible, with namespaces grouping related classes. **All tracker code lives in three files in `tracker\v\code`,** one per runtime, and **each one's main class is named `tracker`.** The file says where it runs; the class says what it is (e.g., `tracker_server.tracker`):
- **`tracker_client.ts`:** `class tracker extends view` (schema), the page. It's `tracker.ts` renamed; the class and its companions (tree, task, description) are unchanged.
- **`tracker_server.ts`:** `class tracker extends server` (`schema\v\server\server.ts`), Node.
- **`tracker_worker.ts`:** `class tracker extends service_worker`. The general `service_worker` class lives in this same file for now, and moves to schema later.

Why one name: there's no clash with the base classes, the rule is the same for every app (e.g., `clinic_server.clinic`), errors and logs name the app, and the page's class keeps its name.

**Agreed adjustments:**
1. **`nodejs` moves from `schema.ts` to `mutall.ts`** (beside its parent `mutall`), and `schema.ts` re-exports it. Why: `schema.ts` loads `io.ts` → `zone.ts`, browser-only code (e.g., `DOMPurify.addHook` runs on load), which would crash Node.
2. **The server's Express app, database pool and push keys are static** members of `server`, created once. Every app class extends `server` and must not create its own.
3. **`*_server.js` is blocked from the web** by `.htaccess`, since Apache serves the code folder.

**Precedents:**
- rapalla (`rapalla\v\code`): `server.ts` (Express + web-push), `sw.ts` + `tsconfig.sw.json`, `pwa.ts` `try_subscribe`, `ecosystem.config.cjs` (pm2);
- the PHP `schema\v\code\index.php`: a class/method call returning `{ok, result}`, called from `exec_php` in `mutall.ts` (the parametrized, type-checked version; `exec_php_nonparam` is only its untyped helper).

## 1. Schema changes (schema git repo)
- **`schema\v\code\mutall.ts`:** gains `class nodejs extends mutall`, moved from `schema.ts`. Check that `mutall.ts` loads in Node; its only import is `library.js`, which is to be verified as type-only.
- **`schema\v\code\schema.ts`:** `export {nodejs} from "./mutall.js"`, so existing imports keep working.
- **`schema\v\server\server.ts`** (new). Namespaces group the server's parts; `export class server extends nodejs`.
  - **Static, created once by `server.start()`:**
    - the Express app on `PORT` (3000) with JSON and CORS (allowed origins from settings; `http://localhost` for development);
    - the root folder (`mutall_projects`, three levels above);
    - the mysql2 pool, with credentials from `schema\v\server\config.json` (git-ignored, generated from `config.php` so no password is typed);
    - the VAPID keys in `vapid.json` (git-ignored, generated on first run).
  - **One route,** `POST /:app/:method`, with body `{margs:[...]}` and reply `{ok, result}`:
    1. **Check the names:** snake_case `app` and `method`, so nothing like `..` can reach outside the root; the method must be a public method (no constructor, no `_` names).
    2. **Load on request:** the file is `<root>/<app>/v/code/<app>_server.js`, and the server uses its exported class named after the app (e.g., `tracker_server.tracker`). If its modification time changed, import it afresh with `?v=<mtime>`. A broken new version keeps the previous one serving and reports the error. Instances are cached per version.
    3. **Call** `instance[method](...margs)`; errors become `{ok:false}`.
  - **Never stopping:** `uncaughtException` and `unhandledRejection` are logged; pm2 (`ecosystem.config.cjs`) is the backstop.
  - **Push methods inherited by every app class:**
    - `push_public_key()`;
    - `push_subscribe(app, user, subscription)`: an upsert on (application, endpoint); the app is looked up by `application.id`, e.g., `tracker` = 23;
    - `push_send(app, payload, except_endpoint?)`: deletes the subscriptions the push service reports gone (404/410).
  - **Schema's own calls**, e.g., `/schema/push_public_key`, are served by `schema\v\server\server.ts` itself as app `schema` (its own class methods), so pages need no extra file. There's no service worker in schema for now; the general `service_worker` class starts in `tracker_worker.ts`.
- **Also new in `schema\v\server`:** `.htaccess` (`Require all denied`, below), `package.json` (express, web-push, cors, mysql2, plus types), a Node `tsconfig.json`, `ecosystem.config.cjs` (pm2, PORT 3000), a README on adding `<app>\v\code\<app>_server.ts`, and `migrations\2026_11_24_push_subscription.sql`.
- **New table, `mutall_users.push_subscription`:**
  - columns: `push_subscription` PK auto; `user` FK→`user`; `application` FK→`application`; `endpoint` varchar(512); `p256dh` varchar(255); `auth` varchar(64); `created` datetime default current_timestamp;
  - unique (`application`, `endpoint`).

  It's separate from the existing `subscription` table (business subscriptions).
- **Blocking server files from the web** (Apache answers 403). Why: Apache serves everything under `D:\mutall_projects`, the server's root. Only the Node server needs these files, and it reads them from disk, not through Apache.
  - **`D:\mutall_projects\.htaccess`** (add): `<FilesMatch "_server\.(js|ts|js\.map)$"> Require all denied </FilesMatch>`. It covers every app's `<app>_server.*` files, now and later.
  - **`schema\v\server\.htaccess`** (new): `Require all denied`. It closes the whole folder, including `config.json` (database credentials), `vapid.json` (the push private key) and any file added later.
  - **README note:** a remote server must allow `.htaccess` (`AllowOverride`), or the same rules must go into its own configuration (e.g., nginx).

## 2. Tracker files (`tracker\v\code`, tracker git repo)
- **`tracker_client.ts`:** `tracker.ts` renamed; `class tracker extends view` keeps its name. `tracker.html` imports `./tracker_client.js`; nothing else changes name.
  - Gains `static app_server:string` (`http://localhost:3000` for development, the remote URL in production) and a helper for `POST <app_server>/<app>/<method>`.
  - Registers `./tracker_worker.js` (scope `/tracker/v/code/`); on load, clears the dot and notifications.
  - `subscribe()`, from the header button: sign-in first (`user.ts` `get_iuser_from_popup`) → permission → key → `pushManager.subscribe({userVisibleOnly:true, ...})` → `/schema/push_subscribe` `['tracker', iuser.user, subscription]`. The button hides when subscribed.
  - `notify_change()`: `/tracker/changed` with its own endpoint, after each successful assignment write (the editor's insert and update, list view saves, moves, the finish tick box, description saves). Visits are excluded; failures are logged, never blocking.
- **`tracker_server.ts`:** `export class tracker extends server`; `changed(sender?)` calls `this.push_send('tracker', {title:'Tracker', body:'Assignments have changed', tag:'tracker_changed', url:'/tracker/v/code/tracker.html'}, sender)`.
- **`tracker_worker.ts`:** a namespace with the general `service_worker` class, here for now:
  - install: cache `offline.html`;
  - activate: claim pages;
  - fetch: page navigations go to the network, falling back to offline;
  - push: `{title, body, tag, url}` → `setAppBadge()` (a dot) + `showNotification`, one per tag;
  - notificationclick: focus or open `url`.

  `export class tracker extends service_worker` holds the tracker's choices (offline page, icon). The file ends with `new tracker(self)`.
- **Compile settings:**
  - `tsconfig.json`: the page (DOM); excludes `tracker_server.ts` and `tracker_worker.ts`;
  - `tsconfig.server.json`: Node, for `tracker_server.ts`;
  - `tsconfig.worker.json`: webworker lib, for `tracker_worker.ts`.
- **Also:** `offline.html`, `manifest.json`, `icon.svg` → `icon-192.png` / `icon-512.png` (rendered with headless Edge), and `tracker.html` (imports `tracker_client.js`; manifest link, `theme-color`, `apple-touch-icon`, the button).

## Steps
1. Snapshot `tracker\v` → `v_2026_11_24`; `mysqldump` of `mutall_users` into `schema\v_2026_11_24\data` (with the `dump.php` method); git holds the code.
2. Move `nodejs` and confirm `mutall.js` loads in Node; `npm install` in `schema\v\server`; generate `config.json`; apply the migration.
3. Write the files; build the three tracker configurations and the server (0 errors); run `check_apps.ts` (all apps, since `schema.ts`/`mutall.ts` change).
4. Run the server locally on port 3000 (stop and ask if the port is taken).
5. Commit in schema and tracker; update memory (server conventions, push payload, the three-file layout); copy this plan to `plan.md` if wanted.

## Verification
- **Server:**
  - the first `/tracker/changed` loads `tracker_server.js`;
  - an edit while running is picked up by the next request; a broken version keeps the old one working;
  - bad names and methods are refused; an exception becomes `{ok:false}` and the server stays up;
  - CORS headers for `http://localhost`;
  - `tracker_server.js`, `schema/v/server/server.js`, `config.json` and `vapid.json` can't be fetched through Apache (403), while `tracker.html`, `tracker_client.js` and `tracker_worker.js` still load.
- **Push and database:**
  - `/schema/push_public_key` returns a key;
  - subscribe as a signed-in test user (or with `ZZ` test subscriptions if headless can't reach the push service): a row in `push_subscription` with the right user and application, and a second subscribe updates rather than duplicates;
  - `/tracker/changed` skips the sender and deletes gone subscriptions;
  - `ZZ` rows are deleted by exact id.
- **Worker** (CDP `ServiceWorker.deliverPushMessage`): a dot with no number and one notification; a second push still leaves one; opening the tracker clears both.
- **PWA:** CDP `Page.getAppManifest` and `Page.getInstallabilityErrors` report no errors; the offline page shows with the network off.
- **End to end:** save a `ZZ test` assignment → `notify_change` reaches the server; delete the ZZ row.
- **No regressions:** the tracker (tree, list view, editor, sign-in) and all apps' type checks still pass.
- **Reported honestly:** anything that needs the real remote server or HTTPS to test.
