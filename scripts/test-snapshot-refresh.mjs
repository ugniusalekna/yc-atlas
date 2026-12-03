import assert from 'node:assert/strict';
import {EventEmitter,once} from 'node:events';
import {PassThrough} from 'node:stream';
import {fork} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,readFile,rm,cp} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {runSemanticBuild} from '../electron/semantic-build.mjs';
import {SnapshotUpdater} from '../electron/refresh.mjs';
import {semanticFingerprint} from '../electron/directory.mjs';
import {readSnapshot,validateSnapshot} from '../electron/snapshot-validation.mjs';
const temp=await mkdtemp(path.join(os.tmpdir(),'atlas-snapshot-refresh-'));
const fixture=(date='2026-10-27T12:00:00Z',name='Fixture')=>{
 const data={meta:{fetchedAt:date,total:2},topics:[{id:'test',tags:[]}],companies:[{id:1,name,slug:'fixture',summary:'A description',description:'',topics:['test']},{id:2,name:'No description',slug:'empty',summary:'',description:'',topics:['test']}]};const hash=semanticFingerprint(data.companies);data.meta.semanticSourceHash=hash;
 const layout={points:{1:[.4,.6,0]},neighbors:{1:[]},clusters:[{id:0,count:1}],unplaced:[2]};return{data,maps:{meta:{sourceHash:hash,companyCount:2},layouts:{all:structuredClone(layout),test:structuredClone(layout)}}};
};
async function save(directory,value){await mkdir(directory,{recursive:true});await writeFile(path.join(directory,'companies.json'),JSON.stringify(value.data));await writeFile(path.join(directory,'semantic.json'),JSON.stringify(value.maps));}
class Child extends EventEmitter{constructor(){super();this.stdout=new PassThrough();this.stderr=new PassThrough();this.kills=0;}kill(){this.kills++;return true;}}
try{
 let child=new Child(),progress=[];
 const done=runSemanticBuild({fork:()=>child,modulePath:'fixture',progress:message=>progress.push(message),timeoutMs:500});child.stdout.write('Projecting tes');child.stdout.write('t\nSaved 2 companies\n');child.emit('message',{type:'semantic-build-complete'});await done;assert.equal(child.kills,1,'A completed worker is terminated without waiting for retained handles');assert.deepEqual(progress,['Projecting test','Saved 2 companies']);child.emit('exit',143);assert.equal(child.kills,1);
 child=new Child();let failed=runSemanticBuild({fork:()=>child,modulePath:'fixture',timeoutMs:15});await assert.rejects(failed,/too long/);assert.equal(child.kills,1);
 child=new Child();failed=runSemanticBuild({fork:()=>child,modulePath:'fixture'});child.stderr.write('Model failed');child.emit('exit',1);await assert.rejects(failed,/Model failed/);assert.equal(child.kills,0);
 child=new Child();failed=runSemanticBuild({fork:()=>child,modulePath:'fixture'});child.emit('error',new Error('Worker launch failed'));await assert.rejects(failed,/launch failed/);assert.equal(child.kills,1);
 await assert.rejects(runSemanticBuild({fork:()=>{throw new Error('Spawn failed');},modulePath:'fixture'}),/Spawn failed/);

 // Reproduce the original bug using a real child with a retained interval/IPC handle.
 const modulePath=path.join(temp,'lingering-worker.cjs');await writeFile(modulePath,"process.stdout.write('Saved all description maps.\\n');process.send({type:'semantic-build-complete'});setInterval(()=>{},1000);");let native,closed;
 const nativeRun=runSemanticBuild({fork:(file,args,options)=>{native=fork(file,args,{...options,execArgv:[],stdio:['ignore','pipe','pipe','ipc']});closed=once(native,'exit');return native;},modulePath,timeoutMs:3000});await nativeRun;await closed;assert.equal(native.killed,true);

 // Execute the actual builder with cached vectors, avoiding any model download or inference.
 const buildData=path.join(temp,'real-builder'),buildCache=path.join(temp,'real-cache'),buildFixture=fixture();await save(buildData,buildFixture);await mkdir(buildCache);
 const vectors=new Float32Array(2*384);vectors[0]=1;await writeFile(path.join(buildCache,'embeddings.f32'),Buffer.from(vectors.buffer));await writeFile(path.join(buildCache,'embeddings.json'),JSON.stringify({sourceHash:buildFixture.data.meta.semanticSourceHash,completed:2,dimensions:384}));
 const entry=path.join(temp,'actual-builder.mjs');await writeFile(entry,'process.parentPort={postMessage:value=>process.send(value)};await import('+JSON.stringify(pathToFileURL(path.resolve('scripts/build-semantics.mjs')).href)+');setInterval(()=>{},1000);');
 const actual=runSemanticBuild({fork:(file,args,options)=>{native=fork(file,args,{...options,execArgv:[],stdio:['ignore','pipe','pipe','ipc']});closed=once(native,'exit');return native;},modulePath:entry,options:{env:{...process.env,YC_DATA_DIR:buildData,YC_CACHE_DIR:buildCache}},timeoutMs:30000});await actual;await closed;const built=await readSnapshot(buildData);assert.equal(built.maps.meta.describedCount,1);assert.equal(native.killed,true,'The actual builder signals completion even with retained process handles');

 const bundled=path.join(temp,'bundled'),userData=path.join(temp,'user');await save(bundled,fixture());await mkdir(userData);
 const candidate=path.join(userData,'snapshot-1-valid'),newer=fixture('2026-11-08T13:19:25Z','Updated');await save(candidate,newer);
 const partial=path.join(userData,'snapshot-2-partial');await mkdir(partial);await writeFile(path.join(partial,'companies.json'),JSON.stringify(fixture('2026-11-09T12:00:00Z').data));
 const invalid=structuredClone(fixture('2026-11-10T12:00:00Z'));delete invalid.maps.layouts.test;await save(path.join(userData,'snapshot-3-invalid'),invalid);
 const wrong=structuredClone(fixture('2026-11-11T12:00:00Z'));wrong.data.companies[0].summary='Changed without rebuilt maps';await save(path.join(userData,'snapshot-4-mismatch'),wrong);
 await writeFile(path.join(userData,'private-library-sentinel'),'saved folders, likes and notes');const notifications=[];
 const recovered=new SnapshotUpdater({userData,bundledData:bundled,send:e=>notifications.push(e)});await recovered.initialize();assert.equal(recovered.activeData,candidate);assert.equal(recovered.status.recovered,true);assert.match(recovered.status.message,/Recovered/);assert.equal((await readFile(path.join(userData,'current-snapshot'),'utf8')).trim(),'snapshot-1-valid');assert.equal(await readFile(path.join(userData,'private-library-sentinel'),'utf8'),'saved folders, likes and notes');
 const restarted=new SnapshotUpdater({userData,bundledData:bundled});await restarted.initialize();assert.equal(restarted.activeData,candidate);assert.equal(restarted.status.state,'idle','An activated snapshot is not repeatedly recovered');
 for(const mutate of [v=>{v.maps.layouts.all.points[1][0]=2;},v=>{v.maps.layouts.all.unplaced=[1,2];},v=>{v.maps.layouts.all.neighbors[1]=[999];},v=>{v.maps.layouts.all.clusters[0].count=3;},v=>{v.data.companies.push(v.data.companies[0]);}]){const bad=structuredClone(newer);mutate(bad);assert.throws(()=>validateSnapshot(bad.data,bad.maps),/validation/);}
 // A genuinely newer bundled snapshot must not be replaced by an older orphan.
 const newBundle=path.join(temp,'new-bundle'),noPointer=path.join(temp,'new-user');await save(newBundle,fixture('2026-11-12T12:00:00Z'));await mkdir(noPointer);await save(path.join(noPointer,'snapshot-old'),newer);const freshInstall=new SnapshotUpdater({userData:noPointer,bundledData:newBundle});await freshInstall.initialize();assert.equal(freshInstall.activeData,newBundle);

 // Refresh commits only after explicit build completion and full coverage validation.
 const raw={id:1,name:'New company',slug:'new-company',one_liner:'New description',long_description:'',industry:'',tags:[],batch:'Fall 2026'};
 const fetcher=async(url,options)=>{if(url.includes('ycombinator.com'))return new Response('window.AlgoliaOpts = {"app":"YC123","key":"public"};');if(JSON.parse(options.body).facets)return Response.json({nbHits:1,facets:{batch:{'Fall 2026':1}}});return Response.json({nbHits:1,hits:[raw]});};
 const updateUser=path.join(temp,'update-user');await mkdir(updateUser);let allowBuild;const building=new Promise(r=>allowBuild=r),stages=[];
 const update=new SnapshotUpdater({userData:updateUser,bundledData:bundled,fetcher,send:e=>stages.push(e),buildSemantics:async directory=>{
  await building;const data=JSON.parse(await readFile(path.join(directory,'companies.json'),'utf8'));data.topics.push({id:'other',tags:[]});const hash=semanticFingerprint(data.companies);data.meta.semanticSourceHash=hash;
  await save(directory,{data,maps:{meta:{sourceHash:hash,companyCount:1},layouts:{all:{points:{1:[.5,.5,0]},neighbors:{1:[]},clusters:[{id:0,count:1}],unplaced:[]},test:{points:{},clusters:[],unplaced:[]},other:{points:{1:[.5,.5,0]},neighbors:{1:[]},clusters:[{id:0,count:1}],unplaced:[]}}}});
 }});
 const updating=update.refresh();for(let i=0;i<100&&!stages.some(e=>e.message.includes('Rebuilding'));i++)await new Promise(r=>setTimeout(r,5));assert.equal(update.status.state,'running');assert.equal(update.activeData,bundled);allowBuild();await updating;assert.equal(update.status.state,'complete');assert.ok(stages.some(e=>e.message.startsWith('Validating')));assert.ok(stages.every(e=>Number.isFinite(e.updatedAt)&&Number.isFinite(e.startedAt)));await readSnapshot(update.activeData);
 console.log('PASS: actual cached-vector builder completion, real retained-worker completion, bounded worker lifetime, errors, validated snapshot activation, recovery without rebuild/network, malformed/partial map rejection, newer-data selection, idempotent restart and private-library preservation.');
}finally{await rm(temp,{recursive:true,force:true});}
