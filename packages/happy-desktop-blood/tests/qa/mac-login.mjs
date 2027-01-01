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
const workspace=createWorkspace();
const cloud=await startCloud({workspace:workspace.workspace});
const root=process.env.TMPDIR;
async function launch(name,events) {
    const snapshot=join(out,`${name}.state.json`);
    const report=join(out,`${name}.timings.json`);
    const script=join(root,`${name}.input`);
    writeFileSync(script,JSON.stringify(events));
    await promisify(execFile)(exe,[],{timeout:35000,env:{
        HOME:root,TMPDIR:root,TMP:root,TEMP:root,PATH:'/usr/bin:/bin',
        HAPPY_BLOOD_PROFILE:join(root,'profile'),HAPPY_BLOOD_SCRIPT:script,
        HAPPY_BLOOD_QA_ORIGIN:cloud.origin,HAPPY_BLOOD_REDUCED_MOTION:'1',
        HAPPY_BLOOD_SCREENSHOT:join(out,`${name}.png`),HAPPY_BLOOD_SCREENSHOT_MS:'1800',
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
    assert.ok(first>=0,'the workspace was never visible');
    for(const [index,frame] of timing.frames.entries()) {
        assert.equal(frame.frame,index+1);
        if (name==='restored') assert.equal(frame.loginVisible,false,'login appeared on restore');
        if (index<first) continue;
        assert.equal(frame.route,'workspace');
        assert.equal(frame.settingsReady,true);
        assert.equal(frame.account,timing.frames[first].account);
        assert.equal(frame.server,timing.frames[first].server);
    }
    return state;
}
try {
    mkdirSync(out,{recursive:true});
    const signedIn=await launch('signed-in',[{ms:350,kind:'click',x:630,y:582}]);
    for(const route of ['authorize','identity','session','servers','grant']) {
        assert.equal(cloud.stats()[route]?.calls,1,route);
    }
    const restored=await launch('restored',[]);
    assert.deepEqual(restored.rows,signedIn.rows);
    assert.equal(cloud.stats().authorize.calls,1);
    console.log('Synthetic server requests',JSON.stringify(cloud.stats()));
} finally {
    workspace.close();
    await cloud.close();
}
