"use strict";
//
//A general service worker for mutall apps: offline page, push alerts and
//notification clicks
class service_worker {
    scope;
    options;
    //
    //Where the alert count is kept in the worker's cache, e.g.,
    //".../tracker/v/code/alert_count". It is not a real page
    static count_key = 'alert_count';
    //
    constructor(scope, options) {
        this.scope = scope;
        this.options = options;
        //
        //Cache the offline page on installing, and take over at once rather than
        //waiting for every open page to close
        scope.addEventListener('install', (event) => {
            event.waitUntil(this.on_install());
        });
        //
        //Remove old caches and take control of the open pages
        scope.addEventListener('activate', (event) => {
            event.waitUntil(this.on_activate());
        });
        //
        //Fall back to the offline page when a page cannot be fetched
        scope.addEventListener('fetch', (event) => {
            this.on_fetch(event);
        });
        //
        //Show pushes, and open the app when a notification is clicked
        scope.addEventListener('push', (event) => {
            event.waitUntil(this.on_push(event));
        });
        scope.addEventListener('notificationclick', (event) => {
            event.waitUntil(this.on_click(event));
        });
        //
        //Clear the alerts when the page asks, e.g., {type:"clear_alerts"} on
        //opening the tracker
        scope.addEventListener('message', (event) => {
            if (event.data?.type === 'clear_alerts') {
                event.waitUntil(this.clear_alerts());
            }
        });
    }
    //
    //Cache the offline page and the icon, then activate this version at once
    async on_install() {
        const cache = await caches.open(this.options.cache);
        await cache.addAll([this.options.offline, this.options.icon]);
        await this.scope.skipWaiting();
    }
    //
    //Delete the caches of earlier versions, e.g., "tracker_v0", then control the
    //open pages
    async on_activate() {
        const names = await caches.keys();
        for (const name of names) {
            if (name !== this.options.cache) {
                await caches.delete(name);
            }
        }
        await this.scope.clients.claim();
    }
    //
    //Fetch pages from the network as usual, showing the offline page if that
    //fails. Why only pages: scripts, styles and data must always be fresh, so
    //they are left to the browser
    on_fetch(event) {
        //
        //Leave everything that is not a page to the browser
        if (event.request.mode !== 'navigate') {
            return;
        }
        //
        //Try the network, falling back to the cached offline page
        event.respondWith((async () => {
            try {
                return await fetch(event.request);
            }
            catch {
                const offline = await caches.match(this.options.offline);
                return offline ?? new Response('You are offline', { status: 503 });
            }
        })());
    }
    //
    //Show a push as a notification of its own, so that the app's icon counts
    //the changes since the tracker was last opened, e.g., 3 after three
    //changes. Why one each: on Android the icon's number is the number of the
    //app's notifications. Opening the tracker closes them all (see
    //clear_alerts)
    async on_push(event) {
        //
        //Read the payload, accepting plain text as the body
        const payload = this.read_payload(event);
        //
        //Count this change with the earlier ones, e.g., 3. Why the saved count
        //as well as the ones showing: the browser can lose track of a
        //notification it showed (it then lists none), yet the phone still shows
        //it, so the saved count is the true one
        const earlier = await this.scope.registration.getNotifications();
        const showing = earlier.filter((note) => note.tag.startsWith(payload.tag)).length;
        const saved = await this.read_count();
        const count = Math.max(showing, saved.count) + 1;
        await this.write_count({ tag: payload.tag, count });
        //
        //Set the count on the icon where the Badging API takes a number, e.g.,
        //on a desktop install; on Android the icon counts the notifications
        if ('setAppBadge' in this.scope.navigator) {
            await this.scope.navigator.setAppBadge(count).catch(() => { });
        }
        //
        //Say how many changes there are, e.g., "3 changes since you last
        //looked"; the first one keeps the payload's own words
        const body = count === 1 ? payload.body : `${count} changes since you last looked`;
        //
        //Show it under a numbered tag of its own, e.g., "tracker_changed_3", so
        //that it adds to the earlier ones instead of replacing them, and
        //clear_alerts knows every tag to remove. Each change sounds or vibrates
        //as the device's notification settings say
        await this.scope.registration.showNotification(payload.title, {
            body,
            tag: `${payload.tag}_${count}`,
            icon: this.options.icon,
            data: { url: payload.url }
        });
    }
    //
    //Close all the app's notifications, including those the browser has lost
    //track of, and restart the count, e.g., on opening the tracker after three
    //changes. Why replace before closing: a lost notification cannot be
    //closed, but showing one with the same tag replaces it, and that one can
    //be closed. It is silent, so the user notices nothing
    async clear_alerts() {
        //
        //Close the ones the browser knows of, e.g., "tracker_changed_2"
        const known = await this.scope.registration.getNotifications();
        for (const note of known) {
            note.close();
        }
        //
        //Replace and close each numbered one it does not know of, e.g.,
        //"tracker_changed_1" and "tracker_changed_3"
        const saved = await this.read_count();
        const known_tags = new Set(known.map((note) => note.tag));
        for (let number = 1; number <= saved.count; number++) {
            const tag = `${saved.tag}_${number}`;
            if (!known_tags.has(tag)) {
                await this.close_lost(tag);
            }
        }
        //
        //Restart the count
        await this.write_count({ tag: saved.tag, count: 0 });
    }
    //
    //Remove a notification the browser has lost track of, by showing a silent
    //one with the same tag and closing it, e.g., for "tracker_changed_1"
    async close_lost(tag) {
        await this.scope.registration.showNotification('', { tag, silent: true });
        const shown = await this.scope.registration.getNotifications({ tag });
        for (const note of shown) {
            note.close();
        }
    }
    //
    //The saved count of alerts since the app was last opened, e.g.,
    //{tag:"tracker_changed", count:3}; none saved gives a count of 0. Why the
    //cache: it is the worker's own storage, kept while the worker sleeps
    async read_count() {
        const cache = await caches.open(this.options.cache);
        const response = await cache.match(service_worker.count_key);
        if (response === undefined) {
            return { tag: 'change', count: 0 };
        }
        return await response.json();
    }
    //
    //Save the count of alerts, e.g., {tag:"tracker_changed", count:3}
    async write_count(value) {
        const cache = await caches.open(this.options.cache);
        await cache.put(service_worker.count_key, new Response(JSON.stringify(value)));
    }
    //
    //Return the push's payload, e.g., the JSON sent by the server's push_send()
    read_payload(event) {
        //
        //The defaults, used for any missing part
        const defaults = { title: 'Update', body: 'Something has changed', tag: 'change', url: this.scope.registration.scope };
        const text = event.data?.text() ?? '';
        //
        //Read the JSON, or treat the text as the body
        try {
            return { ...defaults, ...JSON.parse(text) };
        }
        catch {
            return { ...defaults, body: text === '' ? defaults.body : text };
        }
    }
    //
    //On clicking a notification, close it and focus the app's open page, or
    //open the page if none is open
    async on_click(event) {
        //
        //Close the notification
        event.notification.close();
        //
        //Focus an open page of this app, if any
        const url = new URL(event.notification.data?.url ?? this.scope.registration.scope, this.scope.location.href).href;
        const pages = await this.scope.clients.matchAll({ type: 'window' });
        for (const page of pages) {
            if (page.url.startsWith(this.scope.registration.scope)) {
                await page.focus();
                return;
            }
        }
        //
        //Otherwise open it
        await this.scope.clients.openWindow(url);
    }
}
//
//The tracker's worker: the general one with the tracker's choices
class tracker extends service_worker {
    //
    constructor(scope) {
        super(scope, { offline: 'offline.html', icon: 'icon-192.png', cache: 'tracker_v1' });
    }
}
//
//Create the one worker of this scope. The worker library types self as a
//general worker, so name it as the service worker that it is
new tracker(self);
