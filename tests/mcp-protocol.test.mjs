import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDispatcher,parseToolArgs} from '../mcp-protocol.mjs';
const req=(method,params={},id=1)=>({jsonrpc:'2.0',method,params,id});
test('legacy handshake, verified default and read-only tool',async()=>{
  const calls=[];
  const dispatch=createDispatcher({readContext:async args=>{calls.push(args);return {sources:[]}}});
  assert.equal((await dispatch(req('tools/list'))).error.code,-32000);
  assert.equal((await dispatch(req('initialize',{protocolVersion:'2025-11-25'}))).result.protocolVersion,'2025-11-25');
  assert.equal(await dispatch({jsonrpc:'2.0',method:'notifications/initialized'}),null);
  assert.equal((await dispatch(req('tools/list'))).result.tools.length,1);
  assert.equal((await dispatch(req('tools/call',{name:'search_work_context',arguments:{query:' test '}}))).result.isError,false);
  assert.equal(calls[0].verifiedOnly,true);
  assert.equal((await dispatch(req('tools/call',{name:'search_work_context',arguments:{query:'test',verifiedOnly:false}}))).result.isError,true);
  assert.equal(calls.length,1);
  assert.equal((await dispatch(req('tools/call',{name:'search_work_context',arguments:{query:'test',extra:'bad'}}))).result.isError,true);
});
test('modern discovery, stateless read-only tools and wrong-version errors',async()=>{
  const dispatch=createDispatcher({readContext:async()=>({sources:[]})});
  const _meta={'io.modelcontextprotocol/protocolVersion':'2026-07-28'};
  assert.equal((await dispatch(req('server/discover'))).result.supportedVersions[0],'2026-07-28');
  assert.equal((await dispatch(req('tools/list',{_meta}))).result.resultType,'complete');
  assert.equal((await dispatch(req('tools/list',{_meta:{'io.modelcontextprotocol/protocolVersion':'9999-99-99'}}))).error.code,-32022);
  assert.equal((await dispatch(req('tools/call',{_meta,name:'delete'}))).error.code,-32602);
});
test('strict input boundaries',()=>{
  assert.deepEqual(parseToolArgs({query:' test '}),{query:'test',verifiedOnly:true,asOf:null,limit:6});
  for(const input of [{query:''},{query:'x',asOf:'2026-02-31'},{query:'x',limit:9},{query:'x',verifiedOnly:'false'}])assert.throws(()=>parseToolArgs(input));
});

