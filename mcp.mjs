// Launch as a local stdio subprocess from an approved MCP client. Stdout is JSON-RPC only.
import { createInterface } from 'node:readline';
import { createDispatcher } from './mcp-protocol.mjs';
import { tokenConfigured } from './developer.mjs';
const token=process.env.WORKBRAIN_CONTEXT_TOKEN||'';
const port=Number(process.env.WORKBRAIN_CONTEXT_PORT||process.env.PORT||8787);
if(!tokenConfigured(token)||!Number.isInteger(port)||port<1||port>65535){
  process.stderr.write('WorkBrain MCP requires a valid WORKBRAIN_CONTEXT_TOKEN and local port.\n');
  process.exit(1);
}
const allowUnreviewed=process.env.WORKBRAIN_ALLOW_UNREVIEWED==='1';
const dispatch=createDispatcher({allowUnreviewed,readContext:async args=>{
  const response=await fetch('http://127.0.0.1:'+port+'/api/context/search',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(args),signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('Context API unavailable');
  return response.json();
}});
const lines=createInterface({input:process.stdin,crlfDelay:Infinity});
for await(const line of lines){
  let response;
  if(line.length>100000){response={jsonrpc:'2.0',id:null,error:{code:-32600,message:'Request too large'}};}
  else{
    try{response=await dispatch(JSON.parse(line));}
    catch{response={jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid JSON'}};}
  }
  if(response)process.stdout.write(JSON.stringify(response)+'\n');
}
