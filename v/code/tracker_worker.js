"use strict";
//
//A general service worker for mutall apps: offline page, push alerts and
//notification clicks
class service_worker {
    scope;
    options;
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
    //Show a push as a dot on the app's icon and one notification. Why a dot
    //with no number: the alert says only that something changed. Why one
    //notification: a later push with the same tag replaces the earlier one
    async on_push(event) {
        //
        //Read the payload, accepting plain text as the body
        const payload = this.read_payload(event);
        //
        //Set the dot where the Badging API exists
        if ('setAppBadge' in this.scope.navigator) {
            await this.scope.navigator.setAppBadge().catch(() => { });
        }
        //
        //Show the notification, replacing any earlier one of its tag. Why
        //renotify: a replacement is otherwise shown silently, so a second
        //change would go unnoticed; with it, every change sounds or vibrates
        //as the device's notification settings say
        await this.scope.registration.showNotification(payload.title, {
            body: payload.body,
            tag: payload.tag,
            icon: this.options.icon,
            renotify: true,
            data: { url: payload.url }
        });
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
