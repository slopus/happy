// Drive the exact optimized application module from an unpacked archive. After
// bootstrap no response, timer, image load, or mouse move can rescue a missed
// invalidation. A forced diagnostic paint proves what each event committed.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {createModel,cursor,scopes} from '../workspace/fixture/model.mjs';

const module=new WebAssembly.Module(readFileSync(process.argv[2]));
const profile=scopes.Studio;
const now=Date.now();
const snapshot=createModel('Studio',{rows:Number(process.argv[3]??5), now}).snapshot(cursor(10));
const origin='https://studio.happybases.com';
const utf8=new TextDecoder();
function start() {
    let wasm,slot=0n,dirty=false,labels=[],seq=0,t=0;
    const calls=[],queue=[];
    const bytes=(p,n)=>new Uint8Array(wasm.memory.buffer,p>>>0,n);
    const text=(p,n)=>utf8.decode(bytes(p,n));
    const env={
        hb_slot(value) {if(value) slot=value; return slot;},
        hb_wall_ms:()=>now+t,
        hb_origin(p,n) {bytes(p,n).set(Buffer.from(origin));return origin.length;},
        hb_invalidate:()=>{dirty=true;},
        hb_request(mode,mp,mn,p,n){const path=new URL(text(p,n),origin).pathname;
            const id=++seq; calls.push(path);
            if(path==='/auth/session')queue.push([id,{signedIn:true,account:{id:profile.accountId,name:profile.name,email:profile.email},expiresAt:Math.floor(now/1000)+3600}]);
            if(path==='/v0/bootstrap/desktop')queue.push([id,snapshot]);
            return id;
        },
        hb_measure:(p,n,size)=>n*size*.5,
        hb_tracked_measure:(p,n,size)=>n*size*.5,
        hb_text:(p,n)=>labels.push(text(p,n)),hb_tracked_text:(p,n)=>labels.push(text(p,n)),
    };
    for(const item of WebAssembly.Module.imports(module))env[item.name]??=()=>0;
    wasm=new WebAssembly.Instance(module,{env}).exports;
    function event(kind,x=0,y=0,value='',mods=0,id=0,status=0){
        const data=Buffer.from(value);const p=data.length?wasm.blood_alloc(data.length,16)>>>0:0;
        if(p) bytes(p,data.length).set(data);
        try{wasm.hb_event(kind,1280,800,x,y,0,0,++t,2|mods,id,status,p,data.length);}
        finally{if(p) wasm.blood_free(p,data.length);}
        assert.equal(wasm.blood_last_trap_code?.()??0,0);
    }
    function paint(){dirty=false;labels=[];wasm.hb_draw();assert.equal(wasm.blood_last_trap_code?.()??0,0);return labels.slice();}
    event(11);
    for(let n=0;queue.length&&n<10;n++){
        const [id,data]=queue.shift();event(9,0,0,JSON.stringify(data),0,id,200);
    }
    event(0); const shown=paint();
    assert.ok(shown.includes('Design review'),JSON.stringify({calls,shown:shown.slice(0,15)}));
    return {event,paint,calls,dirty:()=>dirty};
}
const cases=[['gear',[2,318,780]],['shortcut',[5,0,0,',',8]],['palette',[5,0,0,'k',8]],['task',[2,140,140]],['first key',[6,0,0,'x']]];
let failed=0;
for(const [name,args] of cases){
    const run=start();
    if(name==='first key'){run.event(5,0,0,'k',8);run.paint();}
    const before=run.calls.length;
    const t=performance.now();run.event(...args);const elapsed=performance.now()-t;
    const requested=run.dirty();
    const labels=run.paint();
    const settings=labels.includes('General');
    console.log(JSON.stringify({name,requested,settings,requests:run.calls.length-before,updateMs:+elapsed.toFixed(3),labels:labels.filter(x=>['Settings','General','Search','x','Design review'].includes(x))}));
    if(!requested||(['gear','shortcut'].includes(name)&&!settings))failed++;
}
assert.equal(failed,0,'local input must request its own draw before any network response or second event');
