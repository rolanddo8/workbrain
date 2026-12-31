import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkToken,tokenConfigured,validateReferences,readDeveloperContext} from '../developer.mjs';

test('developer token and references reject malformed values and unsafe destinations',()=>{
  const token='a'.repeat(48);
  assert.equal(tokenConfigured(token),true);assert.equal(checkToken('Bearer '+token,token),true);
  assert.equal(checkToken('Bearer '+token+'x',token),false);assert.equal(checkToken('',token),false);
  assert.equal(tokenConfigured('short'),false);
  const refs=validateReferences([{provider:'github',kind:'pull',key:'example/project#123',label:'Synthetic'},{provider:'jira',kind:'issue',key:'DEMO-1'}]);
  assert.equal(refs[0].url,'https://github.com/example/project/pull/123');assert.equal(refs[1].url,null);
  for(const key of ['https://bad.example','../repo#1','x/..#1','x/a?bad#1'])assert.throws(()=>validateReferences([{provider:'github',kind:'pull',key}]));
  assert.throws(()=>validateReferences([{provider:'jira',kind:'issue',key:'https://evil.example'}]));
  assert.throws(()=>validateReferences([{provider:'github',kind:'pull',key:'a/b#1',url:'https://evil.example'}]));
  assert.throws(()=>validateReferences([{provider:'jira',kind:'issue',key:'DEMO-1'},{provider:'jira',kind:'issue',key:'DEMO-1'}]));
});
test('read-only context rejects unreviewed mode by default and returns no full transcripts',()=>{
  const state={meetings:[{id:'a',title:'Demo',date:'2026-01-01',transcript:'Example stores demo requests.',knowledge:[{id:'claim',text:'Example stores demo requests.',sourceQuote:'Example stores demo requests.',review:{state:'verified'}}]}],entities:[]};
  const result=readDeveloperContext({state,input:{query:'demo'}});
  assert.equal(result.verifiedOnly,true);
  assert.equal(result.sources[0].claimId,'claim');
  assert.ok(!Object.hasOwn(result.sources[0],'transcript'));
  assert.throws(()=>readDeveloperContext({state,input:{query:'demo',verifiedOnly:false}}));
});
