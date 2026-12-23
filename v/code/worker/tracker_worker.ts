//
//The tracker's service worker. It runs in the browser even when the tracker is
//closed. It keeps the tracker working without a network: it caches the app's
//files and the data it reads, and keeps a queue of the changes made offline,
//which it sends to the server when the network returns (see offline.md). It
//also turns the server's pushes into a dot on the app's icon and one
//notification, which sounds for every change.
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
//icon:"icon-192.png", cache:"tracker_v2", ...}
interface worker_options{
    //
    //The page shown when a page cannot be fetched and none is cached
    offline:string;
    //
    //The icon of the notifications
    icon:string;
    //
    //The name of the cache that holds the app's files (its shell); a new name
    //replaces the old cache, e.g., after changing the list of files
    cache:string;
    //
    //The app's files to cache on installing, relative to the worker, e.g.,
    //"tracker.html". Why a list as well as caching on use: the first visit
    //loads the files before the worker controls the page
    shell:Array<string>;
    //
    //The name of the cache that holds the data read from the server, e.g.,
    //"tracker_data". It is kept across versions of the worker
    data_cache:string;
    //
    //The PHP methods that only read, e.g., "get_sql_data". Their replies are
    //cached so that they can be shown offline
    reads:Array<string>;
    //
    //The name of the Background Sync that sends the queued changes, e.g.,
    //"tracker_sync"
    sync_tag:string;
}
//
//The count of alerts shown since the app was last opened, and the tag they
//share, e.g., {tag:"tracker_changed", count:3}
interface alert_count{
    tag:string;
    count:number;
}
//
//One call of a PHP method through index.php, as exec_php makes it, e.g.,
//{class_name:"database", cargs:["tracker_current", false],
//method:"query", margs:["update assignment ..."]}. Null cargs call a static
//method
interface php_call{
    class_name:string;
    cargs:Array<unknown>|null;
    method:string;
    margs:Array<unknown>;
    //
    //The result that means success, for a method that reports failure in its
    //result, e.g., "ok" for questionnaire.load_common
    expect?:unknown;
}
//
//A change made offline, waiting to be sent to the server, e.g., the new
//description of assignment 627. The page builds it (see tracker_client.ts);
//the worker sends it. The same shape is declared in tracker_client.ts
interface queued_change{
    //
    //The position in the queue, given by the store; changes are sent in this
    //order
    id?:number;
    //
    //A unique name for the change, e.g., "5f0c...", so that the page and the
    //worker refer to the same one
    op:string;
    //
    //The intern who made it, e.g., 21. Only that intern's changes are sent,
    //so that a change is never sent under someone else's sign-in
    intern:number;
    //
    //What kind of change it is
    kind:'description'|'finish'|'visit';
    //
    //The assignment it changes, e.g., 627, or null for visits to many
    assignment:number|null;
    //
    //What the user sees in the list of changes, e.g., 'Description of "mytest"'
    label:string;
    //
    //The new value, shown on the page until the server confirms it, e.g., the
    //new description, or true for a finished assignment
    value?:unknown;
    //
    //Where index.php is, and the page's folder, as exec_php sends them, e.g.,
    //"/tracker/v/code/../../../schema/v/code/index.php" and "/tracker/v/code"
    index_url:string;
    cwd:string;
    //
    //A reading that tells whether the server changed since the data was
    //cached: the change is sent only if its rows match one of the accepted
    //answers, e.g., the description as it was before editing, or as it will be
    //after this change (already sent once). Otherwise it waits for the user to
    //decide
    check?:{call:php_call, accepted:Array<Array<Record<string, unknown>>>};
    //
    //The calls that make the change, in order
    calls:Array<php_call>;
    //
    //How many of the calls the server has done, so that a retry continues
    //where the last attempt stopped
    done:number;
    //
    //Waiting to be sent, refused by the server, or changed on the server
    //since it was cached
    state:'queued'|'failed'|'conflict';
    //
    //Why it failed or is in conflict, e.g., "It was changed on the server..."
    error?:string;
    //
    //When it was made, e.g., "2026-12-23T09:15:00.000Z"
    queued_at:string;
}
//
//What the page asks of the worker, e.g., {type:"queue", change:{...}}
type worker_request =
    {type:'clear_alerts'}
    |{type:'list'}
    |{type:'queue', change:queued_change}
    |{type:'sync'}
    |{type:'retry', op:string}
    |{type:'discard', op:string}
    |{type:'keep_mine', op:string}
    |{type:'set_user', intern:number|null};
//
//An error that will pass if tried again later, e.g., no network or the
//server is down. Other errors are the server refusing the change
class transient_error extends Error{
    constructor(message:string){
        super(message);
    }
}
//
//The worker's own storage (IndexedDB): the queue of changes and a few settings,
//e.g., the signed-in intern. Why IndexedDB: it lasts across restarts of the
//browser, and the worker can read it while the tracker is closed
class offline_store{
    //
    //The open database, once opened
    private db?:Promise<IDBDatabase>;
    //
    constructor(public name:string){}
    //
    //Open the database, creating its stores on first use
    open():Promise<IDBDatabase>{
        //
        //Open it only once
        if (this.db) return this.db;
        this.db = new Promise((resolve, reject):void => {
            const request:IDBOpenDBRequest = indexedDB.open(this.name, 1);
            //
            //Create the queue, ordered by an automatic number, and the settings
            request.onupgradeneeded = ():void => {
                const db:IDBDatabase = request.result;
                db.createObjectStore('changes', {keyPath:'id', autoIncrement:true});
                db.createObjectStore('settings');
            };
            request.onsuccess = ():void => resolve(request.result);
            request.onerror = ():void => reject(request.error);
        });
        return this.db;
    }
    //
    //Run one request in a transaction on the given store and return its result
    async run<result>(store:string, mode:IDBTransactionMode, action:(store:IDBObjectStore)=>IDBRequest):Promise<result>{
        const db:IDBDatabase = await this.open();
        return new Promise((resolve, reject):void => {
            const request:IDBRequest = action(db.transaction(store, mode).objectStore(store));
            request.onsuccess = ():void => resolve(request.result as result);
            request.onerror = ():void => reject(request.error);
        });
    }
    //
    //All the queued changes, in the order they were made
    async list():Promise<Array<queued_change>>{
        return await this.run<Array<queued_change>>('changes', 'readonly', (store) => store.getAll());
    }
    //
    //Add a change, or save a change that is already queued
    async put(change:queued_change):Promise<void>{
        await this.run<IDBValidKey>('changes', 'readwrite', (store) => store.put(change));
    }
    //
    //Remove a change, e.g., once the server has done it
    async remove(change:queued_change):Promise<void>{
        await this.run<undefined>('changes', 'readwrite', (store) => store.delete(change.id!));
    }
    //
    //Find a queued change by its unique name, e.g., "5f0c..."
    async find(op:string):Promise<queued_change|undefined>{
        const changes:Array<queued_change> = await this.list();
        return changes.find((change:queued_change):boolean => change.op === op);
    }
    //
    //Read a setting, e.g., "intern"
    async get_setting(key:string):Promise<unknown>{
        return await this.run<unknown>('settings', 'readonly', (store) => store.get(key));
    }
    //
    //Save a setting, e.g., intern 21
    async set_setting(key:string, value:unknown):Promise<void>{
        await this.run<IDBValidKey>('settings', 'readwrite', (store) => store.put(value, key));
    }
}
//
//A general service worker for mutall apps: the app's files and data offline,
//the queue of offline changes, push alerts and notification clicks
class service_worker{
    //
    //Where the alert count is kept in the worker's cache, e.g.,
    //".../tracker/v/code/alert_count". It is not a real page
    static count_key:string = 'alert_count';
    //
    //The queue of offline changes and the settings
    public store:offline_store;
    //
    //The sending of the queue now under way, if any, so that two are never
    //under way at once
    private syncing?:Promise<number>;
    //
    constructor(public scope:ServiceWorkerGlobalScope, public options:worker_options){
        //
        //The storage, named after the data cache, e.g., "tracker_data"
        this.store = new offline_store(options.data_cache);
        //
        //Cache the app's files on installing, and take over at once rather than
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
        //Serve the app's files and data from the cache when the network fails
        scope.addEventListener('fetch', (event:FetchEvent):void => {
            this.on_fetch(event);
        });
        //
        //Send the queued changes when the browser says the network is back,
        //even with the tracker closed. If sending fails for now, throwing tells
        //the browser to try again later
        scope.addEventListener('sync', (event:Event):void => {
            const sync:ExtendableEvent & {tag?:string} = event as ExtendableEvent & {tag?:string};
            if (sync.tag === this.options.sync_tag){
                sync.waitUntil(this.sync(true));
            }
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
        //Answer the page, e.g., {type:"clear_alerts"} on opening the tracker,
        //or {type:"queue", change} when a change is made offline
        scope.addEventListener('message', (event:ExtendableMessageEvent):void => {
            event.waitUntil(this.on_message(event));
        });
    }
    //
    //Cache the offline page, the icon and the app's files, then activate this
    //version at once. Why one file at a time: a missing file, e.g., one not
    //installed on this server, must not stop the others from being cached
    async on_install():Promise<void>{
        const cache:Cache = await caches.open(this.options.cache);
        await cache.addAll([this.options.offline, this.options.icon]);
        for (const file of this.options.shell){
            await cache.add(file).catch((error:unknown):void => console.warn(`Not cached: ${file}`, error));
        }
        await this.scope.skipWaiting();
    }
    //
    //Delete the caches of earlier versions, e.g., "tracker_v1", but keep the
    //data, then control the open pages
    async on_activate():Promise<void>{
        const names:Array<string> = await caches.keys();
        for (const name of names){
            if (name !== this.options.cache && name !== this.options.data_cache){
                await caches.delete(name);
            }
        }
        await this.scope.clients.claim();
    }
    //
    //Fetch from the network as usual, keeping a copy for when it fails: pages
    //and files are served from the cache, and so are the replies of reading
    //data. Why the network first: whatever is online must always be fresh
    on_fetch(event:FetchEvent):void{
        //
        //The request and its address
        const request:Request = event.request;
        const url:URL = new URL(request.url);
        //
        //Leave other sites to the browser, e.g., the application server
        if (url.origin !== this.scope.location.origin) return;
        //
        //Calls of PHP methods: cache what reads, and say clearly when a change
        //cannot be made
        if (request.method === 'POST' && url.pathname.endsWith('/schema/v/code/index.php')){
            event.respondWith(this.on_php(request));
            return;
        }
        //
        //Leave other posts to the browser
        if (request.method !== 'GET') return;
        //
        //Pages and files: the network, else the cached copy
        event.respondWith(this.on_file(request));
    }
    //
    //Fetch a page or file from the network, keeping a copy; without a network,
    //return the copy, e.g., tracker.html, or the offline page for a page never
    //cached
    async on_file(request:Request):Promise<Response>{
        //
        //Try the network, keeping a copy of every good answer
        try{
            const response:Response = await fetch(request);
            if (response.ok && response.type === 'basic'){
                const cache:Cache = await caches.open(this.options.cache);
                await cache.put(request, response.clone());
            }
            return response;
        }
        //
        //Without a network, use the copy. Why ignore the query for pages: a
        //page may be opened as, e.g., "tracker.html?source=pwa"
        catch{
            const copy:Response|undefined = await caches.match(request, {ignoreSearch:request.mode === 'navigate'});
            if (copy) return copy;
            if (request.mode === 'navigate'){
                const offline:Response|undefined = await caches.match(this.options.offline);
                if (offline) return offline;
            }
            return new Response('You are offline', {status:503});
        }
    }
    //
    //Call a PHP method through index.php. A reading, e.g., get_sql_data, is
    //cached under its exact request, and the copy is returned without a
    //network. Without a network, any other call returns an error that says so.
    //(The page queues the changes it can make offline before they get here)
    async on_php(request:Request):Promise<Response>{
        //
        //Read the call's fields, e.g., {class:"database", method:"get_sql_data",
        //...}, and name it by them
        const fields:FormData = await request.clone().formData();
        const method:string = String(fields.get('method') ?? '');
        const reads:boolean = this.options.reads.includes(method);
        const key:Request = await this.data_key(request.url, fields);
        //
        //Try the network, keeping a copy of every good reading
        try{
            const response:Response = await fetch(request);
            if (reads && response.ok){
                const cache:Cache = await caches.open(this.options.data_cache);
                await cache.put(key, response.clone());
            }
            return response;
        }
        //
        //Without a network, return the copy of a reading, or say why there is
        //none. The reply has the form exec_php expects, {ok, result, html}
        catch{
            if (reads){
                const copy:Response|undefined = await caches.match(key, {cacheName:this.options.data_cache});
                if (copy) return copy;
            }
            const result:string = reads
                ? 'tracker_offline: You are offline, and this has not been viewed on this device before.'
                : 'tracker_offline: You are offline, so this change was not saved. Try again when you are online.';
            return new Response(JSON.stringify({ok:false, result, html:''}), {headers:{'Content-Type':'application/json'}});
        }
    }
    //
    //The cache key of a PHP call: a made-up address with a digest of all its
    //fields, e.g., ".../index.php?read=3f9a...". Why made up: the cache keeps
    //only GET requests, and the same reading always has the same fields
    async data_key(url:string, fields:FormData):Promise<Request>{
        //
        //Put the fields in one text, e.g., '[["cwd","/tracker/v/code"],...]'
        const entries:Array<[string, string]> = [];
        fields.forEach((value:FormDataEntryValue, name:string):void => {
            entries.push([name, typeof value === 'string' ? value : value.name]);
        });
        //
        //Digest it, as hexadecimal
        const bytes:ArrayBuffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(entries)));
        const hex:string = Array.from(new Uint8Array(bytes)).map((byte:number):string => byte.toString(16).padStart(2, '0')).join('');
        return new Request(`${url}?read=${hex}`);
    }
    //
    //Answer a message from the page. With a reply port, the reply is the
    //queue, e.g., {changes:[...]}, or an error, e.g., {error:"..."}
    async on_message(event:ExtendableMessageEvent):Promise<void>{
        //
        //The request and where to reply
        const request:worker_request = event.data;
        const port:MessagePort|undefined = event.ports[0];
        //
        //Do what is asked, then reply with the queue
        try{
            await this.answer(request);
            port?.postMessage({changes:await this.store.list()});
        }
        catch(error:unknown){
            port?.postMessage({error:error instanceof Error ? error.message : String(error)});
        }
    }
    //
    //Do what the page asks, e.g., queue a change and try to send it
    async answer(request:worker_request):Promise<void>{
        switch(request.type){
            //
            //Close the alerts, e.g., on opening the tracker
            case 'clear_alerts':
                await this.clear_alerts();
                return;
            //
            //Only the queue is wanted
            case 'list':
                return;
            //
            //Queue a change, then try to send it, in case the network is back
            case 'queue':
                await this.store.put(request.change);
                await this.broadcast(0);
                this.sync(false).catch(():void => {});
                return;
            //
            //Send the queue now, e.g., when the network returns
            case 'sync':
                await this.sync(false).catch(():void => {});
                return;
            //
            //Try a failed change again
            case 'retry':
                await this.update(request.op, (change:queued_change):void => {
                    change.state = 'queued';
                    delete change.error;
                });
                this.sync(false).catch(():void => {});
                return;
            //
            //Send a change in conflict anyway: the user chose their version
            case 'keep_mine':
                await this.update(request.op, (change:queued_change):void => {
                    change.state = 'queued';
                    delete change.check;
                    delete change.error;
                });
                this.sync(false).catch(():void => {});
                return;
            //
            //Drop a change, e.g., one the server refused
            case 'discard':{
                const change:queued_change|undefined = await this.store.find(request.op);
                if (change) await this.store.remove(change);
                await this.broadcast(0);
                return;
            }
            //
            //Remember who is signed in, e.g., intern 21. When another intern
            //signs in, forget the cached data, so that it is not shown to them
            case 'set_user':{
                const before:unknown = await this.store.get_setting('intern');
                if (before !== undefined && before !== request.intern){
                    await caches.delete(this.options.data_cache);
                }
                await this.store.set_setting('intern', request.intern);
                return;
            }
        }
    }
    //
    //Change a queued change and save it, e.g., to retry it
    async update(op:string, action:(change:queued_change)=>void):Promise<void>{
        const change:queued_change|undefined = await this.store.find(op);
        if (!change) throw new Error('That change is no longer queued');
        action(change);
        await this.store.put(change);
        await this.broadcast(0);
    }
    //
    //Send the queued changes to the server, in order, and return how many were
    //done. Only one sending is under way at a time. With must_finish, throw if
    //some could not be sent for now, so that Background Sync tries again later
    async sync(must_finish:boolean):Promise<number>{
        //
        //Join the sending already under way, if any
        if (!this.syncing){
            this.syncing = this.send_queue().finally(():void => {
                this.syncing = undefined;
            });
        }
        const done:number = await this.syncing;
        //
        //Report whether anything is left that can be sent later
        const left:Array<queued_change> = (await this.store.list()).filter((change:queued_change):boolean => change.state === 'queued');
        if (must_finish && left.length > 0) throw new Error(`${left.length} changes are still queued`);
        return done;
    }
    //
    //Send each queued change of the signed-in intern, in order. A change the
    //server refuses, or that conflicts, holds back the later changes of the
    //same assignment, as they build on it. A failing network stops the sending,
    //and the rest waits for the next try
    async send_queue():Promise<number>{
        //
        //Who is signed in, e.g., 21; nothing is sent without someone
        const intern:unknown = await this.store.get_setting('intern');
        if (typeof intern !== 'number') return 0;
        //
        //The assignments whose changes are held back, and the count of those done
        const held:Set<number> = new Set();
        let done:number = 0;
        //
        //Send the changes in order
        for (const change of await this.store.list()){
            //
            //Hold back a change that waits for the user, and the later changes
            //of its assignment
            if (change.state !== 'queued' || (change.assignment !== null && held.has(change.assignment))){
                if (change.assignment !== null) held.add(change.assignment);
                continue;
            }
            //
            //Send only the signed-in intern's own changes
            if (change.intern !== intern) continue;
            //
            //Send it; stop at a network failure, keeping it queued
            try{
                await this.send(change);
                await this.store.remove(change);
                done++;
            }
            catch(error:unknown){
                if (error instanceof transient_error) break;
                //
                //A conflict was saved as such by send(), which TypeScript
                //cannot see, so read the state afresh
                const state:queued_change['state'] = change.state as queued_change['state'];
                if (state !== 'conflict'){
                    change.state = 'failed';
                    change.error = error instanceof Error ? error.message : String(error);
                    await this.store.put(change);
                }
                if (change.assignment !== null) held.add(change.assignment);
            }
        }
        //
        //Tell the open pages what changed
        await this.broadcast(done);
        return done;
    }
    //
    //Send one change: first check that the server has not changed since it was
    //cached, then make each call not yet done. A change in conflict is saved as
    //such and is not sent
    async send(change:queued_change):Promise<void>{
        //
        //Check, unless some of it was done already. (Its own calls would then
        //have changed what the check reads)
        if (change.check && change.done === 0){
            const rows:unknown = await this.call(change, change.check.call);
            const matches:boolean = change.check.accepted.some((accepted) => service_worker.same_rows(rows, accepted));
            if (!matches){
                change.state = 'conflict';
                change.error = 'It was changed on the server after this device last read it.';
                await this.store.put(change);
                throw new Error(change.error);
            }
        }
        //
        //Make the calls not yet done, saving the progress after each one
        for (let i:number = change.done; i < change.calls.length; i++){
            await this.call(change, change.calls[i]);
            change.done = i + 1;
            await this.store.put(change);
        }
    }
    //
    //Call a PHP method as exec_php does, e.g., database.query, and return its
    //result. A network failure or a server failure (5xx) passes with time; a
    //refusal by PHP, e.g., a bad statement, does not
    async call(change:queued_change, call:php_call):Promise<unknown>{
        //
        //The fields, as exec_php sends them
        const fields:FormData = new FormData();
        fields.append('cwd', change.cwd);
        fields.append('class', call.class_name);
        if (call.cargs === null) fields.append('is_static', 'true');
        else fields.append('cargs', JSON.stringify(call.cargs));
        fields.append('method', call.method);
        fields.append('margs', JSON.stringify(call.margs));
        //
        //Post them, with this site's cookies, so that the server knows the
        //caller as it does the page
        let response:Response;
        try{
            response = await fetch(new URL(change.index_url, this.scope.location.origin).href, {method:'post', body:fields, credentials:'same-origin'});
        }
        catch{
            throw new transient_error('The server could not be reached');
        }
        if (response.status >= 500) throw new transient_error(`The server failed (${response.status})`);
        //
        //Read the reply, {ok, result, html}
        const text:string = await response.text();
        let output:{ok:boolean, result:unknown};
        try{
            output = JSON.parse(text);
        }
        catch{
            throw new Error(`The server's reply was not understood: ${text.slice(0, 200)}`);
        }
        if (!output.ok) throw new Error(String(output.result));
        //
        //A method that reports failure in its result, e.g., load_common
        if (call.expect !== undefined && output.result !== call.expect) throw new Error(String(output.result));
        return output.result;
    }
    //
    //Whether two readings have the same rows, e.g., [{description:"a\r\nb"}]
    //and [{description:"a\nb"}]. Values are compared as text, with one kind of
    //line break, as PHP may return numbers as text and the browser's text areas
    //change line breaks
    static same_rows(rows:unknown, accepted:Array<Record<string, unknown>>):boolean{
        //
        //The text of a value
        const text = (value:unknown):string => value === null || value === undefined ? 'null' : String(value).replace(/\r\n?/g, '\n');
        //
        //Compare the rows, field by field
        if (!Array.isArray(rows) || rows.length !== accepted.length) return false;
        return rows.every((row:Record<string, unknown>, i:number):boolean => {
            const wanted:Record<string, unknown> = accepted[i];
            return Object.keys(wanted).every((field:string):boolean => text(row?.[field]) === text(wanted[field]));
        });
    }
    //
    //Tell every open page of the app the state of the queue and how many
    //changes were just done, e.g., {type:"queue_changed", changes:[...], done:2}
    async broadcast(done:number):Promise<void>{
        const changes:Array<queued_change> = await this.store.list();
        const pages:ReadonlyArray<Client> = await this.scope.clients.matchAll({type:'window'});
        for (const page of pages){
            page.postMessage({type:'queue_changed', changes, done});
        }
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
        //
        //Where schema is, from the worker's folder
        const schema:string = '../../../schema/v';
        super(scope, {
            offline:'offline.html',
            icon:'icon-192.png',
            //
            //A new name, as the list of cached files changed (offline.md)
            cache:'tracker_v2',
            //
            //The tracker's page and everything it loads, as found by following
            //its imports
            shell:[
                'tracker.html', 'tracker_client.js', 'tracker.css', 'tracker.sql', 'manifest.json',
                'icon.svg', 'icon-512.png',
                `${schema}/code/mutall.js`, `${schema}/code/schema.js`, `${schema}/code/server.js`,
                `${schema}/code/user.js`, `${schema}/code/questionnaire.js`,
                `${schema}/io/io.js`, `${schema}/tree/tree.js`, `${schema}/zone/zone.js`,
                `${schema}/io/io.css`, `${schema}/tree/tree.css`, `${schema}/zone/zone.css`,
                `${schema}/code/node_modules/marked/lib/marked.esm.js`,
                `${schema}/code/node_modules/dompurify/dist/purify.es.mjs`,
                '../../../authoriser/v/code/authoriser.js'
            ],
            data_cache:'tracker_data',
            reads:['get_sql_data', 'export_structure', 'describe'],
            sync_tag:'tracker_sync'
        });
    }
}
//
//Create the one worker of this scope. The worker library types self as a
//general worker, so name it as the service worker that it is
new tracker(self as unknown as ServiceWorkerGlobalScope);
