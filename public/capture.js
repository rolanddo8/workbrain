export const RATE=16000, MAX_SECONDS=3600, MAX_SAMPLES=RATE*MAX_SECONDS;
export function selectedSources({consent,system,mic}){
  if(consent!==true)throw Error('Confirm permission before accessing audio.');
  if(!system&&!mic)throw Error('Select at least one audio input.');
  if(system&&mic&&system===mic)throw Error('Choose separate system and microphone inputs.');
  return [['system',system],['microphone',mic]].filter(([,id])=>id).map(([kind,id])=>({kind,id}));
}
export function toPCM16(samples){
  const result=new Int16Array(samples.length);
  for(let i=0;i<samples.length;i++){const v=Math.max(-1,Math.min(1,Number.isFinite(samples[i])?samples[i]:0));result[i]=Math.round(v*(v<0?32768:32767))}
  return result;
}
export function wavBlob(chunks,rate=RATE){
  const length=chunks.reduce((sum,c)=>sum+c.length,0);
  if(length>MAX_SAMPLES)throw Error('Recording exceeds the size limit.');
  const header=new ArrayBuffer(44),v=new DataView(header);
  const tag=(i,s)=>[...s].forEach((c,n)=>v.setUint8(i+n,c.charCodeAt(0)));
  tag(0,'RIFF');v.setUint32(4,36+length*2,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,length*2,true);
  return new Blob([header,...chunks.map(c=>{const b=new ArrayBuffer(c.length*2),d=new DataView(b);for(let i=0;i<c.length;i++)d.setInt16(i*2,c[i],true);return b})],{type:'audio/wav'});
}
export class CaptureSession{
  constructor({media=navigator.mediaDevices,Audio=globalThis.AudioContext,Node=globalThis.AudioWorkletNode,onLevel=()=>{},onPCM=()=>{},onEnded=()=>{},retain=true}={}){
    Object.assign(this,{media,Audio,Node,onLevel,onPCM,onEnded,retain});this.tracks=[];this.state='idle';
  }
  async open(sources){
    if(this.state!=='idle')throw Error('Capture is already active.');this.state='opening';
    try{
      this.ctx=new this.Audio({sampleRate:RATE});
      if(this.ctx.sampleRate!==RATE)throw Error('Browser could not provide 16 kHz audio.');
      await this.ctx.resume();await this.ctx.audioWorklet.addModule('/pcm-worklet.js');
      for(const source of sources){
        const stream=await this.media.getUserMedia({audio:{deviceId:{exact:source.id},echoCancellation:false,noiseSuppression:false,autoGainControl:false},video:false});
        const record={kind:source.kind,stream,chunks:[],samples:0};this.tracks.push(record);
        if(this.state!=='opening')throw Error('Capture cancelled.');
        const input=this.ctx.createMediaStreamSource(stream),node=new this.Node(this.ctx,'workbrain-pcm',{numberOfOutputs:1,outputChannelCount:[1]});
        Object.assign(record,{input,node});
        node.port.onmessage=({data})=>{
          if(data.type==='stopped'){record.ack?.();return}
          if(data.type!=='pcm'||!['recording','stopping'].includes(this.state))return;
          const remaining=MAX_SAMPLES-record.samples;const pcm=data.samples.subarray(0,Math.max(0,remaining));if(!pcm.length)return;
          record.samples+=pcm.length;
          if(this.retain)record.chunks.push(toPCM16(pcm));
          let energy=0;for(const v of pcm)energy+=v*v;
          this.onLevel(record.kind,Math.sqrt(energy/pcm.length));this.onPCM(record.kind,pcm);
          if(record.samples>=MAX_SAMPLES&&this.state==='recording')this.onEnded('Recording limit reached.');
        };
        for(const t of stream.getTracks())t.addEventListener('ended',()=>{if(this.state==='recording')this.onEnded('An audio input disconnected.')});
        input.connect(node);node.connect(this.ctx.destination);
      }
      this.state='recording';for(const t of this.tracks)t.node.port.postMessage('start');
    }catch(e){await this.close();throw e}
  }
  async stop(){
    if(this.state!=='recording')return this.tracks;this.state='stopping';
    await Promise.all(this.tracks.map(t=>new Promise(resolve=>{const timeout=setTimeout(resolve,1000);t.ack=()=>{clearTimeout(timeout);resolve()};t.node.port.postMessage('stop')})));
    await this.close();return this.tracks;
  }
  async close(){
    this.state='closed';
    for(const t of this.tracks){for(const s of t.stream.getTracks())s.stop();try{t.input?.disconnect();t.node?.disconnect()}catch{}}
    if(this.ctx&&this.ctx.state!=='closed')await this.ctx.close().catch(()=>{});
  }
}
