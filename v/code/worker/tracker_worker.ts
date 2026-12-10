//
//The tracker's service worker. It runs in the browser even when the tracker is
//closed: it shows a friendly page when there is no network, and turns the
//server's pushes into a dot on the app's icon and one notification, which
//sounds for every change.
//The general service_worker class lives here for now; it moves to schema when
//another app needs it
//
//What a push carries, e.g., {title:"Tracker", body:"Assignments have changed",
//tag:"tracker_changed", url:"tracker.html"}. The url is relative to the worker,
//so it works wherever the app is hosted
interface push_payload{
    title:string;
    body:string;
    tag:string;
    url:string;
}
//
//The choices an app makes for its worker, e.g., {offline:"offline.html",
//icon:"icon-192.png", cache:"tracker_v1"}
interface worker_options{
    //
    //The page shown when a page cannot be fetched
    offline:string;
    //
    //The icon of the notifications
    icon:string;
    //
    //The name of the cache that holds the offline page and icon; a new name
    //replaces the old cache, e.g., after changing the offline page
    cache:string;
}
//
//The count of alerts shown since the app was last opened, and the tag they
//share, e.g., {tag:"tracker_changed", count:3}
interface alert_count{
    tag:string;
    count:number;
}
//
//A general service worker for mutall apps: offline page, push alerts and
//notification clicks
class service_worker{
    //
    //Where the alert count is kept in the worker's cache, e.g.,
    //".../tracker/v/code/alert_count". It is not a real page
    static count_key:string = 'alert_count';
    //
    constructor(public scope:ServiceWorkerGlobalScope, public options:worker_options){
        //
        //Cache the offline page on installing, and take over at once rather than
        //waiting for every open page to close
        scope.addEventListener('install', (event:ExtendableEvent):void => {
            event.waitUntil(this.on_install());
        });
        //
        //Remove old caches and take control of the open pages
        scope.addEventListener('activate', (event:ExtendableEvent):void => {
            event.waitUntil(this.on_activate());
        });
        //
        //Fall back to the offline page when a page cannot be fetched
        scope.addEventListener('fetch', (event:FetchEvent):void => {
            this.on_fetch(event);
        });
        //
        //Show pushes, and open the app when a notification is clicked
        scope.addEventListener('push', (event:PushEvent):void => {
            event.waitUntil(this.on_push(event));
        });
        scope.addEventListener('notificationclick', (event:NotificationEvent):void => {
            event.waitUntil(this.on_click(event));
        });
        //
        //Clear the alerts when the page asks, e.g., {type:"clear_alerts"} on
        //opening the tracker
        scope.addEventListener('message', (event:ExtendableMessageEvent):void => {
            if (event.data?.type === 'clear_alerts'){
                event.waitUntil(this.clear_alerts());
            }
        });
    }
    //
    //Cache the offline page and the icon, then activate this version at once
    async on_install():Promise<void>{
        const cache:Cache = await caches.open(this.options.cache);
        await cache.addAll([this.options.offline, this.options.icon]);
        await this.scope.skipWaiting();
    }
    //
    //Delete the caches of earlier versions, e.g., "tracker_v0", then control the
    //open pages
    async on_activate():Promise<void>{
        const names:Array<string> = await caches.keys();
        for (const name of names){
            if (name !== this.options.cache){
                await caches.delete(name);
            }
        }
        await this.scope.clients.claim();
    }
    //
    //Fetch pages from the network as usual, showing the offline page if that
    //fails. Why only pages: scripts, styles and data must always be fresh, so
    //they are left to the browser
    on_fetch(event:FetchEvent):void{
        //
        //Leave everything that is not a page to the browser
        if (event.request.mode !== 'navigate'){
            return;
        }
        //
        //Try the network, falling back to the cached offline page
        event.respondWith((async ():Promise<Response> => {
            try{
                return await fetch(event.request);
            }
            catch{
                const offline:Response|undefined = await caches.match(this.options.offline);
                return offline ?? new Response('You are offline', {status:503});
            }
        })());
    }
    //
    //Show a push as a notification of its own, so that the app's icon counts
    //the changes since the tracker was last opened, e.g., 3 after three
    //changes. Why one each: on Android the icon's number is the number of the
    //app's notifications. Opening the tracker closes them all (see
    //clear_alerts)
    async on_push(event:PushEvent):Promise<void>{
        //
        //Read the payload, accepting plain text as the body
        const payload:push_payload = this.read_payload(event);
        //
        //Count this change with the earlier ones, e.g., 3. Why the saved count
        //as well as the ones showing: the browser can lose track of a
        //notification it showed (it then lists none), yet the phone still shows
        //it, so the saved count is the true one
        const earlier:Array<Notification> = await this.scope.registration.getNotifications();
        const showing:number = earlier.filter((note:Notification):boolean => note.tag.startsWith(payload.tag)).length;
        const saved:alert_count = await this.read_count();
        const count:number = Math.max(showing, saved.count) + 1;
        await this.write_count({tag:payload.tag, count});
        //
        //Set the count on the icon where the Badging API takes a number, e.g.,
        //on a desktop install; on Android the icon counts the notifications
        if ('setAppBadge' in this.scope.navigator){
            await this.scope.navigator.setAppBadge(count).catch(():void => {});
        }
        //
        //Say how many changes there are, e.g., "3 changes since you last
        //looked"; the first one keeps the payload's own words
        const body:string = count === 1 ? payload.body : `${count} changes since you last looked`;
        //
        //Show it under a numbered tag of its own, e.g., "tracker_changed_3", so
        //that it adds to the earlier ones instead of replacing them, and
        //clear_alerts knows every tag to remove. Each change sounds or vibrates
        //as the device's notification settings say
        await this.scope.registration.showNotification(payload.title, {
            body,
            tag:`${payload.tag}_${count}`,
            icon:this.options.icon,
            data:{url:payload.url}
        } as NotificationOptions);
    }
    //
    //Close all the app's notifications, including those the browser has lost
    //track of, and restart the count, e.g., on opening the tracker after three
    //changes. Why replace before closing: a lost notification cannot be
    //closed, but showing one with the same tag replaces it, and that one can
    //be closed. It is silent, so the user notices nothing
    async clear_alerts():Promise<void>{
        //
        //Close the ones the browser knows of, e.g., "tracker_changed_2"
        const known:Array<Notification> = await this.scope.registration.getNotifications();
        for (const note of known){
            note.close();
        }
        //
        //Replace and close each numbered one it does not know of, e.g.,
        //"tracker_changed_1" and "tracker_changed_3"
        const saved:alert_count = await this.read_count();
        const known_tags:Set<string> = new Set(known.map((note:Notification):string => note.tag));
        for (let number:number = 1; number <= saved.count; number++){
            const tag:string = `${saved.tag}_${number}`;
            if (!known_tags.has(tag)){
                await this.close_lost(tag);
            }
        }
        //
        //Restart the count
        await this.write_count({tag:saved.tag, count:0});
    }
    //
    //Remove a notification the browser has lost track of, by showing a silent
    //one with the same tag and closing it, e.g., for "tracker_changed_1"
    async close_lost(tag:string):Promise<void>{
        await this.scope.registration.showNotification('', {tag, silent:true} as NotificationOptions);
        const shown:Array<Notification> = await this.scope.registration.getNotifications({tag});
        for (const note of shown){
            note.close();
        }
    }
    //
    //The saved count of alerts since the app was last opened, e.g.,
    //{tag:"tracker_changed", count:3}; none saved gives a count of 0. Why the
    //cache: it is the worker's own storage, kept while the worker sleeps
    async read_count():Promise<alert_count>{
        const cache:Cache = await caches.open(this.options.cache);
        const response:Response|undefined = await cache.match(service_worker.count_key);
        if (response === undefined){
            return {tag:'change', count:0};
        }
        return await response.json() as alert_count;
    }
    //
    //Save the count of alerts, e.g., {tag:"tracker_changed", count:3}
    async write_count(value:alert_count):Promise<void>{
        const cache:Cache = await caches.open(this.options.cache);
        await cache.put(service_worker.count_key, new Response(JSON.stringify(value)));
    }
    //
    //Return the push's payload, e.g., the JSON sent by the server's push_send()
    read_payload(event:PushEvent):push_payload{
        //
        //The defaults, used for any missing part
        const defaults:push_payload = {title:'Update', body:'Something has changed', tag:'change', url:this.scope.registration.scope};
        const text:string = event.data?.text() ?? '';
        //
        //Read the JSON, or treat the text as the body
        try{
            return {...defaults, ...JSON.parse(text)};
        }
        catch{
            return {...defaults, body:text === '' ? defaults.body : text};
        }
    }
    //
    //On clicking a notification, close it and focus the app's open page, or
    //open the page if none is open
    async on_click(event:NotificationEvent):Promise<void>{
        //
        //Close the notification
        event.notification.close();
        //
        //Focus an open page of this app, if any
        const url:string = new URL(event.notification.data?.url ?? this.scope.registration.scope, this.scope.location.href).href;
        const pages:ReadonlyArray<WindowClient> = await this.scope.clients.matchAll({type:'window'});
        for (const page of pages){
            if (page.url.startsWith(this.scope.registration.scope)){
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
class tracker extends service_worker{
    //
    constructor(scope:ServiceWorkerGlobalScope){
        super(scope, {offline:'offline.html', icon:'icon-192.png', cache:'tracker_v1'});
    }
}
//
//Create the one worker of this scope. The worker library types self as a
//general worker, so name it as the service worker that it is
new tracker(self as unknown as ServiceWorkerGlobalScope);
