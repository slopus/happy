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
function start({holdImages=false, stalled=false, preferred, language="en-US", refuseSave=false, animated}={}) {
    let wasm,slot=0n,dirty=false,labels=[],seq=0,t=0;
    const calls=[],queue=[],prefs=new Map();
    const languages=[];
    if(preferred) prefs.set('0happy.language.v1',preferred);
    if(animated!==undefined) prefs.set('0happy.avatars-animated.v1',String(animated));
    const faceFrames=[];
    let faceReads=0;
    let localeReads=0;
    const paths=new Set();
    let awaitingImages=holdImages;
    const bytes=(p,n)=>new Uint8Array(wasm.memory.buffer,p>>>0,n);
    const text=(p,n)=>utf8.decode(bytes(p,n));
    let binding='',adoption=0,committed=false;
    const env={
        hb_bind_signal(p,n){
            const value=text(p,n);
            if(value && value.replace(/^local:/,'')!==prefs.get('0signal.session'))return 0;
            binding=value;
            return 1;
        },
        hb_slot(value) {if(value) slot=value; return slot;},
        hb_wall_ms:()=>now+t,
        hb_language(p,n){const tag=Buffer.from(language);localeReads++;if(tag.length>n)return 0;bytes(p,n).set(tag);return tag.length;},
        hb_frame_enabled:()=>preferred?1:0,
        hb_frame(p,n){languages.push(JSON.parse(text(p,n)).language);},
        hb_origin(p,n) {bytes(p,n).set(Buffer.from(origin));return origin.length;},
        hb_load(mode,k,n,out,cap){
            const key=mode+text(k,n);
            if(key==='0happy.avatars-animated.v1')faceReads++;
            const b=Buffer.from(prefs.get(key)??'');
            if(b.length<=cap)bytes(out,b.length).set(b);
            return b.length;
        },
        hb_generated_enabled(enabled){faceFrames.push({enabled,faces:[],stills:[]});},
        hb_generated(index,x,y,side){
            assert.ok(index>=0 && index<200 && side>0);
            faceFrames.at(-1).faces.push([index,x,y,side]);
            return 0; // The render worker has no completed frame yet.
        },
        hb_image(p,n,x,y,w,h){
            const match=/^avatars\/(\d+)\.png$/.exec(text(p,n));
            if(match && faceFrames.length && w===h)faceFrames.at(-1).stills.push([Number(match[1])-1,x,y,w]);
        },
        hb_store(mode,k,n,v,l){prefs.set(mode+text(k,n),text(v,l));return 1;},
        hb_remove(mode,k,n){prefs.delete(mode+text(k,n));return 1;},
        hb_random(p,n){bytes(p,n).fill(18);return 1;},
        hb_local(op,ap,an,sp,sn,kp,kn,vp,vn){
            const id=++seq;
            if(op===7){
                const signal=text(kp,kn),descriptor=JSON.parse(text(vp,vn));
                assert.equal(binding,'local:'+signal);
                assert.equal(text(sp,sn),'auth');
                assert.equal(text(ap,an),profile.accountId);
                assert.equal(descriptor.account.id,profile.accountId);
                assert.equal(descriptor.origin,origin);
                assert.equal(descriptor.signal,signal);
                adoption=id;
                queue.push([id,'',18,refuseSave?0:1]);
            }else queue.push([id,op===3?'0':'',18,op===3||op===0?2:1]);
            return id;
        },
        hb_invalidate:()=>{dirty=true;},
        hb_preload:(p,n)=>{paths.add(text(p,n));},
        hb_preload_pending:()=>awaitingImages?paths.size:0,
        hb_grain:()=>0,
        hb_request(mode,mp,mn,p,n){const path=new URL(text(p,n),origin).pathname;
            if(path.startsWith('/v0/'))assert.ok(committed && binding===prefs.get('0signal.session'));
            const id=++seq; calls.push(path);
            if(path==='/auth/session')queue.push([id,{signedIn:true,account:{id:profile.accountId,name:profile.name,email:profile.email},expiresAt:Math.floor(now/1000)+3600}]);
            if(path==='/v0/bootstrap/desktop')queue.push([id,snapshot]);
            return id;
        },
        hb_measure:(p,n,size)=>n*size*.5,
        hb_tracked_measure:(p,n,size)=>n*size*.5,
        hb_ramp_text:(p,n)=>labels.push(text(p,n)),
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
        const [id,data,kind=9,status=200]=queue.shift();
        if(id===adoption){
            assert.ok(!paint().includes('Design review'));
            committed=status===1;
        }
        event(kind,0,0,kind===9?JSON.stringify(data):data,0,id,status);
    }
    event(0);
    assert.ok(adoption,'expected the fresh account to require storage confirmation');
    if(refuseSave){
        assert.deepEqual(calls,['/auth/session']);
        const error=paint();
        assert.ok(error.includes('Try again')&&!error.includes('Design review'));
        return;
    }
    if (holdImages) {
        assert.ok(paths.size>0 && paths.size<=32,'visible bundled warmups must be bounded');
        assert.ok(!paint().includes('Design review'),'partial workspace appeared during local image load');
        const requests=calls.length;
        event(5,0,0,',',8);
        const blocked=paint();
        assert.ok(!blocked.includes('General')&&!blocked.includes('Design review'));
        assert.equal(calls.length,requests);
        if (stalled) t+=96;
        else awaitingImages=false;
        event(0);
        assert.ok(dirty,'image completion or the absolute deadline must trigger a paint');
        assert.equal(calls.length,requests);
    }
    const shown=paint();
    assert.ok(shown.includes('Design review'),JSON.stringify({calls,shown:shown.slice(0,15)}));
    return {event,paint,calls,dirty:()=>dirty,languages,localeReads:()=>localeReads,locale(tag){language=tag;event(21);},faceFrames,faceReads:()=>faceReads};
}
start({refuseSave:true});
const cases=[['gear',[2,262,780]],['shortcut',[5,0,0,',',8]],['palette',[5,0,0,'k',8]],['task',[2,140,140]],['first key',[6,0,0,'x']]];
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
if(WebAssembly.Module.imports(module).some(item=>item.name==='hb_preload_pending')) {
    start({holdImages:true});
    start({holdImages:true,stalled:true});
    console.log('First paint waits only for bounded local images. Completion and timeout both revealed the workspace.');
}

// These are the first real calls from the packaged module on each cold open.
// An unavailable renderer must still show the exact same seed at the same bounds.
for(const animated of [undefined,false,true]) {
    const run=start({animated});
    const first=run.faceFrames.at(-1);
    assert.ok(first.faces.length,'expected a generated picture in the visible workspace');
    for(const face of first.faces)assert.ok(first.stills.some(still=>still.every((v,i)=>v===face[i])),'wrong still fallback');
    const calls=run.calls.length;
    run.event(1,280,410);
    run.paint();
    assert.ok(run.faceFrames.every(frame=>frame.enabled===Number(animated!==false)));
    assert.equal(run.faceReads(),1);
    assert.equal(run.calls.length,calls);
}
console.log('Saved motion policy applied on the first draw. Every pending generated picture used its matching still.');

// Exercise the actual shared window entry. An unavailable tag resolves to
// English, and a manual selection remains stable across host language events.
if(WebAssembly.Module.imports(module).some(item=>item.name==='hb_frame_enabled')) {
    for(const [preferred,device,first,next,changed] of [
        ['system','de-DE','de','zh-HK','zh-Hant'],
        ['fr','ko-KR','fr','ru','fr'],
        ['not-in-the-catalog','invalid','en','it-IT','it'],
        ['system','x'.repeat(256),'en','ja-JP','ja'],
    ]) {
        const run=start({preferred,language:device});
        assert.equal(run.languages[0],first);
        const before=run.calls.length;
        for(let i=0;i<25;i++)run.event(1,80+i,20);
        assert.equal(run.localeReads(),1);
        run.locale(next);
        assert.ok(run.dirty());
        run.paint();
        assert.equal(run.languages.at(-1),changed);
        assert.equal(run.localeReads(),2);
        assert.equal(run.calls.length,before);
    }
    console.log('Window languages follow the saved choice and host events, without per-input lookups or network requests.');
}
