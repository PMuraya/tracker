import {view, mutall_error, myalert, basic_value, database, choice_option} from "../../../schema/v/code/schema.js";
import {user, search_user} from "../../../schema/v/code/user.js";
import {textarea, markdown} from "../../../schema/v/io/io.js";
import {tree_sql, child, tree_options, node_value, sql, node, operation} from "../../../schema/v/tree/tree.js";
import {panel, panel_options, cycle} from "../../../schema/v/zone/zone.js";
import {label} from "../../../schema/v/code/questionnaire.js";

//
//Force the correct version of authoriser to compile
import {authoriser_url} from "../../../authoriser/v/code/authoriser.js";

///The structure of a node value
interface assignment_value extends node_value{
    //
    //Detailed description of a node that hold unstructured wayforward ideas and
    //generated from morning prenary presentataions  
    description:string,
    //
    //The sorting order
    sorter:number,
    //
    //Number of immediate structured sub-assignments derived from the detailed 
    // descriptions -- useful in morning presentations.
    child_count:number,
    //
    //Status of the assignment: fully completed, partially completed, not attempted
    status:'yes'|'no'|'partial',
    //
    //Number of new additions to the current subtree
    newsflash:number
}
//
//A root assignment that has no intern yet, e.g., {assignment: 939, name: 'Juma'}
type lone_root = {
    assignment: number|string,
    name: string
}
//
//A mutall_users user, e.g., {user: 1342, name: 'juma', full_name: 'Immanuel Juma'}
type mutall_user = {
    user: number|string,
    name: string,
    full_name: string|null
}
//
//The intern suggested for a root: an existing intern's number, e.g., 21, or a
// new intern named after the root, on an existing user of that name, if any,
// e.g., {intern: 'new', user: {user: 1342, name: 'juma', ...}}
type suggestion = {
    intern: number|'new',
    user?: mutall_user
}
//
//Tracking our research program
export class tracker extends view{
    //
    //Tracker has an sql tree of the assignment type
    public treeview?:tree_assignment;
    //
    //The list view is based on a panel
    public listview?:panel;
    //
    //Define the Tracker visitor, hooked to the div identified by user
    public user:user;
    //
    //The description text area
    public description:description;
    //
    //This device's push subscription, if it asked to be alerted to changes
    public subscription?:PushSubscription;
    //
    //Whether the signed-in intern is a supervisor, who marks assignments as
    // paid, e.g., true for Peter Muraya (intern.is_supervisor). Read once at
    // start; logging in or out reloads the page
    public is_supervisor: boolean = false;
    //
    //The authoriser url is required here to force compiling the authoriser.ts
    constructor(){
        //
        //Tracker is a root applicatioon, so it has no parent in the view hoerarchy 
        //
        //The database to use for tracker_current. Attach it here, so grand children
        // can find it
        super(undefined, {dbname:'tracker_current'});
        //
        //Set the user/login/logut subsystem
        this.user = new user(authoriser_url, undefined, this, {anchor:'#user'});
        //
        //Add the description text area io
        this.description = this.get_description();
        //
        //Let the header's menu (on phones) close itself when used
        this.wire_header_menu();
    }
    //
    //Returns the decsription taext area element of tracker
    get_description():description{
        // 
        //The element serving as the proxy of this text area io
        const  proxy:HTMLElement = this.get_element('description');
        //
        //Construct and return the text area element
        return new description(proxy, this);
    }
    //
    //Open or close the header's menu (≡) on phones, e.g., to reach Mark as
    // Visited. With open given, set it; otherwise switch it. The rarely used
    // header items show only while it is open (see tracker.css)
    toggle_header_menu(open?: boolean): void {
        //
        //The header and its menu button
        const header: HTMLElement|null = document.getElementById('header');
        const toggle: HTMLElement|null = document.getElementById('header_toggle');
        if (!header || !toggle) return;
        //
        //Open or close it, and say so to screen readers
        const now_open: boolean = open ?? !header.classList.contains('menu_open');
        header.classList.toggle('menu_open', now_open);
        toggle.setAttribute('aria-expanded', String(now_open));
    }
    //
    //Close the header's menu once one of its items is used, or Esc is pressed.
    // Why: the menu is a passing step, e.g., tap ≡, then Mark as Visited
    wire_header_menu(): void {
        //
        //Using an item closes the menu
        for (const item of Array.from(document.querySelectorAll<HTMLElement>('#header .menu_item'))) {
            item.addEventListener('click', (): void => this.toggle_header_menu(false));
        }
        //
        //Esc closes it too
        document.addEventListener('keydown', (evt: KeyboardEvent): void => {
            if (evt.key === 'Escape') this.toggle_header_menu(false);
        });
    }
    //
    //Whether the signed-in intern is a supervisor, e.g., true for Peter Muraya
    // (21); false if no one is signed in
    async read_supervisor(): Promise<boolean> {
        //
        //Without a signed-in intern there is no supervisor
        const intern: number|undefined = this.user.iuser?.user;
        if (!intern) return false;
        //
        //Read the intern's supervisor flag
        const sql: string = `select is_supervisor from intern where intern = ${Number(intern)}`;
        const rows: Array<{is_supervisor: number|string}> = await this.exec_php('database', [this.dbase!.name, false], 'get_sql_data', [sql]);
        return rows.length > 0 && Number(rows[0].is_supervisor) === 1;
    }
    //
    //Pay the given intern, in full, for the given assignments that are due, and
    // settle them, e.g., 750 to Joy (22) for [917, 918]. Returns the amount paid.
    // Why one helper: the Payments due screen and the Mark as Paid menu item pay
    // the same way. Only due assignments count (see the payment_due view), so
    // nothing is paid twice
    async record_payment(intern: number, ids: Array<number>): Promise<number> {
        //
        //Only a supervisor records payments
        if (!this.is_supervisor) throw new mutall_error('Only a supervisor can record payments');
        //
        //The database and the assignments asked for, as whole numbers
        const dbname: string = this.dbase!.name;
        const keys: Array<number> = ids.filter((id: number): boolean => Number.isInteger(id));
        if (keys.length === 0) throw new mutall_error('There is nothing to pay');
        //
        //Of those, the ones due to this intern, with their fees, e.g., 500 and 250
        const due_sql: string = `
            select assignment, amount from payment_due
            where intern = ${Number(intern)} and assignment in (${keys.join(', ')})`;
        const due: Array<{assignment: number|string, amount: number|string}> = await this.exec_php('database', [dbname, false], 'get_sql_data', [due_sql]);
        if (due.length === 0) throw new mutall_error('None of these assignments is due for payment');
        //
        //The total to pay, e.g., 750
        const total: number = due.reduce((sum: number, row): number => sum + Number(row.amount), 0);
        //
        //Record the payment, at this moment. Why a known moment: it identifies the
        // payment, with the intern, so it can be found again in the next step
        const moment: string = this.treeview!.stamp();
        await this.exec_php('database', [dbname, false], 'query', [
            `insert into payment (intern, amount, date) values (${Number(intern)}, ${total}, '${moment}')`
        ]);
        const found: Array<{payment: number|string}> = await this.exec_php('database', [dbname, false], 'get_sql_data', [
            `select payment from payment where intern = ${Number(intern)} and date = '${moment}'`
        ]);
        const payment: number = Number(found[0].payment);
        //
        //Settle the assignments it pays for. Setting modified_date to itself keeps
        // the database from stamping it, so paying is not reported as news
        const settled: string = due.map((row): number => Number(row.assignment)).join(', ');
        await this.exec_php('database', [dbname, false], 'query', [
            `update assignment set payment = ${payment}, modified_date = modified_date
            where assignment in (${settled}) and payment is null`
        ]);
        return total;
    }
    //
    //Show the Payments due screen: for each intern, the finished assignments
    // with a fee that are not yet paid, their total, and a button to pay it, e.g.,
    // "eric mungai: 8 assignments, Pay KSh 2,750". Supervisors only
    async show_payments_due(): Promise<void> {
        //
        //Find or make the dialog, then draw the list in it and show it
        let dialog: HTMLDialogElement|null = document.getElementById('payments_due_dialog') as HTMLDialogElement|null;
        if (!dialog) {
            dialog = this.create_element('dialog', document.body, {id: 'payments_due_dialog'});
        }
        await this.draw_payments_due(dialog);
        if (!dialog.open) dialog.showModal();
    }
    //
    //Draw the payments due into the given dialog, grouped by intern, e.g., a
    // heading "Joy", her due assignments with fees and dates, and "Pay KSh 750"
    async draw_payments_due(dialog: HTMLDialogElement): Promise<void> {
        //
        //Read what is due, intern by intern
        const sql: string = 'select assignment, name, amount, end_date, intern, intern_name from payment_due order by intern_name, end_date';
        const rows: Array<{assignment: number|string, name: string, amount: number|string, end_date: string, intern: number|string|null, intern_name: string|null}> = await this.exec_php('database', [this.dbase!.name, false], 'get_sql_data', [sql]);
        //
        //Start afresh, with a heading and a close button
        dialog.innerHTML = '';
        const head: HTMLElement = this.create_element('div', dialog, {className: 'due_head'});
        this.create_element('h2', head, {textContent: 'Payments due'});
        const close: HTMLButtonElement = this.create_element('button', head, {textContent: 'Close'});
        close.onclick = (): void => dialog.close();
        //
        //Say so when nothing is due
        if (rows.length === 0) {
            this.create_element('p', dialog, {textContent: 'Nothing is due: every finished assignment with a fee has been paid.'});
            return;
        }
        //
        //Group the rows by intern, e.g., {"20": [...], "22": [...]}; rows whose
        // root has no intern are grouped under "none"
        const groups: Map<string, typeof rows> = new Map();
        for (const row of rows) {
            const key: string = row.intern === null ? 'none' : String(row.intern);
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key)!.push(row);
        }
        //
        //Draw each intern's section
        for (const [key, items] of groups) {
            this.draw_intern_due(dialog, key, items);
        }
    }
    //
    //Draw one intern's due assignments, with the total and a button to pay it,
    // e.g., "Joy — 2 assignments", rows of name, fee and date, "Pay KSh 750"
    draw_intern_due(dialog: HTMLDialogElement, key: string, items: Array<{assignment: number|string, name: string, amount: number|string, end_date: string, intern: number|string|null, intern_name: string|null}>): void {
        //
        //The section and its heading, e.g., "Joy · 2 assignments"
        const section: HTMLElement = this.create_element('section', dialog, {className: 'due_intern'});
        const who: string = key === 'none' ? 'No intern linked' : String(items[0].intern_name);
        this.create_element('h3', section, {textContent: `${who} · ${items.length} assignment${items.length === 1 ? '' : 's'}`});
        //
        //A row per assignment: name, finished date and fee
        const table: HTMLTableElement = this.create_element('table', section, {});
        for (const item of items) {
            const tr: HTMLTableRowElement = this.create_element('tr', table, {});
            this.create_element('td', tr, {textContent: item.name});
            this.create_element('td', tr, {className: 'due_date', textContent: String(item.end_date)});
            this.create_element('td', tr, {className: 'due_amount', textContent: Number(item.amount).toLocaleString()});
        }
        //
        //The total, and the button that pays it in full. Without an intern there
        // is no one to pay: say how to fix it instead
        const total: number = items.reduce((sum: number, item): number => sum + Number(item.amount), 0);
        if (key === 'none') {
            this.create_element('p', section, {className: 'due_note', textContent: `KSh ${total.toLocaleString()} is due, but these assignments' root has no intern. Link the root to an intern in workplan first.`});
            return;
        }
        const pay: HTMLButtonElement = this.create_element('button', section, {className: 'due_pay', textContent: `Pay KSh ${total.toLocaleString()}`});
        pay.onclick = async (): Promise<void> => {
            //
            //Pay, then redraw the list, which no longer shows what was paid
            pay.disabled = true;
            const ids: Array<number> = items.map((item): number => Number(item.assignment));
            const paid: number = await this.record_payment(Number(key), ids);
            await this.draw_payments_due(dialog);
            this.create_element('p', dialog, {className: 'due_done', textContent: `Paid KSh ${paid.toLocaleString()} to ${who}.`});
        };
    }
    //
    //Mark all the nodes as visited by the current user
    async mark_as_visited():Promise<void>{
        //
        //Serach for user in teh view hierarchy
        const user:user|undefined = search_user(this);
        //
        //Discontinue if the user is not logged in
        if (!(user?.iuser?.user)) throw new mutall_error('Please sign up to access this feature');
        //
        //Formulate the select into sql that puts as may records in teh visti table
        //as there are assignments, all stamped withe the (default) todays date/time.
        //Why "insert ignore": a visit in the same second already exists if the
        //button is pressed twice quickly, and is just as good
        const sql:string = `
        insert ignore into visit
            (intern, assignment)
        select
            ${user.iuser!.user},
            assignment.assignment
        from
            assignment
        `;
        await this.exec_php('database', [this.treeview!.dbname], 'query', [sql]);
        //
        //Redraw the tree, so that its new-item counts disappear, keeping the open
        // nodes open, e.g., Joe and his open children. The redrawn tree is the
        // confirmation, so no message is shown
        await this.treeview!.reload();
    }
    //
    //Close every open node, so that only the root assignments show, e.g.,
    // after working deep inside Joe's and Divan's branches. Why: closing them
    // one by one is slow, especially on a phone. Loaded children stay loaded, so
    // reopening a node is immediate
    close_all(): void {
        //
        //Every node of the tree is a details element inside the tree's anchor,
        // e.g., #treeview; close each one
        for (const node of Array.from(document.querySelectorAll<HTMLDetailsElement>('#treeview details'))) {
            node.open = false;
        }
        //
        //Show the top of the tree
        document.getElementById('treeview')?.scrollTo({top: 0});
    }
    //
    //Toggle the display of the unique identifiers, i.e., primary keys, associated
    //with a child node
    async toggle_ids(button:HTMLElement):Promise<void>{
        //
        //To the toggling
        button.classList.toggle('show_ids');
        //
        //Show or hide the ids. Every node carries its id, so nothing needs to be
        // redrawn
        this.treeview!.show_ids = button.classList.contains('show_ids');
    }
    //
    //Start the installable app (PWA) parts: register the service worker, clear
    //the alerts of changes the user is now seeing, and show the "Alert me to
    //changes" button if this device is not yet subscribed. Why it never throws:
    //the tracker must work even where these parts cannot, e.g., an old browser
    async start_pwa():Promise<void>{
        //
        //Discontinue if the browser has no service workers
        if (!('serviceWorker' in navigator)){
            return;
        }
        //
        //Register the worker and read this device's subscription, if any
        try{
            const registration:ServiceWorkerRegistration = await navigator.serviceWorker.register('./tracker_worker.js');
            //
            //Check for a newer worker now. Why: a phone kept running an old
            //worker after tracker_worker.js changed, so the change only arrived
            //later; a failed check is harmless, as the old worker keeps working
            registration.update().catch(():void => {});
            const existing:PushSubscription|null = await registration.pushManager.getSubscription();
            this.subscription = existing === null ? undefined : await this.confirm_subscription(existing);
            //
            //Clear the alerts now, and whenever the user comes back to the page
            await this.clear_alerts(registration);
            document.addEventListener('visibilitychange', async ():Promise<void> => {
                if (document.visibilityState === 'visible'){
                    await this.clear_alerts(registration);
                }
            });
        }
        catch(error){
            console.error('The tracker service worker failed to start:', error);
        }
        //
        //Show the subscribe button only where it is needed
        this.show_alert_button();
    }
    //
    //Return the browser's subscription once the server holds it for the
    //logged-in intern, or undefined if it cannot be saved, so that the "Alert
    //me" button shows again. Why resend on every load: the browser may hold a
    //subscription the server never saved, e.g., when saving failed, and a
    //different intern may now be logged in on this device. (Saving again only
    //updates the same row.) With nobody logged in, the subscription is kept
    async confirm_subscription(subscription:PushSubscription):Promise<PushSubscription|undefined>{
        //
        //Keep it as it is if nobody is logged in
        const intern:number|undefined = this.user.iuser?.user;
        if (!intern){
            return subscription;
        }
        //
        //Save it on the server, reporting a failure only in the console
        try{
            await this.call_server('tracker', 'subscribe', [intern, subscription.toJSON()]);
            return subscription;
        }
        catch(error){
            console.error('The alert subscription could not be confirmed:', error);
            return undefined;
        }
    }
    //
    //Clear the dot on the app's icon and close the tracker's notifications,
    //since the user is now looking at the changes, e.g., after reopening the
    //tracker from its icon
    async clear_alerts(registration:ServiceWorkerRegistration):Promise<void>{
        //
        //Clear the dot where the Badging API exists
        if ('clearAppBadge' in navigator){
            await navigator.clearAppBadge().catch(():void => {});
        }
        //
        //Ask the worker to close the notifications and restart its count. Why
        //the worker: it alone knows the tags of those the browser has lost
        //track of, e.g., "tracker_changed_2" (see the worker's clear_alerts)
        registration.active?.postMessage({type:'clear_alerts'});
    }
    //
    //Show the "Alert me to changes" button only if this device can receive
    //pushes and has not subscribed yet
    show_alert_button():void{
        //
        //Get the button; a page without it has nothing to show
        const button:HTMLElement|null = document.querySelector('#alert_me');
        if (button === null){
            return;
        }
        //
        //Hide it if pushes are not possible or already subscribed
        const possible:boolean = 'serviceWorker' in navigator && 'PushManager' in window;
        button.hidden = !possible || this.subscription !== undefined;
    }
    //
    //Subscribe this device to alerts of changes to the tracker, from the
    //"Alert me to changes" button. The user must be logged in, so that the
    //subscription belongs to someone, e.g., intern 21
    async subscribe():Promise<void>{
        //
        //Ask the user to log in first. (The tracker's login gives the intern
        //number, e.g., 21, not the mutall_users user number; the tracker's
        //server class finds the user)
        const intern:number|undefined = this.user.iuser?.user;
        if (!intern){
            myalert('Please log in first, then click "Alert me to changes" again');
            return;
        }
        //
        //Ask for permission to show notifications
        const permission:NotificationPermission = await Notification.requestPermission();
        if (permission !== 'granted'){
            myalert('Alerts need permission to show notifications; it was not given');
            return;
        }
        //
        //Subscribe with the server's public key, and save the subscription on
        //the server for this intern. Why userVisibleOnly:
        //browsers require every push to show a notification
        let subscription:PushSubscription|undefined;
        try{
            const registration:ServiceWorkerRegistration = await navigator.serviceWorker.ready;
            const key:string = await this.call_server('schema', 'push_public_key', []);
            subscription = await registration.pushManager.subscribe({
                userVisibleOnly:true,
                applicationServerKey:tracker.key_bytes(key)
            });
            await this.call_server('tracker', 'subscribe', [intern, subscription.toJSON()]);
        }
        //
        //Tell the user why it failed, e.g., the server is down, or a private
        //window, which has no push service. Cancel the browser's subscription,
        //if made, so that the browser and the server agree
        catch(error:any){
            await subscription?.unsubscribe().catch(():void => {});
            myalert(`Alerts could not be set up: ${error?.message ?? error}`);
            return;
        }
        //
        //Remember it, and hide the button
        this.subscription = subscription;
        this.show_alert_button();
        myalert('This device will now be alerted when the assignments change');
    }
    //
    //Convert a URL-safe base 64 key to the bytes that pushManager.subscribe()
    //expects, e.g., "BCLI..." gives 65 bytes
    static key_bytes(key:string):Uint8Array<ArrayBuffer>{
        //
        //Restore the standard base 64 letters and padding
        const padding:string = '='.repeat((4 - key.length % 4) % 4);
        const base64:string = (key + padding).replace(/-/g, '+').replace(/_/g, '/');
        //
        //Decode the text to bytes
        const text:string = atob(base64);
        const bytes:Uint8Array<ArrayBuffer> = new Uint8Array(text.length);
        for (let i:number = 0; i < text.length; i++){
            bytes[i] = text.charCodeAt(i);
        }
        return bytes;
    }
    //
    //Tell the server that the assignments have changed, so that it alerts the
    //other subscribed devices, e.g., after saving a description. Why it is not
    //awaited and never throws: the user's saving must not wait for, or fail
    //because of, the alerts
    notify_change():void{
        //
        //Name this device, so that it is not alerted to its own change
        const sender:string|undefined = this.subscription?.endpoint;
        //
        //Call the server, only logging a failure, e.g., the server is down
        this.call_server('tracker', 'changed', [sender]).catch((error:unknown):void => {
            console.error('The tracker could not alert the others:', error);
        });
    }
    //
    //Initialize the sql driver
    override async initialize():Promise<void>{
        //
        //Tracker uses the assignment database; open it
        this.dbase = await this.open_dbase('tracker_current');
        //
        //Find out whether the signed-in intern is a supervisor, and offer the
        // Payments due screen only to supervisors
        this.is_supervisor = await this.read_supervisor();
        const due_button: HTMLElement|null = document.getElementById('payments_due');
        if (due_button) due_button.hidden = !this.is_supervisor;
        //
        //Construct and initialize the tree of type assignment
        //
        //Anchor the tree to the div with id="treeview" instead of document.body
        const anchor = document.querySelector("#treeview") as HTMLElement;
        //
        //Fetch the the file containing the sql for retrieving children
        const response:Response = await fetch('tracker.sql');
        //
        //Retrieve the sql for supportin the tree view
        const treeviewsql:string = await response.text();
        //
        // Create a tree of nodes from the SQL string and hook it to the anchor. The row
        //index  field is assignment -- the primary key. The parent row index field 
        // in the SQL is 'parent' and 'sorter' is the sorting order column
        this.treeview = new tree_assignment(this, treeviewsql, {
            //
            //The tree view anchor
            anchor:anchor,
        });
        //
        //Initialize the driver, thus setting the hierarchical entity and other
        //zone related matters
        await this.treeview.initialize();
        //
        //Start the installable app (PWA) parts: the service worker, the alerts
        await this.start_pwa();
    }
    //
    //Review the tree hierarchy
    async review():Promise<void>{
        //
        // Review the driver
        await this.treeview!.review();
    }
    
}
//
//The child node that helps us to track assignments
export class task extends child{
    //
    constructor(public value: assignment_value, parent_node:node, public tree:tree_assignment){
        //
        super(value, parent_node);
    }
    //
    //When you mouseover this assignment tree node, its description is displayed 
    // by the description text area element on Tracker
    override async onmouseenter(evt?:MouseEvent):Promise<void>{
        //
        //Get the description textarea io from tracker
        const io:textarea = this.tree.tracker.description;
        //
        //Abort the hovering if the is locked in edit mode
        if (io.mode === 'edit') return; 
        //
        //Set the description value (of tracker) to this nodes decsription value
        io.value = this.value.description; 
    }
    //
    //Override the onclick event of a node, so we can populate the list view using
    // children of the given node.
    public override async onclick(operation: 'open'|'select', evt: Event): Promise<boolean>{
        //
        //Perform the default onclick operation of selection the node
        const done:boolean = await super.onclick(operation, evt);
        //
        //Then proceed only if we have selected a node...
        if (operation!=='select' || !done) return done;
        //
        //The root of this node, whose intern (through workplan) is paid for any
        //paid assignment below it, e.g., the root "Joy" of "Tracker of Our
        //Assignments". (A lineage runs from this node up to its root)
        const root_id: number = Number(this.lineage[this.lineage.length - 1].id);
        //
        //Formulate the desired sql to drive the list view. Besides the
        //assignment's own columns, it shows, for each child, the agreed fee
        //(amount), the intern to be paid (payee: the root's intern) and the
        //date it was paid, if it was (paid). Payee and paid are computed, so
        //they are never written (see remove_computed)
        const sql = `
select
    assignment,
    #
    #Select parent but hide it. No. Hide it using the options as that does not
    #interfere with the name of the column
    parent,
    name,
    description,
    sorter,
    start_date,
    modified_date,
    end_date,
    amount,
    (
        select intern.name
        from workplan join intern on intern.intern = workplan.intern
        where workplan.assignment = ${root_id}
        limit 1
    ) as payee,
    (
        select date(payment.date)
        from payment
        where payment.payment = assignment.payment
    ) as paid
from
    assignment
where
    parent = ${this.id}
order by
    sorter
`;
        //The primary key field name is 'assignment'
        const row_index:string = 'assignment';
        //
        //The anchor for the panel is 'listview' 
        const anchor: HTMLElement = this.get_element('listview');
        //
        //The parent of the panel is this task 
        const parent: view | undefined = this;
        //
        //Options for the list view panel
        const options: panel_options = {}
        //
        //Hide the technical columns, so the table shows only what a person
        //reads: name, description and start date. Why hidden, not dropped:
        //the creator still needs the parent and sorter to place a new child,
        //and finishing a task (its end date) is done with the tree's tick box.
        //(The modified date is stamped by the database)
        options.ticks = [
            ['parent', {hidden:true}],
            ['sorter', {hidden:true}],
            ['modified_date', {hidden:true}],
            ['end_date', {hidden:true}]
        ];
        //
        //Add the option for initializing the creator panel (of the list view) and
        //refreshing the tree view after reviews
        options.on_after_review = async (p:panel, cycle:cycle)=>await this.on_after_review(p, cycle);
        //
        //Let the tree check or modify the labels of every record before it is written
        options.on_before_write = async (labels)=>await this.tree.on_before_write(labels);
        //
        //Clear the list view
        anchor.innerHTML='';
        //
        //Use the sql to define a panel anchored at the listview element
        this.tree.tracker.listview = new panel(row_index, sql, anchor, parent, options);
        //
        //Review the panel's data
        await this.tree.tracker.listview.review();
        //
        //Edit this task's description
        await this.tree.tracker.description.edit(this);
        //
        return true;
    }
    //
    //After reviewing the list view panel, reset the parent and sorter ios of its
    //creator margin, so that new records are added as the last children of this
    //task
    async on_after_review(panel:panel, cycle:cycle):Promise<void>{
        //
        //The records being inserted are children of this task.
        const parent_id:basic_value = this.id;
        //
        //Set the parent io of the panel's creator margin
        panel.creator.set_io('parent', parent_id);
        //
        //Set the sorting order of the next new child
        panel.creator.set_io('sorter', this.get_next_sorter(panel));
        //
        //After a save (not the first review), show the new or edited children
        // in the tree and update the summaries of this task and its ancestors,
        // without rebuilding the tree
        if (cycle.type==='initial') return;
        //
        //Record my visit to the children shown in the list view, so that my
        // change is news to the others but not to me. Why all of them: the panel
        // does not say which row was saved, and all its rows are on screen, e.g.,
        // the 3 children of "mytest". Why first: the children rebuilt next then
        // show no news. (The tick marks of the panel's orientation axis are the
        // children's primary keys)
        const keys: Array<number> = (panel.axes[panel.orientation].ticks ?? []).map((tick): number => Number(tick.mark));
        await this.tree.record_visits(keys);
        //
        //Show the new or edited children, and update the summaries of this task
        // and its ancestors
        await this.rebuild_children();
        await this.tree.update_nodes(this.lineage);
        //
        //Alert the other users
        this.tree.tracker.notify_change();
    }
    //
    //Returns the sorting order that places a new child after the last child of
    // this task. The children are read from the given (list view) panel rather
    // than from this node, as the panel reflects the database after every review
    // while this node's children go stale when the tree is refreshed
    get_next_sorter(panel:panel):number{
        //
        //The tick marks of the panel's orientation axis are the primary keys of
        // the children
        const keys:Array<string> = (panel.axes[panel.orientation].ticks ?? []).map(tick=>tick.mark);
        //
        //Get the sorting orders of the children
        const sorters:Array<number> = keys.map(key=>Number(panel.get_value(Number(key), 'sorter')));
        //
        //The new child goes one after the last; if there are no children, it is
        // the first, at 0 (as in the crud operations of the tree)
        return sorters.length===0 ? 0 : Math.max(...sorters)+1;
    }
}
//
//The type of tree used for modelling the assignment hierarchy
export class tree_assignment extends tree_sql{
    //
    constructor(
        //The assignment tree was designed to support the Tracker app.
        public tracker:tracker,
        //
        //The sql that returns the nodes of this tree. Typically this is read from 
        //the sql file, tracker.sql
        treeview:string,
        //
        options?: tree_options
    ){
        //
        //Compile the sqls for this assignment
        //
        //
        //The sql for the driving the editor panel has 3 fields: primary key,
        // name and description. The exact form of the sql depends on whether
        //we are inseting or updating records. Note that the parent and sorting 
        // fields are hidden
        const editor:string = 'select assignment, name, description, parent, sorter, modified_date from assignment'
        //
        //The query for driving the list view, thus expossing more ields than a node
        //can accomodate
        const listview:string = 'select assignment, name, description, parent, sorter, modified_date from assignment order by sorter asc';
        //
        //Now put the sql pieces together
        const sql:sql = { treeview, listview, editor}
        //
        //The dabase and entity names that this node represent are 'tracker' and 'assignment
        //The column in the sql used as the row index is 'assignment'
        //The column in the sql used as the parent row inde is 'parent'
        //The column used for soring children  is 'sorter'
        super('tracker_current', 'assignment', sql, 'assignment', 'parent', 'sorter', tracker, options);
    }
    //
    //Create a child (task) node
    create_child(value:assignment_value, parent_node:node):task{
        return new task(value, parent_node, this);
    }
    //
    //Get the edited node value of the identofied noe;s pirmary key of this tree, 
    // given the input panel
    get_edited_value(id:number, panel:panel):assignment_value{
        //
        //The node value has a minimum of 4 components: key, name, sorter and description
        //There may be more components depending on the node_value's extension
        //
        //Apply the get_value function to get the minimum 4 field values
        //
        //Get the name field value
        const name:string = panel.get_value(id, 'name');
        //
        //Get the sorter field value
        const sorter:number = Number(panel.get_value(id, 'sorter'));
        //
        //Get the description
        const description:string = panel.get_value(id, 'description');
        //
        //Compile the value components into a unified value structure. NB. For a
        // new node (a) the number of children is 0 and (b) the completion
        // statis is no, and it is the only one that is new  
        // number of children
        const value:assignment_value = {id, name, sorter, description, child_count:0, status:'no', newsflash:1};
        //
        //Return the value
        return value;        
    }
    //
    //Returns an sql that selects the children of a given parent assignment node and
    // intern, ordered by the sorter field. For the assignment case, the sql was read
    // from an external ready to be completed with the id
    override get_conditioned_sql(assignment:number|undefined):string{
        //
        //There is no selection; we want the children of the parent
        return this.fill_sql(assignment, undefined);
    }
    //
    //Returns an sql that selects the identified assignments, wherever they are
    // in the tree. All subtrees are built (i.e., the parent is null) and the
    // selection picks the listed ones
    override get_selection_sql(ids:Array<number>):string{
        //
        return this.fill_sql(undefined, ids);
    }
    //
    //Fill in the parameters of the tree view sql: the parent, the logged in
    // intern and the selection
    fill_sql(parent:number|undefined, selection:Array<number>|undefined):string{
        //
        //Compile the string to replace the parent with
        const parent_str:string = parent==undefined ? 'null': String(parent);
        //
        //Access the intern's primary key from user data.
        const intern_number:number|undefined = this.tracker.user.iuser?.user;
        //
        //If the intern is undefined, then use the 'null'; othersise use the string version of the number
        const intern_str:string = intern_number===undefined ? 'null': String(intern_number);
        //
        //The selection is a quoted, comma separated list of the ids, or null. (The
        // ids are numbers, so they need no escaping)
        const selection_str:string = selection===undefined ? 'null' : `'${selection.map(id=>Number(id)).join(',')}'`;
        //
        //Replace the parameters
        return this.sql.treeview
            .replace(':parent', parent_str)
            .replace(':intern', intern_str)
            .replace(':selection', selection_str);
    }

    //
    //Complete the design of a node for this tree. For instance, in the case of 
    // the assignment tree, the following extra node fields are needed: the
    // children of a node, the completed assigments, access to description on 
    // hover, etc.  
    override complete_node(node:child, value:assignment_value):void{
        //
        //
        //Destructure the assignment node value
        //(The child node constructor has already set the name and sorter)
        const {child_count, status, newsflash: new_count} = value;
        //
        //Name the menu button (≡), the summary's first item, so that it reads
        // as a button on hovering. (tracker.css moves it to the end of the row)
        const menu_button: Element|null = node.summary.firstElementChild;
        if (menu_button instanceof HTMLElement) menu_button.title = 'Menu';
        //
        //Show the number of children if necessary
        if (child_count>0) this.create_element('span', node.summary, {className:'children', textContent: `(${child_count})` });
        //
        //Mark a node with no children as empty from the start, so that it does
        //not show the open symbol (see tree.css). Why here: the tree only learns
        //a node's children when it is first opened, but the count is known now
        if (child_count===0) node.details.classList.add('empty');
        //
        //Create a checkbox and use the status to mark it, unless the node is
        // partially completed. (Do not return early for partial nodes, as the
        // newsflash below must be shown for every node; otherwise news would
        // appear to stop propagating at partially completed ancestors)
        if (status!=='partial'){
            //
            //The completed status is either yes or no. Create a checkbox for it
            const checkbox:HTMLInputElement = this.create_element('input', node.summary, {type:'checkbox'});
            //
            //The box is either checked or not, depending on the completed status
            if (status==='yes') checkbox.checked=true; else checkbox.checked=false;
            //
            //If this is a parent node, the checkbox cannot be set manually
            if (child_count>0) checkbox.disabled= true;
            //
            //The checkbox can be set manually and an event listener attached 
            else {
                checkbox.disabled=false;
                //
                checkbox.onchange = async ()=>await this.onfinish(node, checkbox.checked)
            }    
        }    
        //
        //If a newsflash needs to bereported...
        if (new_count>0) {
            //
            //Show the count of new assignments here and below, e.g., 3
            const count: HTMLElement = this.create_element('span', node.summary, {className: 'newsflash', textContent: `${new_count}`});
            count.title = `${new_count} new here and below. Tap to mark this assignment as seen`;
            //
            //Tapping the count marks this assignment as seen. Why stop the event:
            // a click in a node's row would otherwise open or select the node
            count.onclick = async (evt: MouseEvent): Promise<void> => {
                evt.stopPropagation();
                evt.preventDefault();
                await this.mark_seen(node);
            };
        }
    }
    //
    //Mark the given assignment as seen by the logged in intern, without changing
    // it, e.g., after reading someone else's new description of "mytest". Only
    // this node is marked; new assignments below it keep their counts until they
    // are seen. Why: a change by others stays news until its reader says so
    async mark_seen(node: child): Promise<void> {
        //
        //A visit needs a logged in intern
        if (!this.tracker.user.iuser?.user) {
            myalert('Please log in to mark assignments as seen');
            return;
        }
        //
        //Record my visit to the node
        await this.record_visits([Number(node.id)]);
        //
        //Recalculate the counts of the node and its ancestors, e.g., Joe's 31
        // becomes 30, without rebuilding the tree
        await this.update_nodes(node.lineage);
    }
    //
    //Another node may be selected only when we are done with the description
    // of the node being edited, i.e., it has no unsaved changes
    override async may_select(next:child):Promise<boolean>{
        //
        return await this.tracker.description.may_leave(next);
    }
    //
    //Before an assignment record is written, ensure that its description is
    // not empty, as every assignment must have one, then check the labels as
    // any sql tree does
    override async on_before_write(labels:Array<label>):Promise<void>{
        //
        //Find the description label, if any.
        const label:label|undefined = labels.find(([, ename, cname])=>ename==='assignment' && cname==='description');
        //
        //An empty description is not allowed. (The questionnaire treats an empty
        // string as null)
        if (label && String(label[0] ?? '').trim()==='')
            throw new mutall_error('Please enter a description; an assignment cannot be saved without one');
        //
        //Leave the modification date to the database
        this.remove_modified_date(labels);
        //
        //Never write the list view's computed columns
        this.remove_computed(labels);
        //
        //Check for duplicate names, etc.
        await super.on_before_write(labels);
    }
    //
    //Remove the labels of the list view's computed columns, payee and paid,
    // e.g., [300, 'assignment', 'paid']. Why: they are worked out from workplan
    // and payment, and are not columns of any table, so writing them would fail
    remove_computed(labels: Array<label>): void {
        //
        //The computed columns
        const computed: Array<string> = ['payee', 'paid'];
        //
        //Remove them from the last label to the first, so that removing one does
        // not shift those still to be checked
        for (let i: number = labels.length - 1; i >= 0; i--) {
            if (computed.includes(String(labels[i][2]))) labels.splice(i, 1);
        }
    }
    //
    //Remove any modification date from the given labels. The database stamps
    // assignment.modified_date itself (default current_timestamp on update
    // current_timestamp), with the same clock as the visit dates it is compared
    // with to report news. A written value, e.g., the old one from an editor or
    // the browser's time, would override that stamp, so none may be written
    remove_modified_date(labels:Array<label>):void{
        //
        //Remove the labels from the last to the first, so that removing one does
        // not shift those still to be checked
        for(let i=labels.length-1; i>=0; i--)
            if (labels[i][1]==='assignment' && labels[i][2]==='modified_date') labels.splice(i, 1);
    }
    //
    //After an update, insert or move, record a visit by the logged in intern to
    // each of the given nodes, so that the change is not news to its author,
    // e.g., renaming "mytest" leaves no new-item count on it for me
    override async on_after_upsert(nodes: Array<child>): Promise<void> {
        //
        //Record my visit to each node, so that the change is not news to me
        await this.record_visits(nodes.map((node: child): number => Number(node.id)));
        //
        //Offer to link each node that is now a root without an intern, e.g., a
        // new root "Juma", or a node just promoted to the top
        await this.link_new_roots(nodes);
    }
    //
    //Ask, for each of the given nodes that is a root with no intern, which
    // intern it belongs to, and link it, e.g., the new root "Juma" to a new
    // intern Juma. Why: the intern of a root is paid for the paid assignments
    // below it, so a root without one cannot be paid. Why "no intern" means
    // "new": every root that existed before this check was linked
    async link_new_roots(nodes: Array<child>): Promise<void> {
        //
        //The whole numbers among the nodes' ids, e.g., [939]; without any,
        // there is nothing to check
        const ids: Array<number> = nodes.map((node: child): number => Number(node.id)).filter((id: number): boolean => Number.isInteger(id));
        if (ids.length === 0) return;
        //
        //Read which of them are roots with no workplan row
        const sql: string = `
            select assignment.assignment, assignment.name
            from assignment
            where assignment.assignment in (${ids.join(', ')})
                and assignment.parent is null
                and not exists (
                    select 1 from workplan where workplan.assignment = assignment.assignment
                )`;
        const roots: Array<lone_root> = await this.exec_php('database', [this.dbname, false], 'get_sql_data', [sql]);
        //
        //Ask about each, and link it unless the answer is Not now
        for (const root of roots) {
            const choice: number|'new'|undefined = await this.ask_intern(root);
            if (choice !== undefined) {
                await this.link_root(root, choice);
            }
        }
    }
    //
    //A value made safe to write between single quotes in sql, by doubling its
    // quotes and backslashes, e.g., "O'Neil" gives "O''Neil"
    static quote(value: string): string {
        return value.replace(/\\/g, '\\\\').replace(/'/g, "''");
    }
    //
    //The name of the intern made for the given root: the root's name, trimmed
    // and cut to 20 characters, the width of intern.name, e.g., "Juma"
    static intern_name(root: lone_root): string {
        return String(root.name).trim().substring(0, 20);
    }
    //
    //The intern suggested for the given root's name, matched as the workplan
    // migration matches: the one intern of the same full name (ignoring case
    // and spaces), otherwise the one of the same first name, otherwise a new
    // intern. A new intern reuses a mutall_users user of the same name, if any.
    // E.g., "Muli Palstau" gives 31; "Juma" gives new, on user 1342 (juma)
    async suggest_intern(root: lone_root): Promise<suggestion> {
        //
        //The root's name, quoted for sql, e.g., 'Juma'
        const name: string = tree_assignment.quote(String(root.name));
        //
        //Look for the one matching intern, if any
        const sql: string = `
            select coalesce(
                (
                    select min(intern.intern) from intern
                    where lower(replace(intern.name, ' ', '')) = lower(replace('${name}', ' ', ''))
                    having count(*) = 1
                ),
                (
                    select min(intern.intern) from intern
                    where lower(substring_index(trim(intern.name), ' ', 1)) = lower(trim('${name}'))
                    having count(*) = 1
                )
            ) as intern`;
        const matches: Array<{intern: number|string|null}> = await this.exec_php('database', [this.dbname, false], 'get_sql_data', [sql]);
        if (matches.length > 0 && matches[0].intern !== null) {
            return {intern: Number(matches[0].intern)};
        }
        //
        //No intern matches, so suggest a new one, on the user of the same name,
        // if there is one, e.g., juma (1342)
        const new_name: string = tree_assignment.quote(tree_assignment.intern_name(root));
        const users: Array<mutall_user> = await this.exec_php('database', [this.dbname, false], 'get_sql_data', [
            `select user, name, full_name from mutall_users.user where name = '${new_name}'`
        ]);
        return users.length > 0 ? {intern: 'new', user: users[0]} : {intern: 'new'};
    }
    //
    //Ask which intern the given root belongs to, in a dialog that lists every
    // intern and a new one named after the root, with the suggested one chosen,
    // e.g., for "Juma": 'New intern "Juma" (login juma, Immanuel Juma)'. Returns
    // the chosen intern's number, 'new', or undefined for Not now (or Esc)
    async ask_intern(root: lone_root): Promise<number|'new'|undefined> {
        //
        //Read the suggestion, and every intern by name
        const suggestion: suggestion = await this.suggest_intern(root);
        const interns: Array<{intern: number|string, name: string}> = await this.exec_php('database', [this.dbname, false], 'get_sql_data', [
            'select intern, name from intern order by name'
        ]);
        //
        //The dialog, with the question and the choice of interns
        const dialog: HTMLDialogElement = this.create_element('dialog', document.body, {className: 'unsaved_dialog'});
        this.create_element('p', dialog, {textContent: `The new root "${root.name}" has no intern. Which intern does it belong to?`});
        const select: HTMLSelectElement = this.create_element('select', dialog, {className: 'intern_choice'});
        for (const intern of interns) {
            this.create_element('option', select, {value: String(intern.intern), textContent: intern.name});
        }
        //
        //The new intern, with the user it would use, e.g., "(login juma,
        // Immanuel Juma)", or "(new login, no password yet)"
        const user: mutall_user|undefined = suggestion.user;
        const note: string = user
            ? `(login ${user.name}${user.full_name ? `, ${user.full_name}` : ''})`
            : '(new login, no password yet)';
        this.create_element('option', select, {value: 'new', textContent: `New intern "${tree_assignment.intern_name(root)}" ${note}`});
        //
        //Choose the suggested intern
        select.value = String(suggestion.intern);
        //
        //The choices: Not now, and Link
        const bar: HTMLElement = this.create_element('div', dialog, {className: 'unsaved_actions'});
        const later: HTMLButtonElement = this.create_element('button', bar, {textContent: 'Not now'});
        const link: HTMLButtonElement = this.create_element('button', bar, {textContent: 'Link', className: 'primary'});
        //
        //Resolve with the choice made, then remove the dialog
        return new Promise((resolve: (choice: number|'new'|undefined) => void): void => {
            const done = (choice: number|'new'|undefined): void => {
                dialog.close();
                dialog.remove();
                resolve(choice);
            };
            later.onclick = (): void => done(undefined);
            link.onclick = (): void => done(select.value === 'new' ? 'new' : Number(select.value));
            dialog.oncancel = (evt: Event): void => {
                evt.preventDefault();
                done(undefined);
            };
            dialog.showModal();
        });
    }
    //
    //Link the given root to the chosen intern through workplan, first making
    // the intern, and its user, if the choice is a new one, e.g., root 939
    // "Juma" to a new intern Juma on the existing user juma (1342)
    async link_root(root: lone_root, choice: number|'new'): Promise<void> {
        //
        //The intern's number: the one chosen, or that of the new intern
        const intern: number = choice === 'new' ? await this.make_intern(root) : choice;
        //
        //Link the root to the intern. Why "ignore": the link may exist already
        await this.exec_php('database', [this.dbname, false], 'query', [
            `insert ignore into workplan (intern, assignment) values (${intern}, ${Number(root.assignment)})`
        ]);
        //
        //Say so, e.g., '"Juma" now belongs to Juma', and show the payee in the
        // list view
        const rows: Array<{name: string}> = await this.exec_php('database', [this.dbname, false], 'get_sql_data', [
            `select name from intern where intern = ${intern}`
        ]);
        myalert(`"${root.name}" now belongs to ${rows[0]?.name ?? 'intern ' + intern}`);
        await this.tracker.listview?.review();
    }
    //
    //Make an intern named after the given root, on the mutall_users user of the
    // same name, which is made first if there is none, and return the intern's
    // number, e.g., 47 for "Juma" on user 1342. The new user has no password,
    // so cannot log in until one is set. Why read the numbers back by name: the
    // database class reports no new keys, and both names are unique
    async make_intern(root: lone_root): Promise<number> {
        //
        //The intern's name, quoted for sql, e.g., 'Juma'
        const name: string = tree_assignment.quote(tree_assignment.intern_name(root));
        //
        //Make the user, unless one of that name exists
        await this.exec_php('database', [this.dbname, false], 'query', [
            `insert ignore into mutall_users.user (name) values ('${name}')`
        ]);
        //
        //Make the intern on that user, unless an intern of that name exists
        await this.exec_php('database', [this.dbname, false], 'query', [`
            insert into intern (name, user)
            select '${name}', user.user
            from mutall_users.user as user
            where user.name = '${name}'
                and not exists (select 1 from intern where intern.name = '${name}')`
        ]);
        //
        //Read the intern's number
        const rows: Array<{intern: number|string}> = await this.exec_php('database', [this.dbname, false], 'get_sql_data', [
            `select intern from intern where name = '${name}'`
        ]);
        if (rows.length === 0) throw new mutall_error(`The intern "${tree_assignment.intern_name(root)}" could not be made`);
        return Number(rows[0].intern);
    }
    //
    //Record a visit, now, by the logged in intern to each of the given
    // assignments, e.g., [770, 786]. Why: an assignment is news to an intern
    // when it changed after the intern's last visit (see tracker.sql), so every
    // change an intern makes is followed by a visit, and is then not news to
    // that intern, only to the others. Nothing is recorded if no one is logged in
    async record_visits(ids: Array<number>): Promise<void> {
        //
        //Get the logged in intern's primary key, e.g., 21; without one, there is
        // no visitor
        const intern: number|undefined = this.tracker.user.iuser?.user;
        if (!intern) return;
        //
        //Keep only whole numbers, as the ids are written into the sql, e.g.,
        // [770, 786]; without any, there is nothing to record
        const keys: Array<number> = ids.filter((id: number): boolean => Number.isInteger(id));
        if (keys.length === 0) return;
        //
        //Insert one visit per assignment, stamped now by the database. Why
        // "insert ignore": a visit by the same intern to the same assignment in
        // the same second already exists (the visit table's id index is
        // assignment, intern and date), and is just as good, since a change in
        // that second is then not later than the visit
        const sql: string = `
            insert ignore into visit (intern, assignment)
            select ${intern}, assignment.assignment
            from assignment
            where assignment.assignment in (${keys.join(', ')})`;
        await this.exec_php('database', [this.dbname], 'query', [sql]);
    }
    //
    //After the editor writes, or a node is moved, alert the other users
    override async on_after_write():Promise<void>{
        this.tracker.notify_change();
    }
    //
    //Mark the given node finished when its tick box is ticked (its end date
    // becomes now), or not finished when unticked (the end of time,
    // 9999-12-31), e.g., ticking "Develop CV". Finishing is not news: nobody's
    // new-item count rises and no alert is sent
    async onfinish(node:child, checked:boolean):Promise<void>{
        //
        //A paid assignment stays finished: refuse to untick it, and tick its box
        // again. Why: its payment was for finished work
        if (!checked && await this.is_paid(Number(node.id))) {
            const box: HTMLInputElement|null = node.summary.querySelector('input[type=checkbox]');
            if (box) box.checked = true;
            myalert('This assignment has been paid; it stays finished');
            return;
        }
        //
        //The end date: now if ticked, e.g., '2026-12-09 16:05:11'; otherwise the
        // end of time, which means not finished
        const end_date: string = checked ? this.stamp() : '9999-12-31';
        //
        //Write it, keeping the modification date. Why: finishing an assignment
        // is not news, so it must not raise anyone's new-item count (news is a
        // change after a visit, by modified_date; see tracker.sql). Why one
        // statement rather than the questionnaire: the database stamps
        // modified_date on any update unless it is set to itself
        await this.exec_php('database', [this.dbname, false], 'query', [
            `update assignment set end_date = '${end_date}', modified_date = modified_date
            where assignment = ${Number(node.id)}`
        ]);
        //
        //Update the status of the node and its ancestors, e.g., a parent becomes
        // partly finished, without rebuilding the tree. (No alert is sent: it is
        // not news)
        await this.update_nodes(node.lineage);
    }
    //
    //Whether the given assignment has been paid, e.g., true for 627 once its
    // payment is recorded
    async is_paid(id: number): Promise<boolean> {
        const rows: Array<{payment: number|string|null}> = await this.exec_php('database', [this.dbname, false], 'get_sql_data', [
            `select payment from assignment where assignment = ${Number(id)}`
        ]);
        return rows.length > 0 && rows[0].payment !== null;
    }
    //
    //The menu of a node, plus Mark as Paid for supervisors. Why only for them:
    // a supervisor approves and pays the work of interns
    override get_crud_operations(ref: child): Array<choice_option<operation>> {
        const operations: Array<choice_option<operation>> = super.get_crud_operations(ref);
        //
        //Anyone signed in may mark a node, and everything below it, as visited
        if (this.tracker.user.iuser?.user) operations.push({name: 'Mark as Visited', value: new mark_visited(ref)});
        if (this.tracker.is_supervisor) operations.push({name: 'Mark as Paid', value: new mark_paid(ref)});
        return operations;
    }
    //
    //The current moment as a MySQL datetime, in the machine's local time, e.g.,
    //'2026-11-23 15:42:07'. Why here: the slimmed schema no longer has it, and
    //only the tracker needs it, to date a finished assignment
    stamp():string{
        //
        //Pad a number to two digits, as MySQL expects, e.g., 7 gives '07'
        const pad:(value:number)=>string = (value:number):string => String(value).padStart(2, '0');
        //
        //Format the current moment
        const now:Date = new Date();
        return `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
    }
}

//Description is an extension of the markdown io (a text area whose text is
// shown formatted, while being edited as plain Markdown). It shows the
// description of the node being hovered over, and lets the user edit the
// description of the selected node; leaving the text area saves the changes
class description extends markdown{
    //
    //The node whose description is being edited. It is set when editing starts,
    // so that the changes are saved to that node even if, by the time the
    // saving is done, another node has been selected
    public node?:task;
    //
    //The description of the node when editing started, so that OK saves only
    // real changes and Cancel can put the text back
    public original?:string;
    //
    constructor(proxy:HTMLElement, public tracker:tracker){
        super(proxy, tracker);
        //
        //Set the height of the text area to fit that of its parent
        this.textarea.style.height='100%';
        //
        //Add the OK and Cancel buttons. They show only while editing (see
        // tracker.css: the description's data-mode is "edit"). Why buttons:
        // saving whenever the text area lost focus saved by accident, e.g., on
        // clicking elsewhere or opening a menu
        const bar: HTMLElement = this.create_element('div', proxy, {className: 'description_actions'});
        const cancel: HTMLButtonElement = this.create_element('button', bar, {textContent: 'Cancel', title: 'Discard the changes (Esc)'});
        const ok: HTMLButtonElement = this.create_element('button', bar, {className: 'primary', textContent: 'OK', title: 'Save the changes (Ctrl+Enter)'});
        cancel.onclick = (): void => this.cancel();
        ok.onclick = async (): Promise<void> => {
            await this.ok();
        };
        //
        //The same from the keyboard: Ctrl+Enter (Cmd+Enter on a Mac) saves, Esc
        // discards. Enter alone still starts a new line
        this.textarea.onkeydown = async (evt: KeyboardEvent): Promise<void> => {
            if (evt.key === 'Enter' && (evt.ctrlKey || evt.metaKey)) {
                evt.preventDefault();
                await this.ok();
            }
            else if (evt.key === 'Escape') {
                evt.preventDefault();
                this.cancel();
            }
        };
    }
    //
    //Start editing the description of the given node
    async edit(node:task):Promise<void>{
        //
        //(The tree selects another node only after any unsaved changes of the
        // node being edited are saved or discarded; see may_leave)
        //
        //Remember the node being edited
        this.node = node;
        //
        //Show its description, as the node may have been selected without
        // hovering over it first (e.g., by the keyboard)
        this.value = node.value.description;
        //
        //Remember it as shown by the text area (which normalises line breaks),
        // so that OK saves only real changes and Cancel can put it back
        this.original = String(this.value ?? '');
        //
        //Put the description in edit mode and transfer the focus to it
        this.mode = 'edit';
        this.textarea.focus();
    }
    //
    //Returns true if we are done with the node being edited, so that the given
    // (next) node may be selected. With unsaved changes, the user chooses:
    // save them, discard them, or stay to keep editing
    async may_leave(next:child):Promise<boolean>{
        //
        //Any node may be selected if no description is being edited, or if the
        // same node is being selected again
        if (!this.node || this.mode!=='edit' || next===this.node) return true;
        //
        //Without changes there is nothing to decide
        if (String(this.value ?? '')===this.original) return true;
        //
        //Ask what to do with the changes, e.g., "Save" for "mytest"
        const choice: 'save'|'discard'|'stay' = await this.ask_unsaved();
        //
        //Save them, and move on only if they were saved
        if (choice === 'save') return await this.ok();
        //
        //Discard them, and move on
        if (choice === 'discard') {
            this.cancel();
            return true;
        }
        //
        //Stay, to keep editing
        this.textarea.focus();
        return false;
    }
    //
    //OK: save the changes, if any, and finish editing. Returns true if they
    // were saved; if saving fails, the error is reported and editing continues,
    // e.g., for an empty description
    async ok(): Promise<boolean> {
        //
        //Save; a failure has been reported to the user already
        try {
            await this.save_pending();
        }
        catch {
            this.textarea.focus();
            return false;
        }
        //
        //Editing is finished
        this.mode = 'normal';
        return true;
    }
    //
    //Cancel: put back the description as it was when editing started, and
    // finish editing. Nothing is written
    cancel(): void {
        this.value = this.original ?? '';
        this.mode = 'normal';
    }
    //
    //Ask what to do with the unsaved changes of the description being edited,
    // e.g., "The description of mytest has unsaved changes": Save, Discard or
    // Stay. Esc means Stay
    ask_unsaved(): Promise<'save'|'discard'|'stay'> {
        //
        //The dialog, with the question and the three choices
        const dialog: HTMLDialogElement = this.create_element('dialog', document.body, {className: 'unsaved_dialog'});
        const name: string = this.node?.text_span.textContent ?? 'this assignment';
        this.create_element('p', dialog, {textContent: `The description of "${name}" has unsaved changes.`});
        const bar: HTMLElement = this.create_element('div', dialog, {className: 'unsaved_actions'});
        const choices: Array<['save'|'discard'|'stay', string]> = [['stay', 'Stay'], ['discard', 'Discard'], ['save', 'Save']];
        //
        //Resolve with the choice made, then remove the dialog
        return new Promise((resolve: (choice: 'save'|'discard'|'stay') => void): void => {
            const done = (choice: 'save'|'discard'|'stay'): void => {
                dialog.close();
                dialog.remove();
                resolve(choice);
            };
            for (const [choice, label] of choices) {
                //
                //Save is the main choice. (An empty class name is refused by
                // create_element, so the others get none)
                const button: HTMLButtonElement = choice === 'save'
                    ? this.create_element('button', bar, {textContent: label, className: 'primary'})
                    : this.create_element('button', bar, {textContent: label});
                button.onclick = (): void => done(choice);
            }
            dialog.oncancel = (evt: Event): void => {
                evt.preventDefault();
                done('stay');
            };
            dialog.showModal();
        });
    }
    //
    //Save the changes to the description of the node being edited, if any, then
    // update that node and the summaries of its ancestors, without rebuilding
    // the tree
    async save_pending():Promise<void>{
        //
        //Get the node being edited; there is nothing to save without one
        const node:task|undefined = this.node;
        if (!node) return;
        //
        //Get the current text. If it was not changed, there is nothing to save.
        // (Saving anyway would stamp the node as modified and record a visit)
        const text:string = String(this.value ?? '');
        if (text===this.original) return;
        //
        //Save the changes to the database; a failure is reported and thrown
        await this.save_changes(node, text);
        //
        //The saved description is the new starting point
        this.original = text;
        //
        //Update the node (e.g., its description, which is shown on hovering) and
        // the summaries of its ancestors
        await node.tree.update_nodes(node.lineage);
    }
    //
    //Save the given description of the given node to the database
    async save_changes(node:task, text:string):Promise<void>{
        //
        //Collect the labels
        const labels:Array<label> = [...this.collect_description_labels(node, text)];
        //
        //Let the tree check the labels as it does for any other writing of an
        // assignment, e.g., refuse an empty description and leave the
        // modification date to the database
        await node.tree.on_before_write(labels);
        //
        //Write the labels
        const result:'ok'|string = await this.exec_php('questionnaire', [node.tree.dbname], 'load_common', [labels])
        //
        //Check the results
        if (result!=='ok') throw new mutall_error(result);
        //
        //Record my visit to the node after the writing, so that my change is
        // news to the others but not to me
        await node.tree.record_visits([Number(node.id)]);
        //
        //Alert the other users
        this.tracker.notify_change();
    }
    //
    //Collect the labels for updating the description of the given node. (The
    // visit is recorded separately, after the writing)
    *collect_description_labels(node:task, text:string):Generator<label>{
        //
        //Collect the assignment primary key
        yield [node.id, 'assignment', 'assignment'];
        //
        //This label was introducced to sort a hoerarcgical issue with the
        // questionnaire module.
        yield [node.parent_node.id, 'assignment', 'parent'];
        //
        //Collect the description
        yield [text, 'assignment', 'description'];
    }
}
//
//Mark one assignment as paid, from its node menu: pay its fee, in full, to
// the intern of its root, and settle it, e.g., 250 to eric mungai for 627.
// Supervisors only (see tree_assignment.get_crud_operations)
class mark_paid extends operation {
    //
    constructor(ref: child) {
        super(ref);
    }
    //
    //Pay the assignment if it is due; otherwise say why it is not, e.g., "it is
    // not finished yet"
    async exec(): Promise<void> {
        //
        //The tracker, and the assignment's number, e.g., 627
        const tree: tree_assignment = this.ref.tree as tree_assignment;
        const id: number = Number(this.ref.id);
        //
        //Is it due? If so, to whom, e.g., intern 20, eric mungai
        const due: Array<{intern: number|string|null, intern_name: string|null}> = await this.exec_php('database', [tree.dbname, false], 'get_sql_data', [
            `select intern, intern_name from payment_due where assignment = ${id}`
        ]);
        if (due.length === 0) {
            myalert(`"${this.ref.text_span.textContent}" is not due for payment: ${await this.reason(tree, id)}`);
            return;
        }
        if (due[0].intern === null) {
            myalert(`"${this.ref.text_span.textContent}" cannot be paid: its root has no intern. Link the root to an intern in workplan first.`);
            return;
        }
        //
        //Pay it, and say so
        const paid: number = await tree.tracker.record_payment(Number(due[0].intern), [id]);
        myalert(`Paid KSh ${paid.toLocaleString()} to ${due[0].intern_name} for "${this.ref.text_span.textContent}"`);
        //
        //Show the payment date in the list view, if it is showing this
        // assignment's siblings
        await tree.tracker.listview?.review();
    }
    //
    //Why the given assignment is not due, e.g., "it has no fee"
    async reason(tree: tree_assignment, id: number): Promise<string> {
        const rows: Array<{amount: number|string|null, end_date: string, payment: number|string|null}> = await this.exec_php('database', [tree.dbname, false], 'get_sql_data', [
            `select amount, end_date, payment from assignment where assignment = ${id}`
        ]);
        if (rows.length === 0) return 'it no longer exists';
        const row: {amount: number|string|null, end_date: string, payment: number|string|null} = rows[0];
        if (row.payment !== null) return 'it has already been paid';
        if (row.amount === null || Number(row.amount) <= 0) return 'it has no fee';
        if (String(row.end_date).startsWith('9999')) return 'it is not finished yet';
        return 'it is not due';
    }
}
//
//Mark a node, and every assignment below it, as visited by the signed-in
// intern, from its node menu, e.g., Divan and all 35 new items under it. Why:
// tapping a green count marks only that node; this clears a whole branch at once
class mark_visited extends operation {
    //
    constructor(ref: child) {
        super(ref);
    }
    //
    //Record the visits, then redraw the tree, keeping open nodes open
    async exec(): Promise<void> {
        //
        //The tree, and whether someone is signed in to visit
        const tree: tree_assignment = this.ref.tree as tree_assignment;
        if (!tree.tracker.user.iuser?.user) {
            myalert('Please log in to mark assignments as visited');
            return;
        }
        //
        //The node and all below it, e.g., [546, 891, 905, ...] for Divan
        const sql: string = `
            with recursive below (id) as (
                select ${Number(this.ref.id)}
                union all
                select assignment.assignment
                from assignment join below on assignment.parent = below.id
            )
            select id from below`;
        const rows: Array<{id: number|string}> = await this.exec_php('database', [tree.dbname, false], 'get_sql_data', [sql]);
        //
        //Record my visit to each of them
        await tree.record_visits(rows.map((row): number => Number(row.id)));
        //
        //Redraw, so that the counts of this node, its open children and its
        // ancestors drop at once; open nodes stay open
        await tree.reload();
    }
}
