#pragma once
#include <Arduino.h>

static const char originalSpoolPage[] PROGMEM = R"FILAMAN(<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>原厂料卷称重 · FilaMan</title>
<style>
[hidden]{display:none!important}*{box-sizing:border-box}body{font:16px/1.55 system-ui,sans-serif;margin:2rem auto;max-width:36rem;padding:0 1rem;color:#20262a}
label,select,input,button{display:block}label{margin:1rem 0}select,input,button{font:inherit;padding:.5rem;max-width:100%}
select,input{width:100%}button{cursor:pointer}output{font-weight:bold}fieldset{border:0;padding:0}
</style>
<a href="/">返回秤首页</a><h1>原厂料卷称重</h1>
<p id="status" aria-live="polite">正在读取秤…</p><output id="weight"></output>
<form id="form" hidden><fieldset id="fields">
<label>登记方式<select id="mode"><option value="create">新建料卷</option><option value="bind">绑定已有卷号</option></select></label>
<label id="newRow">耗材<select id="filament" required></select></label>
<label id="spoolRow" hidden>已有料卷<select id="spool"></select></label>
<label id="typeRow">盘型<select id="profile"></select></label>
<label id="nameRow" hidden>盘型名称<input id="profileName" maxlength="48" placeholder="例如：我的可复用盘"></label>
<label id="tareRow">空盘重量（克）<input id="tare" type="number" min="1" max="32000" step="1"></label>
<p id="net"></p><button id="confirm" type="submit">建卷并记重</button></fieldset></form>
<button id="retry" type="button" hidden>重新检查</button>
<p id="error" role="alert"></p>
<script>
const el=id=>document.getElementById(id);
const messages={waiting:'请将一卷带原厂标签的料放上秤，让标签靠近读卡器。',settling:'已读到标签，等待重量稳定…',busy:'正在更新 Spoolman…',choose:'首次识别到此标签。已登记的料卷或同卷另一侧的标签，请选择绑定已有卷号。',uncertain:'上次建卷结果待核对。请重新检查，或核实库存后绑定已有卷号。',error:'未能完成。请核对 Spoolman 连接、料卷状态及空盘重后重新检查。',conflict:'绑定状态已改变，请重新检查。'};
let scan={},api='',filaments=[],spools=[],catalogSession='',submitting=false;
let profiles={};
try { profiles=JSON.parse(localStorage.getItem('filaman-original-tares')||'{}')||{}; } catch {}
const option=(label,value)=>new Option(label,value);
function fill(select, rows, label) {
  select.replaceChildren(option('请选择',''), ...rows.map(x=>option(label(x),String(x.id))));
}
const display=f=>[f?.vendor?.name,f?.name,f?.material,f?.color_hex?'#'+f.color_hex:''].filter(Boolean).join(' · ');
async function get(url) {
  const r=await fetch(url,{cache:'no-store'});
  if (!r.ok) throw Error('读取失败 HTTP '+r.status);
  return r.json();
}
async function list(path) {
  const rows=[];
  for(let offset=0;;offset+=100){
    const page=await get(api+'/api/v1/'+path+'?sort=id:asc&limit=100&offset='+offset);
    if(!Array.isArray(page))throw Error('库存响应格式有误');
    rows.push(...page);
    if(page.length<100)return rows;
  }
}
async function catalogs() {
  api=(await get('/api/url')).spoolman_url.replace(/\/+$/,'');
  [filaments,spools]=await Promise.all([list('filament'),list('spool')]);
  fill(el('filament'),filaments,display);
  fill(el('spool'),spools,s=>'#'+s.id+' · '+display(s.filament));
  el('profile').replaceChildren(option('耗材档案中的盘重','default'),
    ...Object.keys(profiles).map(k=>option(k,'saved:'+k)),option('填写并保存盘型','custom'));
  el('profileName').value='';
  setTare();
}
function setTare(){
  const f=el('mode').value==='create'?filaments.find(x=>String(x.id)===el('filament').value):spools.find(x=>String(x.id)===el('spool').value)?.filament;
  const p=el('profile').value;
  el('nameRow').hidden=el('mode').value!=='create'||p!=='custom';
  el('tare').readOnly=p!=='custom';
  el('tare').value=p==='default'?(f?.spool_weight||''):p.startsWith('saved:')?profiles[p.slice(6)]:'';
  update();
}
function update(){
  const create=el('mode').value==='create';
  const spool=spools.find(x=>String(x.id)===el('spool').value);
  const existingTare=Number(spool?.spool_weight??spool?.filament?.spool_weight);
  const needTare=create||!!spool&&!(existingTare>0);
  const tare=needTare?Number(el('tare').value):existingTare;
  el('newRow').hidden=!create; el('spoolRow').hidden=create;
  el('filament').required=create; el('spool').required=!create;
  el('typeRow').hidden=el('tareRow').hidden=!needTare;
  el('nameRow').hidden=!needTare||el('profile').value!=='custom';
  const valid=tare>0 && tare<=scan.gross;
  el('net').textContent=valid?'剩余耗材约 '+(scan.gross-tare)+' 克':create?'请选择带空盘重的盘型，或填写实测空盘重。':'已有卷沿用库存盘重。缺少时，请选择盘型或填写实测空盘重。';
  el('confirm').textContent=create?'建卷并记重':'绑定此卷并记重';
  el('confirm').disabled=submitting||!valid||!(create?el('filament').value:el('spool').value)||
    (needTare&&el('profile').value==='custom'&&!el('profileName').value.trim());
}
for(const id of ['profile','filament','mode','spool'])el(id).onchange=setTare;
for(const id of ['tare','profileName'])el(id).oninput=update;
async function poll(){
  try {
    const s=await get('/api/original-spool');
    const changed=scan.session!==s.session;
    scan=s;
    el('status').textContent=s.state==='done'?'重量已保存到 Spoolman 卷 #'+s.spool:messages[s.state]||'状态未知';
    el('weight').textContent=s.gross?'连盘总重 '+s.gross+' 克':'';
    const choose=['choose','uncertain'].includes(s.state);
    if(changed||!choose){el('form').hidden=true;catalogSession='';}
    el('retry').hidden=!['error','conflict','uncertain'].includes(s.state);
    if(choose && catalogSession!==s.session){
      el('mode').value=s.state==='uncertain'?'bind':'create';
      await catalogs();catalogSession=s.session;
    }
    if(choose){el('mode').options[0].disabled=s.state==='uncertain';el('form').hidden=false;update();}
    el('error').textContent='';
  }catch(e){el('form').hidden=true;el('retry').hidden=true;el('error').textContent=e.message;}
  setTimeout(poll,1000);
}
async function submit(action){
  if(submitting)return;
  submitting=true;el('fields').disabled=true;
  try{
    const data=new URLSearchParams({session:scan.session,action,id:action==='bind'?el('spool').value:el('filament').value,tare:el('tare').value});
    const res=await fetch('/api/original-spool',{method:'POST',headers:{'X-FilaMan-Scan':'1'},body:data});
    if(!res.ok)throw Error('称重状态已变化，请查看秤上的料卷后重试。');
    if(action!=='retry'&&!el('tareRow').hidden&&el('profile').value==='custom'){
      profiles={...profiles,[el('profileName').value.trim()]:Number(el('tare').value)};
      try{localStorage.setItem('filaman-original-tares',JSON.stringify(profiles));}catch{}
    }
  }catch(e){el('error').textContent=e.message;}
  finally{submitting=false;el('fields').disabled=false;}
}
el('form').onsubmit=e=>{e.preventDefault();submit(el('mode').value);};
el('retry').onclick=()=>submit('retry');
poll();
</script></html>)FILAMAN";
