import { escapeHTML as escape } from './html.js';
import { reportModelUsage } from './model-client.js';
const pending=new Map();
const labels={material:'结合已读代码',knowledge:'专业知识参考',framework:'经历回答框架',insufficient:'材料不足 · 部分待核对'};
export function referenceHTML(r,s) {
  const list=a=>a.map(t=>`<li>${escape(t)}</li>`).join('');
  return `<div class="reference-label">${labels[r.basis]||'学习参考'} · AI 生成${r.model?` · ${escape(r.model)}`:''}</div><small>讲解可能有误，关键结论请结合源码或教材核对。</small><h4>先理解这几个要点</h4><ul>${list(r.points)}</ul><h4>把过程串起来</h4><ol>${list(r.steps)}</ol><section class="reference-example"><h4>可以这样回答</h4><p>${escape(r.example)}</p><small>理解后再用自己的话说；个人经历以真实情况为准。</small></section><h4>容易混淆与需要核对</h4><ul>${list(r.caveats)}</ul>${r.refs.length?`<details class="reference-sources"><summary>展开代码出处（${r.refs.length}处）</summary>${r.refs.map(ref=>`<p>${escape(s.material?.sources?.find(f=>f.id===ref.sourceId)?.path||ref.sourceId)}</p><pre>${escape(ref.quote)}</pre>`).join('')}<small>出处来自上传的代码片段；引用匹配不代表推理已核实。</small></details>`:''}<section class="reference-check"><h4>合上答案，试着解释</h4><p>${escape(r.check)}</p></section>`;
}
export function referenceText(r,s) {
  if(!r)return '参考答案与讲解尚未生成';
  return `参考答案与讲解（${labels[r.basis]} · AI生成）\n核心要点：\n${r.points.join('\n')}\n实现/理解步骤：\n${r.steps.map((x,i)=>`${i+1}. ${x}`).join('\n')}\n回答示例：${r.example}\n易错点与限制：\n${r.caveats.join('\n')}\n自查：${r.check}\n${r.refs.map(ref=>`出处：${s.material?.sources?.find(f=>f.id===ref.sourceId)?.path||ref.sourceId}\n${ref.quote}`).join('\n')}`;
}
export function mountReference(host,s,index,{owner,save,onBusy=()=>{}}) {
  const key=JSON.stringify([owner,s.id,index]);
  function paint() {
    if(!host.isConnected)return;
    const ref=s.references?.[index];
    if(pending.has(key)){host.innerHTML='<p role="status">正在结合问题整理参考答案与讲解… 可以先回看原回答，离开页面也会继续保存。</p>';return;}
    if(ref){host.innerHTML=referenceHTML(ref,s)+`<button class="secondary-button" data-branch="${index}">理解后，修改回答再练 ↗</button>`;return;}
    host.innerHTML=`<p>看核心知识、理解步骤和回答示例，再对照自己的回答。</p>${s.referenceErrors?.[index]?`<p role="alert">${escape(s.referenceErrors[index])}</p>`:''}<button class="primary-button" data-load-reference>${s.referenceErrors?.[index]?'重试生成讲解':'查看参考答案与讲解'} ↗</button><small>点击后由 AI 生成并保存；项目题会结合本轮已读取的代码。</small>`;
    host.querySelector('[data-load-reference]').addEventListener('click',start);
  }
  function start() {
    if(pending.has(key)||s.references?.[index])return;
    onBusy(1);
    const request=(async()=>{
      try {
        const response=await fetch('/api/interview/reference',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({owner,session:s,index}),signal:AbortSignal.timeout(55000)});
        const data=await response.json();if(!response.ok)throw new Error(data.error||'参考讲解生成失败');
        reportModelUsage(data);s.references||={};s.references[index]=data.reference;delete s.referenceErrors?.[index];save();
      } catch(error){s.referenceErrors||={};s.referenceErrors[index]=error.name==='TimeoutError'?'生成超时，原回答已保留，可以重试。':error.message;save();}
      finally {pending.delete(key);onBusy(-1);}
    })();
    pending.set(key,request);paint();request.then(paint);
  }
  if(pending.has(key))pending.get(key).then(paint);
  paint();
}
