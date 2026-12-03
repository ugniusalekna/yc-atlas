import {mkdir,readFile,writeFile,rename,rm,readdir} from 'node:fs/promises';
import path from 'node:path';
import {fetchDirectory,semanticFingerprint} from './directory.mjs';
import {readSnapshot} from './snapshot-validation.mjs';
const snapshotName=name=>/^snapshot-[a-z0-9-]+$/.test(name);
export class SnapshotUpdater{
 constructor({userData,bundledData,buildSemantics,fetcher,send=()=>{}}){Object.assign(this,{userData,bundledData,buildSemantics,fetcher,send});this.activeData=bundledData;this.status={state:'idle',message:'Ready to update'};}
 async activate(directory){const pointer=path.join(this.userData,'current-snapshot');await writeFile(pointer+'.tmp',path.basename(directory),{mode:0o600});await rename(pointer+'.tmp',pointer);this.activeData=directory;}
 async initialize(){
  try{const name=(await readFile(path.join(this.userData,'current-snapshot'),'utf8')).trim();if(snapshotName(name)){const directory=path.join(this.userData,name);await readSnapshot(directory);this.activeData=directory;}}catch{}
  // Old versions could finish both files and then wait forever for worker exit.
  // Recover only a complete, verified pair newer than the currently active data.
  try{
   let latest=(await readSnapshot(this.activeData)).data,best=null,time=Date.parse(latest.meta.fetchedAt)||0;
   const entries=await readdir(this.userData,{withFileTypes:true});
   for(const entry of entries){if(!entry.isDirectory()||!snapshotName(entry.name))continue;const directory=path.join(this.userData,entry.name);if(directory===this.activeData)continue;
    try{const {data}=await readSnapshot(directory),fetched=Date.parse(data.meta.fetchedAt);if(fetched>time){best=directory;latest=data;time=fetched;}}catch{}
   }
   if(best){await this.activate(best);this.report('complete',`Recovered completed update: ${latest.companies.length.toLocaleString('en')} companies.`,{recovered:true,fetchedAt:latest.meta.fetchedAt});}
  }catch{}
 }
 report(state,message,extra={}){const now=Date.now();this.status={state,message,startedAt:state==='running'&&this.status.state!=='running'?now:this.status.startedAt,updatedAt:now,...extra};this.send({type:'snapshot-status',...this.status});}
 async refresh(){if(this.status.state==='running')return this.status;this.report('running','Connecting to YC');const staging=path.join(this.userData,`snapshot-${Date.now()}-${Math.random().toString(36).slice(2,8)}`);
 try{const previous=JSON.parse(await readFile(path.join(this.activeData,'companies.json'),'utf8'));const {snapshot,changes}=await fetchDirectory(previous,{fetcher:this.fetcher,progress:message=>this.report('running',message)});await mkdir(staging,{recursive:true,mode:0o700});await writeFile(path.join(staging,'companies.json'),JSON.stringify(snapshot));const oldSemantic=JSON.parse(await readFile(path.join(this.activeData,'semantic.json'),'utf8'));
 if(semanticFingerprint(snapshot.companies)===oldSemantic.meta.sourceHash){snapshot.meta.semanticSourceHash=oldSemantic.meta.sourceHash;await writeFile(path.join(staging,'companies.json'),JSON.stringify(snapshot));await writeFile(path.join(staging,'semantic.json'),JSON.stringify(oldSemantic));}
 else{this.report('running','Rebuilding description maps. You can continue browsing.');await this.buildSemantics(staging,message=>this.report('running',message));}
 this.report('running','Validating the updated directory and description maps…');const {data:fresh}=await readSnapshot(staging);
 await this.activate(staging);this.report('complete',`${changes.added} new, ${changes.updated} updated, ${changes.removed} no longer listed`,{changes,fetchedAt:fresh.meta.fetchedAt});
 }catch(error){await rm(staging,{recursive:true,force:true}).catch(()=>{});this.report('failed',error.message||'Snapshot update failed; the previous snapshot is unchanged.');}return this.status;}
}
