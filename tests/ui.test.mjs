import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8').replace(/\nboot\(\);\s*$/,'');
function fixture(){
  const elements=new Map(),events=new Map();
  const get=selector=>{if(!elements.has(selector))elements.set(selector,{innerHTML:'',className:'',addEventListener(){},querySelectorAll(){return []},showModal(){this.open=true}});return elements.get(selector)};
  const context=vm.createContext({document:{querySelector:get,addEventListener:(e,f)=>events.set(e,f)},window:{addEventListener(){}},location:{hash:''},console});
  vm.runInContext(source,context);
  return {get,run:code=>vm.runInContext(code,context),events};
}
test('UI rendering smoke: import consent, provenance, review, tracking and due reminders',()=>{
  const ui=fixture();
  ui.run("importDialog()");
  assert.match(ui.get('#modal').innerHTML,/name="consent" required/);
  assert.match(ui.get('#modal').innerHTML,/id="transcript-file"/);
  ui.run(`state={entities:[],meetings:[{id:'m',revision:1,title:'Synthetic',date:'2026-01-01',consent:{state:'confirmed',at:'2026-01-01'},sourceName:'demo.vtt',sourceFormat:'vtt',transcript:'<source>',actions:[{id:'a',text:'I will test',sourceQuote:'<source>',status:'open',evidence:{speaker:'<Alex>',startMs:10000,endMs:12000},review:{state:'unreviewed',version:0,history:[]},tracking:{state:'open',assignee:'Alex',dueDate:'2000-01-01',version:0,history:[]}}]}]};viewMeeting('m')`);
  assert.match(ui.get('#modal').innerHTML,/demo.vtt/);
  assert.match(ui.get('#modal').innerHTML,/&lt;Alex&gt; · 00:00:10–00:00:12/);
  assert.match(ui.get('#modal').innerHTML,/Track action/);
  assert.doesNotMatch(ui.get('#modal').innerHTML,/<source>/);
  ui.run("trackDialog('m','a')");
  assert.match(ui.get('#modal').innerHTML,/id="tracking-form"/);
  ui.run("loading=false;current='dashboard';render()");
  assert.match(ui.get('#app').innerHTML,/1 due \/ overdue/);
});
test('UI rendering smoke: model, hybrid mode and developer settings disclaimers',()=>{
  const ui=fixture();
  ui.run("loading=false;current='ask';askResult={query:'demo',answer:'Reported evidence [1]',sources:[],sections:[{kind:'evidence',citations:[{source:1,quote:'<example>'}]}],retrieval:{mode:'hybrid',partial:true},generation:{mode:'local-model'}};render()");
  assert.match(ui.get('#app').innerHTML,/Validated citation excerpts/);
  assert.match(ui.get('#app').innerHTML,/&lt;example&gt;/);
  assert.match(ui.get('#app').innerHTML,/Hybrid search \(bounded index\)/);
  assert.match(ui.get('#app').innerHTML,/name="retrievalOnly"/);
  ui.run("current='settings';system={contextEnabled:true};render()");
  assert.match(ui.get('#app').innerHTML,/Read-only context API enabled/);
});

test('recorded meeting UI distinguishes source labels and reviewable annotations from raw transcript',()=>{
  const ui=fixture();ui.run(`state={entities:[{id:'x',name:'Example <service>'}],meetings:[{id:'r',title:'Recording',date:'2026-01-01',revision:1,transcript:'Raw transcript',recording:{language:'en',pass:'second-pass',sources:['system','microphone'],initialLiveTranscript:'<original live>'},corrections:[{id:'c',quote:'<heard>',entityName:'Example <service>',state:'pending',version:0,origin:'suggested'}]}]};viewMeeting('r')`);
  const html=ui.get('#modal').innerHTML;
  assert.match(html,/source labels only, not speaker identities/);assert.match(html,/&lt;original live&gt;/);assert.match(html,/&lt;heard&gt;/);assert.match(html,/data-action="review-term"/);assert.match(html,/id="correction-form"/);
});
