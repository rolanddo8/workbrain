// Adapter for TinyASR's single-thread WASM C ABI at upstream c2e03f26442ab2e4b9e14c3919a85eede2f86d84.
// Upstream API: https://github.com/dkaraush/tinyasr (Apache-2.0). No third-party binary is bundled.
const models={en:'en-ru-uk.tzf.gz',vi:'vi.tzf.gz'};
let wasm,model=0,session=0,file=0,language='';
const mem=()=>new Uint8Array(wasm.memory.buffer);
function readString(ptr){
  if(!ptr)return '';const bytes=mem();let end=ptr;
  while(end<bytes.length&&end-ptr<8_000_000&&bytes[end])end++;
  if(end===bytes.length||end-ptr>=8_000_000)throw Error('Invalid TinyASR response');
  return new TextDecoder().decode(bytes.subarray(ptr,end));
}
function withBytes(bytes,fn){const ptr=wasm.tinyasr_alloc(bytes.length);if(!ptr)throw Error('TinyASR allocation failed');try{mem().set(bytes,ptr);return fn(ptr,bytes.length)}finally{wasm.tinyasr_dealloc(ptr,bytes.length)}}
const withPCM=(samples,fn)=>withBytes(new Uint8Array(samples.buffer,samples.byteOffset,samples.byteLength),p=>fn(p,samples.length));
function withError(fn){const ptr=wasm.tinyasr_alloc(512);if(!ptr)throw Error('TinyASR allocation failed');try{mem()[ptr]=0;const value=fn(ptr,512);if(!value)throw Error(readString(ptr)||'TinyASR initialization failed');return value}finally{wasm.tinyasr_dealloc(ptr,512)}}
async function asset(name,gzip=false){
  const res=await fetch('/asr-assets/'+name,{cache:'no-store',redirect:'error'});if(!res.ok)throw Error('Local TinyASR asset missing: '+name+'. See setup instructions.');
  if(!gzip)return res.arrayBuffer();
  if(!res.body||!globalThis.DecompressionStream)throw Error('Browser lacks gzip decompression support.');
  return new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
async function init(lang){
  if(!models[lang])throw Error('Unsupported transcription language.');
  if(model)throw Error('TinyASR already initialized.');
  const [bin,vad,weights]=await Promise.all([asset('tinyasr.wasm'),asset('silero_vad.onnx.gz',true),asset(models[lang],true)]);
  wasm=(await WebAssembly.instantiate(bin,{env:{now:()=>performance.now()/1000}})).instance.exports;
  const required=['tinyasr_alloc','tinyasr_dealloc','tinyasr_load','tinyasr_session_new','tinyasr_session_push','tinyasr_session_finish','tinyasr_session_free','tinyasr_clock','tinyasr_file_new','tinyasr_file_push','tinyasr_file_next','tinyasr_file_finish','tinyasr_file_free'];
  if(!wasm.memory||required.some(k=>typeof wasm[k]!=='function'))throw Error('TinyASR WASM version does not match the expected ABI.');
  model=withBytes(new Uint8Array(weights),(p,n)=>withBytes(new Uint8Array(vad),(v,nv)=>withError((e,ne)=>wasm.tinyasr_load(p,n,v,nv,e,ne))));
  language=lang;
}
function create(fn){return withBytes(new TextEncoder().encode(language+'\0'),p=>withError((err,n)=>fn(p,err,n)))}
function events(ptr){const result=JSON.parse(readString(ptr)||'[]');if(!Array.isArray(result))throw Error('Invalid TinyASR output');return result}
function drain(){const result=[];for(let ptr;(ptr=wasm.tinyasr_file_next(file));){result.push({type:'commit',words:events(ptr)})}return result}
self.onmessage=async({data:m})=>{
  try{
    let result=[];
    switch(m.type){
      case 'init':await init(m.language);break;
      case 'start':if(!model||session||file)throw Error('TinyASR state mismatch');session=create((l,e,n)=>wasm.tinyasr_session_new(model,l,wasm.tinyasr_clock(),4,0,e,n));break;
      case 'audio':if(!session)throw Error('No live session');result=events(withPCM(m.samples,(p,n)=>wasm.tinyasr_session_push(session,p,n)));break;
      case 'stop':if(!session)throw Error('No live session');try{result=events(wasm.tinyasr_session_finish(session))}finally{wasm.tinyasr_session_free(session);session=0}break;
      case 'file-start':if(!model||session||file)throw Error('TinyASR state mismatch');file=create((l,e,n)=>wasm.tinyasr_file_new(model,l,4,e,n));break;
      case 'file-audio':if(!file)throw Error('No file session');withPCM(m.samples,(p,n)=>wasm.tinyasr_file_push(file,p,n));result=drain();break;
      case 'file-stop':if(!file)throw Error('No file session');try{wasm.tinyasr_file_finish(file);result=drain()}finally{wasm.tinyasr_file_free(file);file=0}break;
      default:throw Error('Unknown TinyASR operation');
    }
    self.postMessage({id:m.id,events:result});
  }catch(e){self.postMessage({id:m.id,error:String(e.message||e)})}
};
