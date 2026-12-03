import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,readFile,symlink} from 'node:fs/promises';
import {EventEmitter} from 'node:events';
import os from 'node:os';
import path from 'node:path';
import {JSDOM,VirtualConsole} from 'jsdom';
import {contextUsage,readContextRecords,redactContext} from '../electron/context.mjs';
import {CodexRuntime} from '../electron/codex-runtime.mjs';
const temp=await mkdtemp(path.join(os.tmpdir(),'atlas-context-'));
const tick=()=>new Promise(r=>setTimeout(r,12));
const spin=async fn=>{for(let i=0;i<100;i++){if(fn())return;await tick();}assert.fail('Context fixture timed out');};
try{
 assert.deepEqual(contextUsage({total:{totalTokens:99999}},'m'),null);
 const usage=contextUsage({last:{inputTokens:800,outputTokens:100,totalTokens:900},total:{totalTokens:99999},modelContextWindow:10000},'m');assert.equal(usage.used,900);assert.equal(usage.window,10000);assert.equal(contextUsage({last:{totalTokens:0}},'m').used,0);assert.equal(contextUsage({last:{input_tokens:70,output_tokens:10,total_tokens:80}},'m').used,80);assert.equal(contextUsage({last:{totalTokens:15},modelContextWindow:0},'m').window,null);
 assert.deepEqual(redactContext({input:'my-key',content:'"quoted"'},'my-key'),{input:'[redacted]',content:'"quoted"'});
 const home=path.join(temp,'codex-api'),sessions=path.join(home,'sessions'),rollout=path.join(sessions,'rollout-fixture.jsonl');await mkdir(sessions,{recursive:true});
 const nativeRecords=[{type:'session_meta',payload:{base_instructions:{text:'native base instructions'}}},{type:'response_item',payload:{type:'message',role:'user',content:'old history'}},{type:'compacted',timestamp:'2026-11-02T10:00:00Z',payload:{message:'',replacement_history:[{type:'compaction',encrypted_content:'opaque-data'}]}},{type:'turn_context',payload:{model:'test-model'}},{type:'response_item',payload:{type:'message',role:'user',content:'current history'}},{type:'event_msg',payload:{type:'token_count',info:{last_token_usage:{input_tokens:70,output_tokens:10,total_tokens:80},model_context_window:1000}}}];
 await writeFile(rollout,nativeRecords.map(x=>JSON.stringify(x)).join('\n')+'\n{"partial":');
 const records=await readContextRecords(rollout,home);assert.equal(records.items.length,1);assert.equal(records.items[0].payload.content,'current history');assert.equal(records.compaction.payload.replacement_history[0].encrypted_content,'opaque-data');assert.equal(records.compactionCount,1);
 const secret=path.join(temp,'rollout-outside.jsonl');await writeFile(secret,'{}');await assert.rejects(readContextRecords(secret,home),/outside/);const escape=path.join(sessions,'rollout-escape.jsonl');await symlink(secret,escape);await assert.rejects(readContextRecords(escape,home),/outside/);
 const small=await readContextRecords(rollout,home,{maxBytes:1});assert.equal(small.truncated,true);assert.equal(small.items.length,0);
 class Client extends EventEmitter{
  constructor(options){super();Object.assign(this,options);this.calls=[];}
  async start(){}close(){}
  async request(method,params){this.calls.push({method,params});if(method==='thread/start')return{thread:{id:'native-thread'}};if(method==='thread/read')return{thread:{id:'native-thread',path:rollout,model:'test-model'}};if(method==='thread/resume')return{thread:{id:params.threadId}};return{turn:{id:'turn-1'}};}
 }
 const events=[],billing=[],cfg={authMode:'apiKey',accountSession:'a',capabilities:{},interests:'',model:'test-model',effort:'low'};
 const runtime=new CodexRuntime({root:path.resolve('.'),directory:temp,Client,emit:e=>events.push(e),onUsage:async x=>billing.push(x)});
 const result=runtime.run({cfg,key:'private-fixture-key',chatId:'chat-1',history:[{role:'user',content:'What about this selection?\nSelected text: specific marketplace'}],context:{view:{tab:'reels'},website:'https://example.com'}});await spin(()=>runtime.instance?.calls.some(x=>x.method==='turn/start'));
 const notify=(method,params={})=>runtime.notification({method,params:{threadId:'native-thread',turnId:'turn-1',...params}});
 await notify('thread/tokenUsage/updated',{tokenUsage:{last:{inputTokens:800,outputTokens:100,totalTokens:900},total:{inputTokens:5000,outputTokens:1000},modelContextWindow:10000}});
 let state=await runtime.context({cfg,key:'private-fixture-key',chatId:'chat-1',details:true});assert.equal(state.usage.used,900);assert.equal(state.usage.window,10000);assert.match(state.request.turn.input[0].text,/specific marketplace/);assert.match(state.request.turn.input[0].text,/"tab":"reels"/);assert.ok(state.request.developerInstructions.includes('research assistant'));assert.ok(!JSON.stringify(state).includes('private-fixture-key'));assert.equal(state.records.available,true);
 assert.equal((await runtime.context({cfg:{...cfg,accountSession:'b'},key:'private-fixture-key',chatId:'chat-1'})).available,false);assert.equal((await runtime.context({cfg,key:'other-key',chatId:'chat-1'})).available,false);
 await notify('item/started',{item:{id:'compact-1',type:'contextCompaction'}});assert.equal(events.at(-1).type,'assistant-progress');assert.ok(events.some(e=>e.type==='assistant-context'&&e.context.compaction?.status==='running'));
 await notify('item/completed',{item:{id:'compact-1',type:'contextCompaction'}});await notify('item/completed',{item:{id:'compact-1',type:'contextCompaction'}});state=await runtime.context({cfg,key:'private-fixture-key',chatId:'chat-1'});assert.equal(state.compactionCount,1);assert.equal(state.awaitingUsage,true);
 await notify('thread/tokenUsage/updated',{tokenUsage:{last:{inputTokens:90,outputTokens:10,totalTokens:100},total:{inputTokens:5090,outputTokens:1010},modelContextWindow:10000}});state=await runtime.context({cfg,key:'private-fixture-key',chatId:'chat-1'});assert.equal(state.usage.used,100);assert.equal(state.awaitingUsage,false);assert.equal(billing.at(-1).input,90,'billing remains cumulative-delta accounting');
 await notify('item/started',{item:{type:'collabAgentToolCall',id:'delegate',receiverThreadIds:['child']}});await runtime.notification({method:'thread/tokenUsage/updated',params:{threadId:'child',tokenUsage:{last:{totalTokens:999},total:{inputTokens:20,outputTokens:5},modelContextWindow:2000}}});assert.equal((await runtime.context({cfg,key:'private-fixture-key',chatId:'chat-1'})).usage.used,100);
 await notify('item/completed',{item:{type:'agentMessage',id:'answer',text:'Done',phase:'final_answer'}});await notify('turn/completed',{turn:{status:'completed'}});await result;
 delete Object.values(runtime.links).find(x=>x?.threadId==='native-thread').context;await runtime.persist();assert.equal((await runtime.context({cfg,key:'private-fixture-key',chatId:'chat-1'})).usage.used,80,'older threads hydrate native token counts without inference');
 const restored=new CodexRuntime({root:path.resolve('.'),directory:temp,Client,emit:()=>{},onUsage:async()=>{}});assert.equal((await restored.context({cfg,key:'private-fixture-key',chatId:'chat-1'})).usage.used,80);await runtime.close();

 const errors=[],vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e.message));const dom=new JSDOM(await readFile('dist/index.html','utf8'),{url:'http://localhost/?tab=chat',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:vc}),w=dom.window,d=w.document,el=id=>d.getElementById(id);
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
 let listener,deferred,copy='',pendingRead=null;
 w.navigator.clipboard={writeText:async value=>copy=value};
 w.YCAtlasAssistantContext={view:()=>({tab:'chat'}),company:()=>null,selected:()=>null};
 w.atlasDesktop={onEvent:fn=>listener=fn,assistantSettings:async()=>({engine:'codex',provider:'openai',profiles:{openai:{model:'test-model',effort:'low',authenticated:true,capabilities:{}}}}),assistantContext:async request=>pendingRead?await pendingRead:{available:true,usage:{used:900,window:10000,input:800,output:100,updatedAt:Date.now()},records:{available:true,session:{native:'<script>bad()</script>'},items:[],compaction:{payload:{replacement_history:[{encrypted_content:'opaque'}]}}},request:{turn:{input:[{text:'Hidden selected quotation'}]}}},assistantRun:async()=>new Promise(resolve=>deferred=resolve)};
 for(const file of ['context','assistant'])w.eval(await readFile(`dist/${file}.js`,'utf8'));await tick();assert.equal(el('chat-context-label').textContent,'9%');el('chat-context-button').click();await tick();assert.equal(el('context-dialog').open,true);assert.equal(el('context-value').textContent,'900');assert.match(el('context-source-note').textContent,/not the complete final model request/);assert.match(el('context-raw').textContent,/<script>bad/);assert.equal(el('context-raw').querySelector('script'),null);
 el('context-request-tab').click();assert.match(el('context-raw').textContent,/Hidden selected quotation/);el('context-copy').click();await tick();assert.equal(copy,el('context-raw').textContent);el('context-compaction-tab').click();assert.match(el('context-raw').textContent,/opaque/);el('context-close').click();
 el('assistant-prompt').value='Research';el('assistant-form').dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();const active=JSON.parse(w.localStorage.getItem('yc-atlas-chats-v1')).activeId;
 await listener({type:'assistant-context',chatId:active,context:{usage:{used:900,window:10000,updatedAt:Date.now()},compaction:{status:'running',id:'c'}}});assert.equal(el('chat-context-label').textContent,'Compacting…');
 await listener({type:'assistant-context',chatId:active,context:{usage:{used:900,window:10000,updatedAt:Date.now()},compaction:{status:'completed',id:'c'},compactionCount:1,awaitingUsage:true}});assert.equal(el('chat-context-label').textContent,'Updating…');
 await listener({type:'assistant-context',chatId:active,context:{usage:{used:100,window:10000,updatedAt:Date.now()},compactionCount:1}});assert.equal(el('chat-context-label').textContent,'1%');
 await listener({type:'assistant-context',chatId:'background-title',context:{usage:{used:9999,window:10000}}});assert.equal(el('chat-context-label').textContent,'1%');
 deferred({text:'Done'});await tick();
 // An inspector read already in flight must not overwrite a fresher live measurement.
 let release;pendingRead=new Promise(resolve=>release=resolve);el('chat-context-button').click();await tick();await listener({type:'assistant-context',chatId:active,context:{usage:{used:200,window:10000,updatedAt:Date.now()}}});release({available:true,usage:{used:999,window:10000},records:{available:false,reason:'Fixture'}});await tick();assert.equal(el('chat-context-label').textContent,'2%');pendingRead=null;el('context-close').click();
 w.YCAtlasChatContext.select('different');await tick();await listener({type:'assistant-context',chatId:active,context:{usage:{used:500,window:10000}}});assert.equal(el('chat-context-label').textContent,'9%','updates from another chat must not change the visible meter');
 assert.deepEqual(errors,[]);dom.window.close();
 console.log('PASS: per-thread native context metrics, cumulative billing separation, compaction lifecycle, profile isolation, persistence, bounded native records, symlink protection, raw Atlas input, safe JSON, context inspector tabs/copy and live-update races.');
}finally{await rm(temp,{recursive:true,force:true});}
