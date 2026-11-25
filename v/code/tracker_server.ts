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
    //Alert every device subscribed to the tracker, except the sender, that the
    //assignments have changed, e.g., changed("https://fcm.googleapis.com/...")
    //gives {sent:2, removed:0}. The client calls it after each saving
    async changed(sender?:string):Promise<{sent:number, removed:number}>{
        return await this.push_send('tracker', {
            title:'Tracker',
            body:'Assignments have changed',
            tag:'tracker_changed',
            url:'/tracker/v/code/tracker.html'
        }, sender);
    }
}
