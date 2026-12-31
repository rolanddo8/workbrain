// Test-only, synthetic response adapter. Never invokes an actual model.
const original=globalThis.fetch;
globalThis.fetch=async(url,options)=>{
  if(url!=='http://127.0.0.1:11434/api/chat')return original(url,options);
  const request=JSON.parse(options.body);
  if(request.stream!==false||options.redirect!=='error'||!request.format)throw Error('Invalid request contract');
  const data=JSON.parse(request.messages[1].content);
  let content;
  if(data.transcript!==undefined){
    const quote=data.transcript.slice(0,Math.min(85,data.transcript.length));
    content=JSON.stringify({points:[{text:'Synthetic summary of the supplied source',quote:data.title.includes('Invalid')?'not in source':quote}]});
  }else{
    const source=data.sources[0];
    content=JSON.stringify({sections:[{kind:'evidence',text:'Synthetic report from source',citations:[{source:data.query.includes('invalid')?999:source.number,quote:source.evidenceText.slice(0,80)}]},{kind:'suggestion',text:'Consider writing a test',citations:[]}]});
  }
  return new Response(JSON.stringify({message:{content}}),{status:200,headers:{'Content-Type':'application/json'}});
};
