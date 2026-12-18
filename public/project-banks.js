import { api } from './account.js';
import { escapeHTML as escape } from './html.js';

const states={queued:'等待生成',generating:'正在生成',paused:'已暂停',failed:'本批未完成',complete:'已完成'};
function statusHTML(b){return `<p role="status">${escape(states[b.status]||b.status)} · 模块 ${b.completed}/${b.total} · 知识点 ${b.completedPoints}/${b.points} · 综合题答案 ${b.completedRoots}/${b.totalRoots}</p><p>${escape(b.message)}</p><p class="field-note">已配完整答案 ${b.questions} 题。题库按项目内容确定章节、问题角度和题量，与本轮面试形式分开；已读 ${b.coverage.included}/${b.coverage.readable} 个文件，未读部分不计作覆盖。模型 ${escape(b.model||'尚未记录')} · 版本 ${escape(b.sourceVersion)}</p><p class="bank-location">本机保存位置：${escape(b.location)}</p>`;}
function actionsHTML(b){return `<div class="report-actions">${b.learningStyle!==2?'<button type="button" class="secondary-button" data-bank-action="restyle">重新整理为简洁题库</button>':''}${['queued','generating'].includes(b.status)?'<button type="button" class="secondary-button" data-bank-action="pause">暂停生成</button>':!b.ready?'<button type="button" class="primary-button" data-bank-action="resume">继续生成全部题目与答案</button>':''}${b.ready?['md','html','json'].map(f=>`<button type="button" class="text-button" data-bank-format="${f}">下载完整 ${f.toUpperCase()}</button>`).join(''):'<button type="button" class="text-button" data-bank-format="md" data-bank-draft>下载生成进度（未完成）</button>'}</div>`;}
function questionHTML(q){return `<details data-bank-question="${escape(q.id)}"><summary>${escape(q.question)}</summary><p class="bank-prose">${escape(q.reference)}</p>${q.followups?.length?`<p>可以继续想：</p><ul>${q.followups.map(x=>`<li>${escape(x)}</li>`).join('')}</ul>`:''}${q.unverified?`<small>需核对：${escape(q.unverified)}</small>`:''}<details data-bank-question="help-${escape(q.id)}"><summary>需要时再看：要点与表达练习</summary><ul>${q.keyPoints.map(x=>`<li>${escape(x)}</li>`).join('')}</ul><ol>${q.steps.map(x=>`<li>${escape(x)}</li>`).join('')}</ol><p class="bank-prose">${escape(q.example)}</p></details><details data-bank-question="refs-${escape(q.id)}"><summary>代码出处</summary>${q.refs.map(r=>`<p class="source-path">${escape(r.path)} · 已读片段内第${r.excerptLine}行（非原文件行号）</p><pre>${escape(r.quote)}</pre>`).join('')}</details></details>`;}

function download(data){const url=URL.createObjectURL(new Blob([data.content],{type:'application/octet-stream'})),a=document.createElement('a');a.href=url;a.download=data.filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}

export function mountProjectBanks(host,{getOwner,onStart,toast,id=null,compact=false}) {
  const owner=getOwner();let timer,stopped=false,busy=false,selected=id,selectedLevel='',depth=1,minutes=10;
  const alive=()=>!stopped&&host.isConnected&&getOwner()===owner;
  async function request(body){return api('/api/project-banks',{owner,...body});}
  async function refresh(){
    if(!alive())return;clearTimeout(timer);
    try{
      if(selected){const {bank:b}=await request({action:'view',id:selected});if(!alive())return;
        const open=new Set([...host.querySelectorAll('details[open]')].map(d=>d.dataset.bankQuestion));
        host.innerHTML=`<section class="project-bank"><div class="section-heading"><h2>${compact?'本项目学习资料与题库':escape(b.title)+' · 项目题库'}</h2>${!compact?'<button class="text-button" data-bank-back>返回题库列表</button>':''}</div>${statusHTML(b)}${actionsHTML(b)}${compact?'<p class="field-note">可在练习方法 → 求职重答 → 我的项目题库查看并继续练习。关闭网页后服务仍可生成；停止本机服务将暂停。</p>':`<p>${escape(b.summary)}</p><label>本轮面试时长<select data-bank-minutes><option value="10">约10分钟 · 4个考察点</option><option value="20">约20分钟 · 6个考察点</option><option value="30">约30分钟 · 8个考察点</option></select></label><label>深入层数<select data-bank-depth><option value="1">第一层 · 功能流程</option><option value="2">最多第二层 · 协作与原理</option><option value="3">最多第三层 · 边界与验证</option></select></label><button class="primary-button" data-bank-practice>按原框架开始面试 ↗</button><p class="field-note">面试按照项目理解框架安排并结合回答追问，随时可开始；后台题库提供更完整的学习资料，题量与框架不受本轮面试选项影响。</p><section class="bank-module"><h3>模块与知识点覆盖清单</h3>${b.sectionChecklist.map(section=>`<details data-bank-question="check-${escape(section.id)}"><summary>${section.complete?'✓':'待完成'} ${escape(section.title)}</summary>${section.points.length?`<ul>${section.points.map(point=>`<li>${point.complete?'✓ 答案齐备':`${point.completed}/${point.planned}题已完成`} · ${escape(point.title)}</li>`).join('')}</ul>`:'<p>正在等待识别该模块的知识点。</p>'}</details>`).join('')}</section><label>查看题目层级<select data-bank-level><option value="">全部层级</option>${[1,2,3].map(l=>`<option value="${l}">第${l}层</option>`).join('')}</select></label><section class="bank-module"><h3>项目综合问题与答案（${b.completedRoots}/${b.totalRoots}）</h3>${b.roots.filter(q=>!selectedLevel||String(q.level)===selectedLevel).map(questionHTML).join('')}${b.pendingRoots.length?`<p>${b.pendingRoots.length}道综合题正在等待补齐答案，不计入可学习题目。</p>`:''}</section>${b.modules.map(m=>`<section class="bank-module"><h3>${escape(m.title)}</h3><details data-bank-question="module-${escape(m.sectionId)}"><summary>阅读模块讲解</summary><p class="bank-prose">${escape(m.explanation)}</p></details>${(m.points||[]).map(point=>`<h4>${escape(point.title)}</h4>${m.questions.filter(q=>q.pointId===point.id&&(!selectedLevel||String(q.level)===selectedLevel)).map(questionHTML).join('')}`).join('')}</section>`).join('')}${b.unreferencedSources.length?`<details data-bank-question="unreferenced"><summary>尚未作为答案出处引用的已读文件（${b.unreferencedSources.length}）</summary><p>这些文件不能因已读取就认定已核实覆盖。</p>${b.unreferencedSources.map(path=>`<p class="source-path">${escape(path)}</p>`).join('')}</details>`:''}<p class="field-note">参考内容由AI生成，需对照代码；不能当作用户已完成的设计、排错或测试经历。</p>`}</section>`;
        for(const d of host.querySelectorAll('details'))if(open.has(d.dataset.bankQuestion))d.open=true;
        if(!compact){host.querySelector('[data-bank-level]').value=selectedLevel;host.querySelector('[data-bank-depth]').value=String(depth);host.querySelector('[data-bank-minutes]').value=String(minutes);}
        if(['queued','generating'].includes(b.status))timer=setTimeout(refresh,5000);
      }else{const {banks}=await api('/api/project-banks');if(!alive())return;
        host.innerHTML=`<section class="project-bank"><div class="section-heading"><h2>我的项目题库（${banks.length}）</h2><button class="text-button" data-bank-refresh>刷新状态</button></div><p>上传项目开始练习时，可同时保存私人题库和学习资料。只供当前本机账号查看；重新练习无需再次上传相同材料。</p><div class="bank-list">${banks.map(b=>`<article class="bank-card"><h3>${escape(b.title)}${b.scope==='module'?` · ${escape(b.module)}`:''}</h3><p>${escape(states[b.status])} · ${b.completed}/${b.total} 模块 · ${b.questions} 题已配答案 · 版本 ${escape(b.sourceVersion)}</p><div class="report-actions"><button class="secondary-button" data-bank-open="${escape(b.id)}">查看与练习 ↗</button><button class="text-button" data-bank-delete="${escape(b.id)}">删除题库</button></div></article>`).join('')||'<p class="muted">还没有项目题库。上传并读取项目后，勾选保存题库，再开始练习。</p>'}</div><p class="field-note">题库与面试记录分别保存。删除题库不会删除历史回答；历史面试保留当时的问题和材料。</p></section>`;
        if(banks.some(b=>['queued','generating'].includes(b.status)))timer=setTimeout(refresh,5000);
      }
    }catch(e){if(alive())host.innerHTML=`<section class="project-bank"><h2>项目题库</h2><p role="alert">${escape(e.message)}</p><button class="text-button" data-bank-refresh>重试</button></section>`;}
  }
  host.addEventListener('change',e=>{if(e.target.matches('[data-bank-level]')){selectedLevel=e.target.value;refresh();}if(e.target.matches('[data-bank-minutes]'))minutes=Number(e.target.value);if(e.target.matches('[data-bank-depth]'))depth=Number(e.target.value);});
  host.addEventListener('click',async e=>{
    const b=e.target.closest('button');if(!b||busy||!alive())return;
    if(b.hasAttribute('data-bank-open')){selected=b.dataset.bankOpen;selectedLevel='';depth=1;await refresh();host.scrollIntoView({block:'start'});return;}
    if(b.hasAttribute('data-bank-back')){selected=null;await refresh();return;}
    if(b.hasAttribute('data-bank-refresh')){await refresh();return;}
    if(b.hasAttribute('data-bank-delete')&&!confirm('删除这份项目题库及生成文件？历史面试回答仍保留。'))return;
    busy=true;clearTimeout(timer);b.disabled=true;
    try{
      if(b.hasAttribute('data-bank-delete'))await request({action:'delete',id:b.dataset.bankDelete});
      else if(b.dataset.bankAction){if(b.dataset.bankAction==='restyle'&&!confirm('保留旧题库，另建一份简洁问答题库？会重新调用模型，消耗配置的模型额度。'))return;const data=await request({action:b.dataset.bankAction,id:selected});if(b.dataset.bankAction==='restyle')selected=data.bank.id;}
      else if(b.dataset.bankFormat){const data=await request({action:'export',format:b.dataset.bankFormat,draft:b.hasAttribute('data-bank-draft'),id:selected});if(alive())download(data);}
      else if(b.hasAttribute('data-bank-practice')){const data=await request({action:'practice',id:selected,maxDepth:depth,minutes});if(alive())onStart(data.session);return;}
    }catch(e){if(alive())toast(e.message);}finally{busy=false;if(alive())refresh();}
  });
  const observer=new MutationObserver(()=>{if(!alive()){stopped=true;clearTimeout(timer);observer.disconnect();}});observer.observe(document.body,{childList:true,subtree:true});
  if(!owner){host.innerHTML='<p>登录后可保存和查看私人项目题库。</p>';observer.disconnect();return;}
  refresh();
}
