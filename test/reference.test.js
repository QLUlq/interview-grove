import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createVerification } from '../public/framework.js';
import { explainAnswer } from '../reference.mjs';
import { validReference } from '../public/reference-schema.js';
import { referenceHTML, referenceText, mountReference } from '../public/reference.js';
import { branchSession } from '../public/branch.js';
import { sessionNodes } from '../public/plan.js';
import { Store } from '../store.mjs';
import { createServer } from '../server.mjs';
const config={key:'test-placeholder',base:'https://example.invalid',model:'test'};
const example={version:1,basis:'knowledge',points:['确认表示接收进度，不等同于应用处理完成。'],steps:['发送数据。','接收方返回确认。','未按预期得到确认时按协议处理重传。'],example:'我理解确认机制让发送方知道接收进度，具体重传时机还需要结合计时和重复确认解释。',caveats:['不是每个数据包都必须单独确认。'],check:'确认报文丢失时，为什么不等于数据一定丢失？',refs:[]};
const reply=raw=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(raw)}}]});
function session(project=false) {
  const s=createVerification(project?'job':'academic','跟课程完成，还未测量',{anchor:project?'':'TCP'});
  const node=sessionNodes(s)[0];
  s.turns=[{node:node.id,text:'我不知道确认机制怎样工作',signals:[]}];
  s.messages.push({role:'user',text:s.turns[0].text});s.completedAt=Date.now();
  if(project){
    s.material={version:1,kind:'project',summary:'保存设置',sources:[{id:'code',path:'watch/alarm.c',text:'void save(){erase();write();}'},{id:'entry',path:'watch/menu.c',text:'void confirm(){save();}'}],sections:[{id:'settings',title:'设置保存',detail:'保存流程',refs:[{sourceId:'code',quote:'erase();write();'}]}],coverage:{included:2,readable:2,clipped:0}};
    s.plan={version:1,track:'project',scope:'whole',module:'',minutes:10,maxAnswers:5,nodes:Array.from({length:4},(_,i)=>({id:'n'+i,label:'设置',target:'理解保存',question:`第${i+1}步怎样保存？`,sectionIds:['settings']})),deferred:[]};
    s.turns[0].node='n0';s.messages[0].text='修改设置后什么时候写入 Flash？';
  }
  return s;
}
test('reference teaches knowledge separately from rewriting an uncertain answer and rejects unfinished sessions',async()=>{
  const s=session(), snapshot=structuredClone(s);
  const r=await explainAnswer(s,0,config,async(_,options)=>{
    const body=JSON.parse(options.body),input=JSON.parse(body.messages[1].content);
    assert.equal(input.question,s.messages[0].text);assert.equal(input.answer,s.turns[0].text);assert.match(body.messages[0].content,/不要只润色/);
    return reply(example);
  });
  assert.equal(r.model,'test');assert.deepEqual(s,snapshot);
  await assert.rejects(explainAnswer({...s,completedAt:null},0,config),{status:400});
  await assert.rejects(explainAnswer(s,5,config),{status:400});
});
test('project teaching gets retained call sites and requires exact source evidence or explicit insufficiency',async()=>{
  const s=session(true), raw={...example,basis:'material',refs:[{sourceId:'code',quote:'erase();write();'}]};let calls=0;
  const r=await explainAnswer(s,0,config,async(_,options)=>{
    const input=JSON.parse(JSON.parse(options.body).messages[1].content);assert.equal(input.sources.length,2);assert.equal(input.sources[1].path,'watch/menu.c');
    calls++;return reply(calls===1?{...raw,refs:[{sourceId:'code',quote:'CRC_OK'}]}:raw);
  });
  assert.equal(calls,2);assert.ok(validReference(r,s));assert.ok(!validReference({...raw,refs:[]},s));
  assert.ok(validReference({...raw,basis:'insufficient',refs:[]},s));assert.ok(!validReference({...raw,basis:'knowledge'},s));
});
test('reference rendering and export retain learning content, escape code and branch removes stale teaching',()=>{
  const s=session();s.references={0:{...example,example:'<script>alert(1)</script>'}};
  assert.match(referenceHTML(s.references[0],s),/&lt;script&gt;/);assert.ok(!referenceHTML(s.references[0],s).includes('<script>'));
  assert.match(referenceText(example,s),/确认报文丢失/);
  const branch=branchSession(s,0,sessionNodes(s));assert.equal(branch.references,undefined);assert.ok(s.references);
});
test('reference generation is explicit, survives leaving, deduplicates and is cached',async t=>{
  let calls=0, release, click;
  t.mock.method(globalThis,'fetch',async()=>{calls++;await new Promise(resolve=>release=resolve);return Response.json({reference:example});});
  const s=session(), host=()=>({isConnected:true,innerHTML:'',querySelector:()=>({addEventListener:(_,fn)=>click=fn})});
  let saves=0,busy=0;const options={owner:'guest',save:()=>saves++,onBusy:delta=>busy+=delta};
  const first=host();mountReference(first,s,0,options);assert.equal(calls,0);click();first.isConnected=false;
  const reopened=host();mountReference(reopened,s,0,options);assert.equal(calls,1);assert.equal(busy,1);
  release();await new Promise(resolve=>setImmediate(resolve));assert.equal(saves,1);assert.equal(busy,0);assert.match(reopened.innerHTML,/可以这样回答/);
  mountReference(host(),s,0,options);assert.equal(calls,1);
});
test('reference failures wait for explicit retry and do not overwrite answers',async t=>{
  let calls=0,click;
  t.mock.method(globalThis,'fetch',async()=>{calls++;return Response.json({error:'额度不足'},{status:502});});
  const s=session(), original=s.turns[0].text,host={isConnected:true,innerHTML:'',querySelector:()=>({addEventListener:(_,fn)=>click=fn})},options={owner:'guest',save:()=>{}};
  mountReference(host,s,0,options);click();await new Promise(resolve=>setImmediate(resolve));
  mountReference(host,s,0,options);assert.equal(calls,1);assert.match(host.innerHTML,/重试生成/);assert.equal(s.turns[0].text,original);
});
test('account persistence accepts saved references and rejects invented citations',async()=>{
  const store=new Store(':memory:');try{
    const {user}=await store.authenticate('reference_user','test-pass-123',true,'test');
    const s=session(true);s.references={0:{...example,basis:'material',refs:[{sourceId:'entry',quote:'save();'}]}};
    assert.equal(store.save(user,[s],0),1);
    s.references[0].refs[0].quote='not present';assert.throws(()=>store.save(user,[s],1),/参考讲解/);
  }finally{store.close();}
});
test('reference HTTP checks owner and origin before generation',async t=>{
  const store=new Store(':memory:');let calls=0;
  const server=createServer(config,async()=>{calls++;return reply(example);},store,undefined,{directory:false});
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();store.close();});
  const url=`http://127.0.0.1:${server.address().port}`;
  const send=(body,origin=url)=>fetch(url+'/api/interview/reference',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify(body)});
  const body={session:session(),index:0,owner:'guest'};
  assert.equal((await send({...body,owner:'another'})).status,409);assert.equal((await send(body,'https://invalid.example')).status,403);assert.equal(calls,0);
  const result=await send(body);assert.equal(result.status,200);assert.equal((await result.json()).reference.basis,'knowledge');assert.equal(calls,1);
});
