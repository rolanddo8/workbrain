// Capture mono 16kHz PCM, with no audible monitoring. Buffers are sent in 200ms chunks.
class WorkBrainPCM extends AudioWorkletProcessor {
  constructor(){super();this.buffer=new Float32Array(3200);this.used=0;this.active=false;this.port.onmessage=({data})=>{
    if(data==='start'){this.active=true}
    if(data==='stop'){this.active=false;this.flush();this.port.postMessage({type:'stopped'})}
  }}
  flush(){if(this.used){const samples=this.buffer.slice(0,this.used);this.port.postMessage({type:'pcm',samples},[samples.buffer]);this.used=0}}
  process(inputs,outputs){
    for(const channel of outputs[0]||[])channel.fill(0);
    if(!this.active)return true;
    const channels=inputs[0]||[];const frames=outputs[0]?.[0]?.length||128;
    for(let i=0;i<frames;i++){let value=0;for(const channel of channels)value+=channel[i]||0;this.buffer[this.used++]=channels.length?value/channels.length:0;if(this.used===this.buffer.length)this.flush()}
    return true;
  }
}
registerProcessor('workbrain-pcm',WorkBrainPCM);
