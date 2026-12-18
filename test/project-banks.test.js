import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { ProjectBanks, bankFingerprint, generateBankModule } from '../project-banks.mjs';
import { createVerification } from '../public/framework.js';
import { validPlan, projectStageSequence } from '../public/plan.js';
import { answerWithModel } from '../model.mjs';
import { Store } from '../store.mjs';
import { createServer } from '../server.mjs';
import { fullAnswer, bankReady, completeModule, pointComplete, generateBankOutline, generatePointAnswers, generateRootAnswer, bankQuestionProblem } from '../bank-learning.mjs';
import { explainAnswer } from '../reference.mjs';

const config={key:'test-placeholder',base:'https://example.invalid',model:'test-model'};
const response=raw=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(raw)}}]});
function fixture(minutes=20){
  const sections=Array.from({length:6},(_,i)=>({id:`section-${i}`,title:`功能${i+1}`,detail:'处理用户输入并更新显示',refs:[{sourceId:`s${i}`,quote:`update_${i}();`}]}));
  const material={version:1,kind:'project',summary:'练习用简化项目',sources:sections.map((s,i)=>({id:`s${i}`,path:`demo/module${i}.js`,text:`function run(){\n  update_${i}();\n}`})),sections,coverage:{included:6,readable:6,clipped:0}};
  const stages=projectStageSequence(minutes===10?4:6),s=createVerification('job','跟课程学习，未做独立测试。');
  s.material=material;s.runtime='ai';s.model='test-model';s.plan={version:1,track:'project',scope:'whole',module:'',minutes,maxAnswers:minutes===10?5:8,approach:'project-understanding-v1',nodes:stages.map((stage,i)=>({id:`material-${i}`,stage,label:sections[i].title,target:'理解功能过程',question:`请说明第${i+1}部分功能从输入到结果的过程？`,sectionIds:[sections[i].id]})),deferred:[]};s.messages=[{role:'assistant',text:s.plan.nodes[0].question}];
  return {body:{track:'project',material,scope:'whole',module:'',minutes,supplement:s.project},session:s};
}
function service(t,options={}){const root=mkdtempSync(path.join(tmpdir(),'interview-bank-')),banks=new ProjectBanks({root,config,outline:options.generate|| (async(b,s)=>moduleResult(b,s)),rootAnswer:async(b,q)=>({...q,...answerFields()}),...options});t.after(()=>{banks.close();rmSync(root,{recursive:true,force:true});});return banks;}
const user=()=>({id:randomUUID()});
function answerFields(){return {followups:['如果输入缺少必要字段，结果应该怎样核对？'],reference:'根据给定源码，输入进入处理模块后会更新当前状态，再由后续显示或保存路径产生结果。解释时需要分清用户操作、内存状态和外部结果之间的关系，不能仅凭函数名称判断顺序，也不能把计划中的验证说成已经测得的成果。关键条件与调用范围仍需结合完整代码和运行现象核对。',keyPoints:['先说明输入来源和处理条件。','区分内存状态与用户可见的结果。'],steps:['读取输入并核对有效条件。','完成处理后检查对应的输出变化。'],example:'按源码理解，我会从一次实际操作开始，说明输入如何交给处理模块，再解释状态怎样更新并产生可见结果。没有完整读取或还没有运行验证的环节，我会单独指出，不把推测当作已确认的实现或测试结果。',unverified:'完整调用路径仍需核对',refs:[{sourceId:'s0',path:'demo/module0.js',quote:'update_0();',excerptLine:2}]};}
function moduleResult(bank,section){const pointId=section.id+'-point';return {sectionId:section.id,title:section.title,explanation:'输入经过处理后更新界面，运行结果仍需核对。',points:[{id:pointId,title:'输入到结果',refs:section.refs}],questions:[1,2,3].map(level=>({id:randomUUID(),sectionId:section.id,pointId,stage:'feature',level,question:`请说明${section.title}的第${level}个处理环节？`,...answerFields(),refs:[{sourceId:section.refs[0].sourceId,path:'demo/example.js',quote:section.refs[0].quote,excerptLine:2}]}))};}
function finishBank(banks,u,b){b.modules=b.sections.map(id=>moduleResult(b,b.material.sections.find(s=>s.id===id)));b.roots=b.roots.map(q=>({...q,...answerFields()}));b.status='complete';banks.save(b);}


test('banks isolate accounts, reuse fingerprints, preserve source versions and write private readable artifacts',t=>{
  const banks=service(t),u=user(),v=user(),{body,session}=fixture(),b=banks.create(u,body,session);
  assert.equal(banks.find(u,body).id,b.id);assert.equal(banks.create(u,body,session).id,b.id);assert.equal(banks.list(v).length,0);
  assert.throws(()=>banks.get(v,b.id),/不属于/);assert.throws(()=>banks.get(u,'../bad'),/编号/);assert.throws(()=>banks.list(null),/登录/);
  const changed=structuredClone(body);changed.material.sources[0].text+='\n// changed';assert.notEqual(bankFingerprint(changed),bankFingerprint(body));assert.equal(banks.find(u,changed),undefined);
  const dir=banks.directory(u,b.id);assert.ok(existsSync(path.join(dir,'question-bank.json')));assert.ok(existsSync(path.join(dir,'题库生成进度.md')));assert.ok(existsSync(path.join(dir,'题库生成进度.html')));
  assert.ok(!banks.export(u,b.id,'json',{draft:true}).content.includes('"owner"'));assert.equal(banks.view(b).remainingSeconds,null);
});

test('each generation batch persists independently, foreground work yields priority, failed batches retry without duplication',async t=>{
  let fail=true,calls=0;const banks=service(t,{generate:async(b,s)=>{calls++;if(fail)throw Error('upstream failed');return moduleResult(b,s);}}),u=user(),f=fixture(),b=banks.create(u,f.body,f.session);
  banks.start(u,b.id);let release;const foreground=banks.foreground(()=>new Promise(resolve=>release=resolve));await banks.work();assert.equal(calls,0);release();await foreground;
  await banks.work();assert.equal(b.status,'failed');assert.equal(b.modules.length,0);
  fail=false;banks.start(u,b.id);await banks.work();assert.equal(b.modules.length,1);assert.equal(b.status,'queued');
  const saved=JSON.parse(readFileSync(path.join(banks.directory(u,b.id),'question-bank.json')));assert.equal(saved.modules.length,1);
  for(let i=0;i<b.sections.length+b.roots.length;i++)await banks.work();assert.equal(b.status,'complete');assert.equal(new Set(b.modules.map(m=>m.sectionId)).size,6);
  banks.start(u,b.id);await banks.work();assert.equal(calls,7);
});

test('pause and deletion discard late generation, do not recreate files, and restart needs explicit resume',async t=>{
  let finish;const banks=service(t,{generate:(b,s)=>new Promise(resolve=>finish=()=>resolve(moduleResult(b,s)))}),u=user(),f=fixture(),b=banks.create(u,f.body,f.session);
  banks.start(u,b.id);const running=banks.work();banks.pause(u,b.id);finish();await running;assert.equal(b.modules.length,0);assert.equal(b.status,'paused');
  banks.start(u,b.id);const next=banks.work();const dir=banks.directory(u,b.id);banks.remove(u,b.id);finish();await next;banks.close();assert.equal(existsSync(dir),false);
  const second=new ProjectBanks({root:banks.root,config});t.after(()=>second.close());const c=second.create(u,f.body,f.session);second.start(u,c.id);second.close();
  const restored=new ProjectBanks({root:banks.root,config});t.after(()=>restored.close());assert.equal(restored.get(u,c.id).status,'paused');assert.equal(restored.queue.length,0);
});

test('bank sessions snapshot ordered roots, select fresh alternatives, retain valid budgets and survive bank deletion',async t=>{
  const banks=service(t),u=user(),f=fixture(),b=banks.create(u,f.body,f.session);
  finishBank(banks,u,b);
  const first=banks.session(u,b.id,{maxDepth:3}),next=banks.session(u,b.id,{maxDepth:1});
  assert.ok(validPlan(first.plan,first.material));assert.deepEqual(first.plan.nodes.map(n=>n.stage),projectStageSequence(6));assert.equal(first.plan.maxAnswers,8);assert.equal(next.plan.maxDepth,1);
  assert.ok(next.plan.nodes.some((n,i)=>n.bankQuestionId!==first.plan.nodes[i].bankQuestionId));
  b.roots[0].question='更改后的题目？';assert.notEqual(first.plan.nodes[0].question,b.roots[0].question);
  const store=new Store(':memory:');t.after(()=>store.close());const {user:account}=await store.authenticate('bank_test','password-for-test',true,'local');assert.equal(store.save(account,[first],0),1);
  banks.remove(u,b.id);assert.equal(JSON.parse(store.db.prepare('SELECT records FROM users WHERE id=?').get(account.id).records)[0].projectBankId,first.projectBankId);
});

test('three layers allow two bounded followups while first layer advances; old budgets and validators still apply',async t=>{
  const banks=service(t),u=user(),f=fixture(),b=banks.create(u,f.body,f.session),followups=moduleResult(b,b.material.sections[0]).questions;finishBank(banks,u,b);
  let s=banks.session(u,b.id,{maxDepth:3});let seen=[];
  const fetcher=async(url,options)=>{const input=JSON.parse(options.body),payload=JSON.parse(input.messages[1].content);seen.push(payload.allowedActions);return response({action:payload.allowedActions.includes('followup')?'followup':'advance',question:'请解释输入如何交给后续模块处理？',reason:'理解协作',evidence:[]});};
  s.plan.nodes[0].sectionIds=[followups[0].sectionId];delete s.plan.nodes[0].bankPointId;
  s=await answerWithModel(s,'输入交给模块处理。',{...config,bankFollowups:followups},fetcher);assert.equal(s.followupCount,1);assert.equal(s.messages.at(-1).text,followups[1].question);
  s=await answerWithModel(s,'再更新显示。',{...config,bankFollowups:followups},fetcher);assert.equal(s.followupCount,2);assert.equal(s.messages.at(-1).text,followups[2].question);
  s=await answerWithModel(s,'还需要观察运行现象。',config,fetcher);assert.equal(s.current,1);assert.deepEqual(seen.at(-1),['advance']);
  const shallow=await answerWithModel(banks.session(u,b.id,{maxDepth:1}),'说明功能过程。',config,fetcher);assert.equal(shallow.current,1);
  assert.throws(()=>banks.session(u,b.id,{maxDepth:4}),/层数/);s.plan.maxDepth=4;assert.equal(validPlan(s.plan,s.material),false);
});

test('module generation requires grounded citations and exports escape uploaded HTML',async t=>{
  const banks=service(t),u=user(),f=fixture(),b=banks.create(u,f.body,f.session),section=b.material.sections[0];let calls=0;
  const good={explanation:'模块输入到输出的说明',questions:[1,2,3].map(level=>({level,question:`这个功能的第${level}个环节怎样实现？`,reference:'参考内容',unverified:'调用路径需核对',refs:[{sourceId:'s0',quote:'update_0();'}]}))};
  const result=await generateBankModule(b,section,config,async()=>{calls++;const raw=structuredClone(good);if(calls===1)raw.questions[0].refs[0].quote='not in source';return response(raw);});
  assert.equal(calls,2);assert.equal(result.questions[0].refs[0].excerptLine,2);
  result.explanation='<script>alert(1)</script>';result.points=[{id:'point',title:'功能'}];result.questions=result.questions.map(q=>({...q,...answerFields(),pointId:'point'}));b.modules.push(result);banks.save(b);const html=banks.export(u,b.id,'html',{draft:true}).content;
  assert.ok(!html.includes('<script>alert(1)</script>'));assert.ok(html.includes('&lt;script&gt;'));assert.ok(html.includes('<h2>'));
  await assert.rejects(generateBankModule(b,section,config,async()=>{const raw=structuredClone(good);raw.questions[2].level=2;return response(raw);}),/有效内容/);
});

test('project bank HTTP operations enforce login, same origin and owner; private files are never served statically',async t=>{
  const root=mkdtempSync(path.join(tmpdir(),'bank-http-')),store=new Store(':memory:');let modelCalls=0;
  const server=createServer(config,async()=>{modelCalls++;throw Error('Unexpected model call');},store,undefined,{root});server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));store.close();rmSync(root,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${server.address().port}`,registered=await store.authenticate('http_bank','password-for-test',true,'http');const cookie=`interview_session=${registered.token}`;
  const post=(body,origin=base)=>fetch(base+'/api/project-banks',{method:'POST',headers:{'Content-Type':'application/json',cookie,origin},body:JSON.stringify(body)});
  assert.equal((await fetch(base+'/api/project-banks')).status,401);assert.equal((await post({owner:'someone_else',action:'view',id:randomUUID()})).status,409);assert.equal((await post({owner:'http_bank',action:'view',id:randomUUID()},'https://example.invalid')).status,403);
  assert.equal((await post({owner:'http_bank',action:'view',id:randomUUID()})).status,404);assert.equal((await fetch(base+'/data/project-banks/private.json')).status,404);
  const start=await fetch(base+'/api/interview/start',{method:'POST',headers:{'Content-Type':'application/json',cookie},body:JSON.stringify({owner:'someone_else',saveProjectBank:true,track:'project'})});assert.equal(start.status,409);assert.equal(modelCalls,0);
});

test('HTTP start creates a bank once, reuses it, exports for its owner and preserves session after deletion',async t=>{
  const root=mkdtempSync(path.join(tmpdir(),'bank-start-')),store=new Store(':memory:'),f=fixture();let planning=0;
  const server=createServer(config,async()=>{planning++;return response({nodes:f.session.plan.nodes});},store,undefined,{root,outline:async(b,s)=>moduleResult(b,s),rootAnswer:async(b,q)=>({...q,...answerFields()})});
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(async()=>{await new Promise(resolve=>server.close(resolve));store.close();rmSync(root,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${server.address().port}`,login=await store.authenticate('bank_start','password-for-test',true,'local'),other=await store.authenticate('bank_other','password-for-test',true,'local');
  const post=(url,body,token=login.token)=>fetch(base+url,{method:'POST',headers:{'Content-Type':'application/json',cookie:`interview_session=${token}`},body:JSON.stringify(body)});
  const first=await post('/api/interview/start',{...f.body,owner:'bank_start',saveProjectBank:true,maxDepth:3});assert.equal(first.status,200);const a=await first.json();assert.ok(a.session);assert.equal(a.preparingBank,undefined);assert.equal(a.session.bankSampling,undefined);assert.equal(a.bank.ready,false);const id=a.bank.id;
  for(let i=0;i<250;i++){const viewed=await(await post('/api/project-banks',{owner:'bank_start',action:'view',id})).json();if(viewed.bank.ready)break;await new Promise(resolve=>setTimeout(resolve,20));}
  const reused=await (await post('/api/interview/start',{...f.body,owner:'bank_start',saveProjectBank:true,maxDepth:1})).json();assert.equal(reused.session.projectBankId,id);assert.equal(planning,2);
  assert.equal((await post('/api/project-banks',{owner:'bank_other',action:'view',id:id},other.token)).status,404);
  const exported=await (await post('/api/project-banks',{owner:'bank_start',action:'export',id:id,format:'html'})).json();assert.ok(exported.content.startsWith('<!doctype html>'));
  assert.equal((await post('/api/records',{owner:'bank_start',revision:0,records:[reused.session]})).status,200);
  assert.equal((await post('/api/project-banks',{owner:'bank_start',action:'delete',id:id})).status,200);
  const state=await (await fetch(base+'/api/account',{headers:{cookie:`interview_session=${login.token}`}})).json();assert.equal(state.records[0].projectBankId,id);
});

test('coverage includes every identified module beyond eight and duration only changes the sample',t=>{
  const banks=service(t),u=user(),f=fixture(10);
  for(let i=6;i<12;i++){
    f.body.material.sources.push({id:`s${i}`,path:`demo/module${i}.js`,text:`update_${i}();`});
    f.body.material.sections.push({id:`section-${i}`,title:`功能${i+1}`,detail:'额外功能',refs:[{sourceId:`s${i}`,quote:`update_${i}();`}]});
  }
  f.body.material.coverage={included:12,readable:12,clipped:0};f.session.material=structuredClone(f.body.material);
  const b=banks.create(u,f.body,f.session);assert.equal(b.sections.length,12);
  assert.equal(bankFingerprint(f.body),bankFingerprint({...f.body,minutes:30}));assert.equal(banks.find(u,{...f.body,minutes:30}).id,b.id);
  finishBank(banks,u,b);const before=banks.view(b).questions;
  for(const minutes of [10,20,30]){const s=banks.session(u,b.id,{minutes});assert.ok(validPlan(s.plan,s.material));assert.equal(s.plan.nodes.length,minutes===10?4:minutes===20?6:8);assert.equal(banks.view(b).questions,before);assert.ok(s.plan.nodes.every(n=>fullAnswer(n.bankAnswer)));}
});

test('formal downloads and interviews are blocked until every point and root has a full answer',async t=>{
  let failPoint=true;
  const banks=service(t,{
    outline:async(b,section)=>({...moduleResult(b,section),questions:[]}),
    pointAnswers:async(b,section,point)=>{if(failPoint)throw Error('temporary');return {...moduleResult(b,section),questions:moduleResult(b,section).questions.filter(q=>q.level===point.level).map(q=>({...q,pointId:point.id}))};}
  }),u=user(),f=fixture(),b=banks.create(u,f.body,f.session);
  assert.throws(()=>banks.export(u,b.id,'md'),/尚未完成/);assert.throws(()=>banks.session(u,b.id),/尚未配齐/);
  assert.match(banks.export(u,b.id,'md',{draft:true}).filename,/生成进度/);
  banks.start(u,b.id);await banks.work();assert.equal(b.modules.length,1);assert.equal(banks.view(b).completed,0);
  await banks.work();assert.equal(b.status,'failed');assert.equal(b.modules[0].points.length,1);assert.equal(b.modules[0].questions.length,0);
  failPoint=false;banks.start(u,b.id);await banks.work();assert.equal(b.modules[0].questions.length,1);assert.equal(banks.view(b).completedPoints,0);const partial=JSON.parse(readFileSync(path.join(banks.directory(u,b.id),'question-bank.json')));assert.equal(partial.modules[0].questions.length,1);
  for(let i=0;i<40&&!bankReady(b);i++)await banks.work();assert.ok(bankReady(b));
  const v=banks.view(b,true);assert.equal(v.completed,v.total);assert.equal(v.completedPoints,v.points);assert.equal(v.completedRoots,v.totalRoots);
  assert.ok(v.modules.every(m=>m.questions.every(fullAnswer)));assert.ok(v.roots.every(fullAnswer));
  const out=banks.export(u,b.id,'md');assert.match(out.content,/点击展开参考答案/);assert.match(out.content,/追问方向/);assert.ok(!out.content.includes('口头回答示范：'));assert.ok(!out.content.includes('核心要点：'));assert.match(out.content,/代码出处（选读）/);
  assert.ok(existsSync(path.join(banks.directory(u,b.id),'项目学习与面试题库.md')));assert.ok(!existsSync(path.join(banks.directory(u,b.id),'题库生成进度.md')));
  b.roots[0].reference='看源码';assert.equal(bankReady(b),false);assert.throws(()=>banks.export(u,b.id,'json'),/尚未完成/);
});

test('module and point generators retain the source context and reject missing or placeholder answers',async t=>{
  const banks=service(t),u=user(),f=fixture(),b=banks.create(u,f.body,f.session),section=b.material.sections[0];
  let received;
  const outline=await generateBankOutline(b,section,config,async(_,options)=>{received=JSON.parse(JSON.parse(options.body).messages[1].content);return response({explanation:'这个模块读取用户输入，在核对处理条件后更新状态，再由对应路径输出结果。这里描述的是片段支持的功能关系，尚未读取的调用方需要进一步核对。',points:[{title:'输入与状态更新',questionPlan:[{level:1,focus:'输入与结果的对应关系'}],refs:[{sourceId:'s0',quote:'update_0();'}]},{title:'输出与结果验证',questionPlan:[{level:2,focus:'输出结果的检查方式'},{level:3,focus:'异常输入的边界'}],refs:[{sourceId:'s1',quote:'update_1();'}]}]});});
  assert.equal(received.sources.length,6);assert.equal(outline.points.length,2);
  let calls=0;
  const result=await generatePointAnswers(b,section,outline.points[0],config,async()=>{calls++;const questions=moduleResult(b,section).questions.filter(q=>q.level===1).map(q=>({...q,...answerFields()}));if(calls===1)delete questions[0].example;return response({questions});});
  assert.equal(calls,2);assert.equal(result.questions.length,1);assert.ok(result.questions.every(q=>q.pointId===outline.points[0].id&&fullAnswer(q)));
  await assert.rejects(generateRootAnswer(b,b.roots[0],config,async()=>response({...answerFields(),reference:'答案见代码'})),/有效内容/);
});

test('legacy completed banks reopen as resumable progress without claiming answerless questions are ready',t=>{
  const banks=service(t),u=user(),f=fixture(),b=banks.create(u,f.body,f.session),file=path.join(banks.directory(u,b.id),'question-bank.json');
  const old=JSON.parse(readFileSync(file));delete old.learningVersion;old.status='complete';old.roots.forEach(q=>delete q.reference);writeFileSync(file,JSON.stringify(old));
  const restored=new ProjectBanks({root:banks.root,config});t.after(()=>restored.close());const v=restored.view(restored.get(u,b.id),true);
  assert.equal(v.ready,false);assert.equal(v.status,'paused');assert.equal(v.roots.length,0);assert.equal(v.pendingRoots.length,b.roots.length);assert.throws(()=>restored.export(u,b.id,'md'),/尚未完成/);
});

test('bank dialogues sample saved questions only and reuse their answers even after bank deletion',async t=>{
  const banks=service(t),u=user(),f=fixture(),b=banks.create(u,f.body,f.session);finishBank(banks,u,b);
  let s=banks.session(u,b.id,{maxDepth:3});
  const snapshot=structuredClone(s.bankAnswers);
  const fetcher=async()=>response({action:'followup',question:'这是一道题库里不存在的新问题？',reason:'澄清理解',evidence:[]});
  s=await answerWithModel(s,'我不清楚具体过程',config,fetcher);
  const question=s.messages.at(-1).text;assert.ok(snapshot.some(q=>q.question===question)||s.plan.nodes.some(n=>n.question===question));
  banks.remove(u,b.id);s.completedAt=Date.now();
  const ref=await explainAnswer(s,0,config,async()=>assert.fail('saved answer should not spend another model call'));
  assert.equal(ref.example,snapshot.find(q=>q.question===s.messages[0].text).example);
});

test('background question counts follow the project outline instead of a mandatory three-layer multiplier',()=>{
  const p={id:'one',questionPlan:[{id:'first',level:1,focus:'输入与结果'}]},m={points:[p],questions:[{...answerFields(),id:'q1',pointId:'one',pointQuestionId:'first',level:1}]};
  assert.ok(completeModule(m));
  p.questionPlan.push({id:'second',level:1,focus:'另一种使用场景'});assert.equal(pointComplete(m,p),false);
  m.questions.push({...answerFields(),id:'q2',pointId:'one',pointQuestionId:'second',level:1});assert.ok(completeModule(m));
});

test('simple and complex interview options produce the same independent learning foundation',t=>{
  const a=service(t),b=service(t),u=user(),first=fixture(10),second=fixture(20);
  const x=a.create(u,{...first.body,maxDepth:1},first.session),y=b.create(u,{...second.body,maxDepth:3},second.session);
  assert.equal(x.fingerprint,y.fingerprint);assert.deepEqual(x.roots.map(q=>q.question),y.roots.map(q=>q.question));assert.deepEqual(x.sections,y.sections);
  assert.ok(!x.roots.some(q=>first.session.plan.nodes.some(n=>n.stage==='feature'&&n.question===q.question)));
});

test('ordinary interviews start while the bank generator is still blocked and keep dynamic followups',async t=>{
  const root=mkdtempSync(path.join(tmpdir(),'bank-concurrent-')),store=new Store(':memory:'),f=fixture();let release,planned=0;
  const server=createServer(config,async(_,options)=>{
    const input=JSON.parse(JSON.parse(options.body).messages[1].content);
    if(input.track&&input.sources){planned++;return response({nodes:fixture(input.minutes).session.plan.nodes});}
    return response({action:'followup',question:'能从一次具体操作说明输入是怎样进入处理流程的吗？',reason:'澄清用户描述的处理过程',evidence:[]});
  },store,undefined,{root,outline:()=>new Promise(resolve=>release=resolve)});
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));store.close();rmSync(root,{recursive:true,force:true});});
  const login=await store.authenticate('concurrent_bank','test-pass-123',true,'test'),base=`http://127.0.0.1:${server.address().port}`;
  const post=(path,body)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',cookie:`interview_session=${login.token}`},body:JSON.stringify({owner:'concurrent_bank',...body})});
  const first=await(await post('/api/interview/start',{...f.body,saveProjectBank:true,maxDepth:3})).json();
  assert.ok(first.session);assert.equal(first.bank.ready,false);assert.equal(first.session.bankSampling,undefined);
  const answered=await(await post('/api/interview/answer',{session:first.session,answer:'我把输入交给处理模块，但具体过程还没有说清。'})).json();
  assert.match(answered.session.messages.at(-1).text,/一次具体操作/);assert.equal(answered.session.turns.length,1);
  const second=await(await post('/api/interview/start',{...f.body,minutes:10,saveProjectBank:true,maxDepth:1})).json();
  assert.ok(second.session);assert.equal(second.bank.id,first.bank.id);assert.equal(second.session.plan.maxDepth,1);assert.equal(planned,2);
  release?.({sectionId:'invalid'});
});

test('bank style keeps concrete questions and rejects multi-task code-review prompts',()=>{
  assert.equal(bankQuestionProblem('项目太大读不完，系统会怎么处理？'),'');
  assert.equal(bankQuestionProblem('代码引用是真的，解释就一定正确吗？'),'');
  assert.ok(bankQuestionProblem('当上传的项目源码总字符数超过预算时，系统如何处理？请说明截取的优先级、拼接方式以及未读取内容的处理。'));
  assert.ok(bankQuestionProblem('这些配置数值分别是什么？'));
  assert.ok(bankQuestionProblem('请解释'+ '整个处理流程'.repeat(20)+'？'));
  assert.ok(fullAnswer({...answerFields(),reference:'先筛掉不相关文件，再按预算保留代码片段。页面会显示已读和省略范围，未读内容不能当作已核实依据。',example:'我会先选与项目功能有关的代码，再核对页面显示的读取范围；没有读到的部分会明确说明。'}));
});

test('restyling creates a reusable independent bank and preserves the old answers',t=>{
  const banks=service(t),u=user(),f=fixture(),old=banks.create(u,f.body,f.session);finishBank(banks,u,old);old.learningStyle=1;
  const original=structuredClone(old.modules),next=banks.restyle(u,old.id);
  assert.notEqual(next.id,old.id);assert.equal(next.learningStyle,2);assert.equal(next.modules.length,0);assert.deepEqual(old.modules,original);assert.equal(next.restyledFrom,old.id);
  assert.equal(banks.restyle(u,old.id).id,next.id);assert.equal(banks.find(u,f.body).id,next.id);
});

test('optional malformed excerpts never become citations, while exact quoted source fragments remain usable',async t=>{
  const banks=service(t),u=user(),f=fixture(),b=banks.create(u,f.body,f.session),section=b.material.sections[0];
  b.material.sources[0].text='function processUserInput(){\n  update_0();\n}';
  const result=await generatePointAnswers(b,section,{id:'p',level:1},config,async()=>response({questions:[{...answerFields(),level:1,question:'用户操作后，界面为什么会发生变化？',refs:[{sourceId:'missing',quote:'invented'},{sourceId:'s0',quote:'function processUserInput(){ ... invented(); ... update_0(); ... }'}]}]}));
  assert.equal(result.questions[0].refs.length,1);
  for(const ref of result.questions[0].refs){assert.ok(b.material.sources.find(s=>s.id===ref.sourceId).text.includes(ref.quote));assert.ok(!ref.quote.includes('invented'));}
});
