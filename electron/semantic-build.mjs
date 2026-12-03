// A completed model job can retain native/IPC handles. Completion is an explicit
// worker message; process exit alone must never keep the snapshot unpublished.
export function runSemanticBuild({fork,modulePath,options,progress=()=>{},timeoutMs=30*60*1000}){
 return new Promise((resolve,reject)=>{
  let child,settled=false,exited=false,lastError='',pending='';
  const finish=error=>{
   if(settled)return;settled=true;clearTimeout(timer);
   if(child&&!exited)try{child.kill();}catch{}
   error?reject(error):resolve();
  };
  const timer=setTimeout(()=>finish(new Error('Description maps took too long to finish. The previous snapshot is still active. You can retry the update.')),timeoutMs);
  try{
   child=fork(modulePath,[],options);
   child.stdout?.on('data',chunk=>{if(settled)return;pending+=String(chunk);const lines=pending.split(/\r?\n/);pending=lines.pop().slice(-4000);for(const line of lines)if(line.trim())progress(line.trim().slice(-1000));});
   child.stderr?.on('data',chunk=>{lastError=(lastError+String(chunk)).slice(-2000);});
   child.on('message',message=>{if(message?.type==='semantic-build-complete')finish();});
   child.on('error',error=>finish(new Error(error instanceof Error?error.message:'The description-map process stopped unexpectedly.')));
   child.on('exit',code=>{exited=true;finish(code===0?undefined:new Error(lastError.trim()||'Could not rebuild description maps.'));});
  }catch(error){finish(error);}
 });
}
