import { api } from './account.js';
import { escapeHTML as escape } from './html.js';

// A notification belongs to the account and bank version, never the current
// page. Polling and rendering do not replace a draft or navigate the interview.
export function createBankNotifications(host,{getOwner,onOpen,request=()=>api('/api/project-banks'),storage=globalThis.localStorage,schedule=setTimeout,cancel=clearTimeout}={}) {
  let owner=null,epoch=0,timer,seen=new Set(),ready=[],painted=null;
  const key=()=>`interview-bank-notices:${owner}`;
  function paint(){
    const signature=JSON.stringify(ready.map(b=>[b.id,b.sourceVersion,b.questions]));if(signature===painted)return;painted=signature;
    host.hidden=!ready.length;
    host.innerHTML=ready.length?`<div><strong>项目学习题库已生成</strong><p>${escape(ready[0].title)} · ${ready[0].questions}道题均已配答案。可以继续当前面试，之后再阅读题库。</p></div><div><button class="secondary-button" data-read-bank>查看题库与答案</button><button class="text-button" data-dismiss-bank>知道了</button></div>`:'';
    host.querySelector('[data-read-bank]')?.addEventListener('click',()=>{const b=ready[0];if(onOpen(b.id)===false)return;acknowledge(b);});
    host.querySelector('[data-dismiss-bank]')?.addEventListener('click',()=>acknowledge(ready[0]));
  }
  function signature(b){return `${b.id}:${b.sourceVersion}:${b.questions}`;}
  function acknowledge(b){seen.add(signature(b));try{storage?.setItem(key(),JSON.stringify([...seen].slice(-100)));}catch{}ready=ready.filter(x=>x.id!==b.id);paint();}
  async function check(){
    const token=epoch,active=owner;if(!active)return;
    cancel(timer);
    try{
      const {banks}=await request();if(token!==epoch||getOwner()!==active)return;
      ready=banks.filter(b=>b.ready&&b.status==='complete'&&!seen.has(signature(b)));paint();
    }catch{/* A background check never blocks an interview or discards its draft. */}
    finally{if(token===epoch&&owner&&getOwner()===active)timer=schedule(check,8000);}
  }
  function reset(nextOwner){cancel(timer);epoch++;owner=nextOwner||null;ready=[];seen=new Set();
    if(owner)try{seen=new Set(JSON.parse(storage?.getItem(key())||'[]'));}catch{}
    paint();return owner?check():Promise.resolve();
  }
  function stop(){cancel(timer);epoch++;owner=null;ready=[];paint();}
  return {reset,check,stop};
}
