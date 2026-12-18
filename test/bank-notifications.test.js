import test from 'node:test';
import assert from 'node:assert/strict';
import { createBankNotifications } from '../public/bank-notifications.js';

function fixture(){
  let owner='one',banks=[],scheduled,opens=[];
  const handlers=new Map(),memory=new Map(),host={hidden:true,innerHTML:'',querySelector:selector=>({addEventListener:(_,fn)=>handlers.set(selector,fn)})};
  const notification=createBankNotifications(host,{getOwner:()=>owner,onOpen:id=>opens.push(id),request:async()=>({banks}),storage:{getItem:key=>memory.get(key),setItem:(key,value)=>memory.set(key,value)},schedule:fn=>{scheduled=fn;return 1;},cancel:()=>{}});
  return {host,handlers,memory,opens,notification,setOwner:v=>owner=v,setBanks:v=>banks=v,tick:()=>scheduled?.()};
}
const ready={id:'bank-one',title:'测试项目',sourceVersion:'abc',questions:20,ready:true,status:'complete'};
test('completion is announced without navigating away from the active interview',async()=>{
  const f=fixture();f.setBanks([{...ready,ready:false,status:'generating'}]);await f.notification.reset('one');assert.equal(f.host.hidden,true);
  f.setBanks([ready]);await f.tick();assert.equal(f.host.hidden,false);assert.match(f.host.innerHTML,/20道题/);assert.deepEqual(f.opens,[]);
  f.handlers.get('[data-read-bank]')();assert.deepEqual(f.opens,['bank-one']);assert.equal(f.host.hidden,true);f.notification.stop();
});
test('dismissed completion notices stay acknowledged across pages and app restarts for that account',async()=>{
  const f=fixture();f.setBanks([ready]);await f.notification.reset('one');f.handlers.get('[data-dismiss-bank]')();
  await f.notification.reset('one');assert.equal(f.host.hidden,true);
  f.setOwner('two');await f.notification.reset('two');assert.equal(f.host.hidden,false);f.notification.stop();
});
test('a late response after switching accounts cannot display another account project',async()=>{
  let owner='one',release;
  const host={hidden:true,innerHTML:'',querySelector:()=>({addEventListener:()=>{}})};
  const n=createBankNotifications(host,{getOwner:()=>owner,onOpen:()=>assert.fail('must not navigate'),request:()=>new Promise(resolve=>release=resolve),storage:null,schedule:()=>1,cancel:()=>{}});
  const pending=n.reset('one');owner=null;await n.reset(null);release({banks:[ready]});await pending;assert.equal(host.hidden,true);assert.equal(host.innerHTML,'');n.stop();
});
