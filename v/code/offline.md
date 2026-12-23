# Feature request: Offline tracker with automatic synchronization

## Summary

Enable the tracker to open and support eligible work without a network connection. Persist offline changes on the device and synchronize them when connectivity returns, including in the background when the browser supports it.

## Current behavior

The service worker (`tracker_worker.js`) caches an offline fallback page and icon, but not the application shell or tracker data. The client (`tracker_client.ts`) reads and writes data through server requests, so those operations require connectivity.

## User story

As a tracker user who has signed in on this device, I want to view cached tracker data and make eligible changes while offline, so those changes can be sent to the server once connectivity returns.

## Functional requirements

- Cache the application shell and required static assets so the tracker can launch offline after an initial online visit.
- Persist the data needed for offline use and eligible offline changes in durable browser storage, such as IndexedDB.
- Support offline assignment edits, completion-status changes, and visit records.
- Preserve the identity of a user who signed in online on this device. Continue to enforce server-side authorization when queued changes synchronize.
- Show which changes are queued locally, confirmed by the server, failed, or waiting for conflict resolution. Never imply that a locally queued change is already saved on the server.
- Attempt synchronization when connectivity returns, using Background Sync where supported, including when the app is closed.
- If Background Sync is unavailable, attempt synchronization when the app next opens or becomes active.
- Retry transient failures without duplicating server-side operations. Keep queued changes until their outcome is known.
- Detect changes made on the server since the local data was cached. Pause conflicting changes for user review instead of silently overwriting either version.
- Do not perform supervisor payment actions offline; require an online server confirmation.

## Implementation steps

1. Extend the service worker to cache the application shell and required local assets, using versioned caches and preserving the offline fallback.
2. Add durable local storage for the cached data, authenticated-user context needed to protect it, and an ordered queue of pending changes.
3. Route supported assignment edits, completion changes, and visit records through the local queue when offline, while retaining existing validation and online behavior.
4. Add a synchronization process that submits queued changes when connectivity returns. Use Background Sync where available and retry on app open/activation as a fallback.
5. Make synchronization safe to retry, preserve server authorization, and detect conflicts. Keep failures and conflicts visible for the user to resolve.
6. Add UI status for queued, synchronized, failed, and conflicted changes; update relevant usage instructions.
7. Test initial online caching, offline launch and editing, persistence after restart, background and foreground synchronization, retries, conflicts, and unchanged online behavior.

## Acceptance criteria

1. After an online visit, the tracker shell and previously cached data can be opened without a connection.
2. Eligible offline changes survive reloads and browser restarts.
3. When connectivity returns, the browser attempts to sync queued changes in the background where supported; otherwise it syncs when the app next becomes active.
4. Retrying synchronization does not create duplicate changes.
5. Rejected changes and conflicts remain visible and are not silently discarded or overwritten.
6. The interface distinguishes locally queued changes from server-confirmed changes.
7. Server authorization remains in force, and payment actions still require an online server response.

## Platform limitation

Web browsers control when Background Sync runs and may delay or omit it, particularly when the browser or device restricts background activity. Closed-app synchronization is therefore best-effort on supported browsers, not guaranteed on every device. Guaranteed delivery while the app is closed may require a separately available background process or a native-app approach.
