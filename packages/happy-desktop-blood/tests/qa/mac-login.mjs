// Exercise the extracted QA bundle. Only the loopback-only build has this ID
// and the hb_dump export. Do not launch a normal app against the test fixture.
import assert from 'node:assert/strict';
import {execFile, execFileSync} from 'node:child_process';
import {mkdirSync, writeFileSync, readFileSync} from 'node:fs';
import {promisify} from 'node:util';
import {join} from 'node:path';
import {startCloud} from '../auth/fixtures/cloud.mjs';
import {createWorkspace} from '../workspace/fixture/workspace.mjs';

const [bundle, out] = process.argv.slice(2);
const exe = join(bundle,'Contents/MacOS/Happy Blood');
const plist = join(bundle,'Contents/Info.plist');
execFileSync('codesign',['--verify','--deep','--strict',bundle]);
assert.equal(execFileSync('plutil',['-extract','CFBundleIdentifier','raw',plist],{encoding:'utf8'}).trim(),'engineering.happy.desktop.blood.qa');
assert.doesNotMatch(execFileSync('nm',['-u',exe],{encoding:'utf8'}),/SecItem|ASWebAuthenticationSession/);
assert.match(execFileSync('nm',[exe],{encoding:'utf8'}),/ T _hb_dump$/m);
const offline=process.env.HB_SCENARIO==='offline';
const restore=offline||process.env.HB_SCENARIO==='restore';
let serverClosed=false;
const theme=process.env.HB_SAVED_THEME==='light'?'light':'dark';
const uploaded=restore && process.env.HB_QA_PICTURES!=='generated';
const workspace=createWorkspace(restore?{rows:120,populated:true,avatars:uploaded,settings:{'ui.theme':theme}}:{});
const cloud=await startCloud({workspace:workspace.workspace,avatars:uploaded});
const sole=process.env.HB_QA_ROSTER==='single';
if (sole) cloud.servers('studioOnly');
// The auth fixture identifies memberships by slug. Resolve it before launch
// so a bad fixture cannot be mistaken for a failed workspace transition.
let expectedServer;
const root=process.env.TMPDIR;
async function launch(name,events) {
    const snapshot=join(out,`${name}.state.json`);
    const report=join(out,`${name}.timings.json`);
    const script=join(root,`${name}.input`);
    writeFileSync(script,JSON.stringify(events));
    await promisify(execFile)(exe,[],{timeout:35000,env:{
        HOME:root,TMPDIR:root,TMP:root,TEMP:root,PATH:'/usr/bin:/bin',
        HAPPY_BLOOD_THEME:theme==='light'?'dark':'light',HAPPY_BLOOD_PROFILE:join(root,'profile'),HAPPY_BLOOD_SCRIPT:script,
        HAPPY_BLOOD_QA_ORIGIN:cloud.origin,HAPPY_BLOOD_REDUCED_MOTION:'1',
        HAPPY_BLOOD_SCREENSHOT:join(out,`${name}.png`),HAPPY_BLOOD_SCREENSHOT_MS:'1800',
        HAPPY_BLOOD_FIRST_PAINT:join(out,`${name}.first.png`),HAPPY_BLOOD_PAINT_WHEN:'workspaceVisible',
        HAPPY_BLOOD_DIAGNOSTICS:report,HAPPY_BLOOD_PROJECTION:snapshot,HAPPY_BLOOD_FRAMES:'1',
    }});
    const timing=JSON.parse(readFileSync(report));
    assert.equal(timing.scriptPlayed,events.length);
    const state=JSON.parse(readFileSync(snapshot));
    console.log(name, JSON.stringify({startup:timing.startupMS,draws:timing.drawCount,rows:state.rows.length,updates:state.updates}));
    writeFileSync(join(out,`${name}.requests.json`),JSON.stringify(cloud.stats(),null,2));
    assert.equal(timing.framesDropped,0);
    assert.equal(timing.frames.length,state.draws);
    assert.ok(state.rows.length>0, 'missing synthetic workspace rows');
    const first=timing.frames.findIndex(frame=>frame.workspaceVisible);
    const choices=timing.frames.filter(frame=>frame.route==='chooser');
    if(name==='signed-in' && !sole) {
        assert.ok(choices.length>0,'multiple eligible servers must show a deliberate choice');
        assert.ok(choices.every(frame=>!frame.workspaceVisible),'selector exposed a workspace');
    } else assert.equal(choices.length,0,'a saved or single server must never flash a chooser');
    assert.ok(first>=0,'the workspace was never visible');
    assert.equal(timing.frames[first].linkedCount,1);
    assert.ok(sole?timing.frames[first].directoryCount===1:timing.frames[first].directoryCount>1);
    assert.equal(timing.frames[first].server,expectedServer);
    assert.equal(timing.frames[first].pictureDeadlineReached,false,'image gate timed out');
    for(const [index,frame] of timing.frames.entries()) {
        assert.equal(frame.frame,index+1);
        if (name==='restored') assert.equal(frame.loginVisible,false,'login appeared on restore');
        if (index<first) continue;
        assert.equal(frame.route,'workspace');
        assert.equal(frame.settingsReady,true);
        assert.equal(frame.account,timing.frames[first].account);
        assert.equal(frame.server,timing.frames[first].server);
    }
    if (restore) {
        const frame=timing.frames[first];
        assert.equal(frame.shell.effective_theme,theme);
        // An identical first and last offline capture can hide a lost picture.
        // Verify the actual source used by the active rail tile against the
        // online fixture. Fresh sign-in may still be decoding a network photo.
        const samples=name==='restored' ? [frame,timing.frames.at(-1)] : [timing.frames.at(-1)];
        for (const sample of samples) {
            const picture=sample.railPicture;
            assert.equal(picture.index,0,'missing active server tile');
            assert.equal(picture.dark,theme==='dark','unexpected server image theme');
            assert.equal(picture.node,uploaded,'saved server artwork metadata changed');
            if (uploaded) {
                assert.equal(picture.selectedNode,true,'server photo replaced by a different source');
                assert.equal(picture.current,true,'wrong revision, epoch or theme');
                assert.equal(picture.assigned,true,'retained photo missing from visible rail');
                assert.equal(picture.state,2,'server photo not ready in workspace');
            } else {
                assert.equal(picture.directory,false,'generated fixture unexpectedly has a directory image');
                assert.equal(picture.state,0,'generated tile reused a scoped image');
            }
        }
        if (name==='restored') {
            for (const item of timing.frames.slice(0,first)) {
                assert.equal(item.drawDark,theme==='dark','launch appeared in the wrong theme');
            }
            const previous=JSON.parse(readFileSync(join(out,'signed-in.timings.json'))).frames.at(-1);
            assert.ok(previous.shell.selected_id, 'the first launch must select a document');
            assert.ok(previous.shell.anchor, 'the first launch must record a scroll anchor');
            for(const key of ['theme','effective_theme','selected_id','anchor','anchor_y','focus']) {
                assert.deepEqual(frame.shell[key],previous.shell[key],`first restored frame changed ${key}`);
            }
        }
    }
    return state;
}
try {
    expectedServer=cloud.member('studio').serverId;
    mkdirSync(out,{recursive:true});
    const events=[{ms:350,kind:'click',x:630,y:582}];
    if (!sole) events.push({ms:820,kind:'key',text:'Enter'});
    if (restore) events.push({ms:1050,kind:'click',x:104,y:132},{ms:1150,kind:'scroll',x:165,y:426,dy:383});
    const signedIn=await launch('signed-in',events);
    for(const route of ['authorize','identity','session','servers','grant']) {
        assert.equal(cloud.stats()[route]?.calls,1,route);
    }
    if(offline){
        workspace.close();
        await cloud.close();
        serverClosed=true;
    }
    const restored=await launch('restored',[]);
    if(offline){
        assert.ok(restored.checkpoint.localChecked && restored.checkpoint.restored);
        assert.ok(restored.checkpoint.generation && restored.checkpoint.generation!=='0');
        assert.equal(restored.checkpoint.error,false);
        assert.equal(restored.cursor,signedIn.cursor);
    }
    assert.deepEqual(restored.rows,signedIn.rows);
    assert.equal(cloud.stats().authorize.calls,1);
    if (restore) {
        const metrics=workspace.server('Studio').metrics();
        writeFileSync(join(out,'assets.json'),JSON.stringify(metrics.endpoints,null,2));
        const count=metrics.endpoints['GET /v0/node/avatar']?.requests??0;
        if(uploaded) assert.ok(count>=1,'no active server picture request');
        else {
            assert.equal(count,0,'no-image server generated a picture request');
            assert.equal(cloud.stats().image?.calls??0,0,'directory generated a picture request');
        }
    }
    console.log('Synthetic server requests',JSON.stringify(cloud.stats()));
} finally {
    if(!serverClosed){workspace.close();await cloud.close();}
}
