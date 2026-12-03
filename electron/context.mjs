import {createReadStream} from 'node:fs';
import {realpath,stat} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import path from 'node:path';

// These are persisted native records, not an exact replay of Codex's final request.
// Never accept a renderer-supplied path or read credentials/configuration files.
export async function readContextRecords(file,home,{maxBytes=16*1024*1024}={}){
 if(!file)return{available:false,reason:'Codex has not written context records for this thread yet.'};
 const [root,target]=await Promise.all([realpath(path.join(home,'sessions')),realpath(file)]);
 const relative=path.relative(root,target);
 if(relative.startsWith('..'+path.sep)||relative==='..'||path.isAbsolute(relative)||!/^rollout-.*\.jsonl$/.test(path.basename(target)))throw new Error('Context records are outside this Codex profile.');
 if(!(await stat(target)).isFile())throw new Error('Context records are unavailable.');
 const stream=createReadStream(target,{encoding:'utf8'}),lines=createInterface({input:stream,crlfDelay:Infinity});
 let session=null,turn=null,compaction=null,items=[],bytes=0,truncated=false,usage=null,usageReportedAt=null,compactionCount=0;
 try{for await(const line of lines){let record;try{record=JSON.parse(line);}catch{continue;}const {type,payload}=record;
  if(type==='session_meta')session=record;
  else if(type==='turn_context')turn=record;
  else if(type==='event_msg'&&payload?.type==='token_count'){usage=payload.info;usageReportedAt=Date.parse(record.timestamp)||null;}
  else if(type==='compacted'){compaction=record;compactionCount++;items=[];bytes=0;truncated=false;}
  else if(type==='response_item'){
   const size=Buffer.byteLength(line);if(size>maxBytes){truncated=true;continue;}items.push({record,size});bytes+=size;
   while(bytes>maxBytes){bytes-=items.shift().size;truncated=true;}
  }
 }}finally{lines.close();stream.destroy();}
 // Keep the original compaction record (including replacement_history) verbatim.
 // Runtime truncation/tool schemas/provider transformations are not recoverable here.
 return{available:true,session,turn,compaction,items:items.map(x=>x.record),truncated,usage,usageReportedAt,compactionCount};
}
export function contextUsage(tokenUsage,model){
 const last=tokenUsage?.last;
 if(!last)return null;
 const count=value=>Number.isSafeInteger(value)&&value>=0?value:null;
 const input=count(last.inputTokens??last.input_tokens),output=count(last.outputTokens??last.output_tokens);
 const used=count(last.totalTokens??last.total_tokens)??(input!==null&&output!==null?input+output:null);
 if(used===null)return null;
 return{used,input,output,window:count(tokenUsage.modelContextWindow)>0?tokenUsage.modelContextWindow:null,model,updatedAt:Date.now()};
}
export function redactContext(value,secret){
 if(!secret)return value;
 return JSON.parse(JSON.stringify(value).replaceAll(JSON.stringify(secret).slice(1,-1),'[redacted]'));
}
