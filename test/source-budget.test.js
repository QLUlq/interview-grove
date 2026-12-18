import test from 'node:test';
import assert from 'node:assert/strict';
import { fitSourceBudget } from '../public/source-budget.js';
import { extractMaterials } from '../model.mjs';
import { requestModelJSON,beginModelRequest } from '../model-routing.mjs';

test('short-context source fitting preserves every file and reports explicit omissions',()=>{
  const sources=Array.from({length:80},(_,i)=>({id:`s${i}`,path:`watch/${i}.c`,text:'a'.repeat(1000)})),copy=structuredClone(sources),fit=fitSourceBudget(sources);
  assert.equal(fit.sources.length,80);assert.ok(fit.characters<=20000);assert.equal(fit.clipped,80);assert.equal(fit.originalCharacters,80000);assert.deepEqual(sources,copy);assert.deepEqual(fit.sources.map(s=>s.path),sources.map(s=>s.path));
  assert.equal(fitSourceBudget([{id:'a',path:'main.c',text:'small'}]).adapted,false);
});
test('qwen-max reading passes fitted excerpts to the model and saves the same cited excerpts',async()=>{
  const sources=Array.from({length:40},(_,i)=>({id:`s${i}`,path:`demo/${i}.c`,text:`start_${i}();\n`+'int value=0;\n'.repeat(160)+`\nfinish_${i}();`}));
  const config={key:'test-placeholder',base:'https://example.invalid',model:'qwen-max'};
  const {material}=await extractMaterials({kind:'project',sources},config,async(_,options)=>{
    const input=JSON.parse(JSON.parse(options.body).messages[1].content);assert.ok(input.sources.reduce((n,s)=>n+s.text.length,0)<=20000);assert.equal(input.sources.length,40);
    return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({summary:'项目功能依据部分片段整理',sections:[{title:'输入处理',detail:'读取片段核对',refs:[{sourceId:'s0',quote:'start_0();'}]}]})}}]});
  });
  assert.equal(material.coverage.modelAdapted,true);assert.equal(material.coverage.modelCharacters,material.sources.reduce((n,s)=>n+s.text.length,0));assert.ok(material.coverage.originalCharacters>material.coverage.modelCharacters);
});
test('input overflow, output truncation and timeout have distinct safe errors instead of quota claims',async()=>{
  for(const [fetcher,pattern] of [
    [async()=>Response.json({error:{code:'invalid_parameter_error',message:'Range of input length should be [1, 30720] private-details'}},{status:400}),/输入长度限制/],
    [async()=>Response.json({choices:[{finish_reason:'length',message:{content:'{'}}]}),/被截断/],
    [async()=>{throw new DOMException('private-details','TimeoutError');},/超时/]
  ]){
    await assert.rejects(requestModelJSON(beginModelRequest({key:'test-key',base:'https://example.invalid',model:'test'}),[{role:'user',content:'test'}],fetcher,v=>v),e=>pattern.test(e.message)&&!e.message.includes('private-details'));
  }
});
