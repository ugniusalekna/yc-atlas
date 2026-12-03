'use strict';
(()=>{
 const $=id=>document.getElementById(id),bridge=window.atlasDesktop,states=new Map();
 let enabled=true,activeId=null,revision=0,eventRevision=0,view='records',detail=null,loading=false,loadedId=null;
 const number=value=>Number(value).toLocaleString(),compact=value=>new Intl.NumberFormat(undefined,{notation:'compact',maximumFractionDigits:1}).format(value);
 const time=value=>new Date(value).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
 function draw(){
  const state=states.get(activeId),usage=state?.usage,compacting=state?.compaction?.status==='running',pending=state?.awaitingUsage;
  const percent=usage?.window?Math.round(usage.used/usage.window*100):null;
  $('chat-context-button').hidden=!enabled||!bridge?.assistantContext;
  $('chat-context-button').classList.toggle('is-compacting',compacting);
  $('chat-context-button').classList.toggle('is-near-limit',percent!==null&&percent>=85);
  $('chat-context-button').style.setProperty('--context-used',percent===null?0:Math.min(100,percent));
  $('chat-context-label').textContent=compacting?'Compacting…':pending?'Updating…':percent!==null?percent+'%':usage?compact(usage.used):'Context';
  $('chat-context-button').title=compacting?'Codex is compacting this conversation':pending?'Waiting for a new context measurement':usage?number(usage.used)+(usage.window?' / '+number(usage.window):'')+' tokens · View context':'View context';
  $('chat-context-button').setAttribute('aria-label',$('chat-context-button').title);
  if(!$('context-dialog').open)return;
  $('context-value').textContent=usage?number(usage.used):'—';
  $('context-capacity').textContent=usage?.window?' / '+number(usage.window)+' tokens':' / capacity not reported';
  $('context-meter').value=usage?.window?Math.min(1,usage.used/usage.window):0;
  $('context-meter').hidden=!usage?.window;
  $('context-measurement').textContent=compacting?'Codex is compacting the conversation. The measurement will update afterward.':pending?'Compaction finished. Waiting for the next measurement; the count above is from before compaction.':usage?'Latest Codex report · '+time(usage.updatedAt)+(usage.input!==null?' · '+number(usage.input)+' input + '+number(usage.output??0)+' output tokens':''):'Context usage appears after Codex reports its first model request.';
  const count=state?.compactionCount||0;
  $('context-compaction-state').textContent=compacting?'Compacting context…':state?.compaction?.status==='interrupted'?'Compaction interrupted':count?'Compacted '+count+' time'+(count===1?'':'s')+(state?.compaction?.completedAt?' · Last at '+time(state.compaction.completedAt):''):'No compaction reported';
 }
 function raw(){
  for(const tab of document.querySelectorAll('[data-context-view]')){const selected=tab.dataset.contextView===view;tab.setAttribute('aria-selected',String(selected));tab.tabIndex=selected?0:-1;if(selected)$('context-raw').setAttribute('aria-labelledby',tab.id);}
  const records=detail?.records;
  let content;
  if(view==='request'){
   $('context-source-note').textContent='Exact latest turn payload submitted by Atlas, plus its developer instructions and Atlas tool definitions. Codex adds native instructions, tools, history and runtime context.';
   content=detail?.request||{notice:'No captured Atlas request yet. Requests are captured for messages sent after this update.'};
  }else if(view==='compaction'){
   $('context-source-note').textContent='The latest native compaction record, including replacement history when available. Encrypted content stays opaque.';
   content=records?.compaction||{notice:records?.available?'No native compaction record yet.':records?.reason||'No compaction record available.'};
  }else{
   $('context-source-note').textContent='Native persisted records since the latest compaction, including its replacement history. This is not the complete final model request: Codex may truncate tool results, add instructions and tool schemas, or use encrypted content.';
   content=records?.available?{session:records.session,turnContext:records.turn,latestCompaction:records.compaction,subsequentResponseItems:records.items,...(records.truncated?{notice:'Older response items omitted because this view exceeds 16 MB. This view is incomplete.'}:{})}:{notice:records?.reason||detail?.reason||'Send a message to start a Codex context.'};
  }
  $('context-raw').textContent=loading?'Reading native context…':JSON.stringify(content,null,2);
  $('context-copy').disabled=loading||!detail;
 }
 async function refresh(details=false){
  if(!enabled||!activeId||!bridge?.assistantContext)return;
  const id=activeId,token=++revision,eventsAtStart=eventRevision;
  if(details){loading=true;detail=null;loadedId=id;raw();}
  try{const result=await bridge.assistantContext({chatId:id,details});
   if(token!==revision||activeId!==id)return;
   if(eventsAtStart===eventRevision)states.set(id,result);if(details){detail=result;loading=false;raw();}draw();
  }catch(error){if(token!==revision||id!==activeId)return;if(details){detail={records:{available:false,reason:String(error.message).replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'')}};loading=false;raw();}draw();}
 }
 window.YCAtlasChatContext={
  select(id){if(activeId===id)return;activeId=id;revision++;detail=null;loadedId=null;draw();if($('context-dialog').open)void refresh(true);else void refresh();},
  update(event){if(!enabled||!event.chatId)return;eventRevision++;states.set(event.chatId,{available:true,...event.context});if(event.chatId===activeId){draw();if($('context-dialog').open&&!loading&&event.context?.compaction?.status==='completed'&&detail?.compaction?.id!==event.context.compaction.id)void refresh(true);}},
  reload(useCodex=true){enabled=useCodex;states.clear();revision++;detail=null;if(!enabled&&$('context-dialog').open)$('context-dialog').close();draw();void refresh($('context-dialog').open);}
 };
 $('chat-context-button').onclick=()=>{if(document.querySelector('dialog[open]'))return;$('context-dialog').showModal();draw();if(loadedId!==activeId||!detail)void refresh(true);else{raw();void refresh(true);}};
 $('context-close').onclick=()=>$('context-dialog').close();
 $('context-dialog').addEventListener('close',()=>{$('chat-context-button').focus({preventScroll:true});});
 $('context-refresh').onclick=()=>refresh(true);
 for(const tab of document.querySelectorAll('[data-context-view]')){
  tab.onclick=()=>{view=tab.dataset.contextView;raw();};
  tab.onkeydown=event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const tabs=[...document.querySelectorAll('[data-context-view]')],index=tabs.indexOf(tab),next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;tabs[next].click();tabs[next].focus();};
 }
 $('context-copy').onclick=async()=>{try{await navigator.clipboard.writeText($('context-raw').textContent);$('context-copy').textContent='Copied';setTimeout(()=>{$('context-copy').textContent='Copy JSON';},1600);}catch{$('context-source-note').textContent='Copy unavailable. Select the JSON below to copy it.';}};
 draw();
})();
