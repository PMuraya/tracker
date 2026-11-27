//
//The tracker's part of the mutall application server. The server loads this
//file on request, e.g., POST /tracker/changed runs method changed() below.
//Every public method of class tracker is callable that way
import {server} from "../../../schema/v/server/server.js";
//
//The tracker on the server. Why the name tracker: the server finds the class
//named after the app, and the file says where it runs (tracker_server)
export class tracker extends server{
    //
    constructor(){
        super();
    }
    //
    //Save a device's push subscription for the given intern, e.g., subscribe(21,
    //{endpoint:"https://...", keys:{...}}) saves it for mutall_users user 1382.
    //Why here: the tracker's login gives the intern number, while subscriptions
    //belong to mutall_users users, and only the tracker knows how they link
    async subscribe(intern:number, subscription:server.subscription):Promise<string>{
        //
        //Find the intern's user
        const [rows] = await server.pool.execute('select user from tracker_current.intern where intern=?', [Number(intern)]);
        const list:Array<any> = rows as Array<any>;
        if (list.length === 0 || list[0].user === null){
            throw new Error(`Intern ${intern} is not linked to a registered user`);
        }
        //
        //Save the subscription under that user
        return await this.push_subscribe('tracker', list[0].user, subscription);
    }
    //
    //Alert every device subscribed to the tracker, except the sender, that the
    //assignments have changed, e.g., changed("https://fcm.googleapis.com/...")
    //gives {sent:2, removed:0}. The client calls it after each saving. The url
    //is relative to the worker, e.g., "tracker.html" opens
    //https://mutall.co.ke/pmuraya/tracker/v/code/tracker.html when hosted, and
    //http://localhost/tracker/v/code/tracker.html on this PC
    async changed(sender?:string):Promise<{sent:number, removed:number}>{
        return await this.push_send('tracker', {
            title:'Tracker',
            body:'Assignments have changed',
            tag:'tracker_changed',
            url:'tracker.html'
        }, sender);
    }
}
