'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const node = (tag, text, cls) => { const e=document.createElement(tag); if(text!=null)e.textContent=text; if(cls)e.className=cls; return e; };
  const pick=(s,re)=>re.exec(s)?.[1]?.trim()||'';
  const field=(s,k)=>pick(s,new RegExp('^\\s*'+k.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\s*[:=]\\s*([^\\r\\n]*)','mi'));
  const ids=s=>String(s||'').match(/\d+/g)||[];
  const path=s=>String(s||'').split(/\s*=>\s*/).filter(x=>/^\d+$/.test(x));
  const faDate=s=>String(s||'').replace(/^\[\s*|\s*\]$/g,'').split('|')[0].trim()||'—';
  const types={standard:'استاندارد',new:'جدید',true:'بله',false:'خیر'};
  const sizes={'1':'عادی','2':'متوسط','3':'بزرگ'};
  function parse(raw){
    const meta={};for(const k of ['Started Processing At','Ended Processing At','Process Duration(MicroSec)','Hedwig Shipment Id','Hedwig Shipment Hash Id','Delivery Order Shipment Id','Size Id','Guaranteed Volume','Guaranteed Weight','Can Use Third Party Provider','Promise Date','Ready Date','Force Cap Policy'])meta[k]=field(raw,k);
    const endpoints=/Shipment Is From ShippingPoint\(ID=(\d+)\) To ShippingPoint\(ID=(\d+)\)/i.exec(raw);
    const routes=[];const getRoute=p=>{const key=p.join('=>');let r=routes.find(r=>r.key===key);if(!r){r={key,ids:p,steps:[],checked:false,capacity:null};routes.push(r);}return r;};
    for(const m of raw.matchAll(/\d+\s*-\(Route Network Ids:\s*([\d=>\s]+)\)/gi))getRoute(path(m[1]));
    const checks=[...raw.matchAll(/We Are Going To Check If All Steps Of This Route Have Available Capacity:\s*\(Route Network Ids:\s*([\d=>\s]+)\)/gi)];
    for(let i=0;i<checks.length;i++){
      const m=checks[i],r=getRoute(path(m[1]));r.checked=true;const segment=raw.slice(m.index+m[0].length,checks[i+1]?.index??raw.length);
      const steps=[...segment.matchAll(/Going To Find Capacity For Step\(index=(\d+),\s*NetworkId=(\d+)\)/gi)];
      for(let j=0;j<steps.length;j++){const sm=steps[j],block=segment.slice(sm.index+sm[0].length,steps[j+1]?.index??segment.length);const selected=/Selected Capacity For Step\s+\d+/i.test(block);const detail=selected?block.split(/Selected Capacity For Step\s+\d+/i)[1].split(/-{10,}|Capacity Selected For Route:/)[0]:'';const st={index:+sm[1],network:sm[2],candidates:ids(pick(block,/FoundNetworkCapacityIds\s*=\s*([\d,\s]*)\)/i)),selected,ready:field(detail,'StepReadyTime'),cap:field(detail,'NetworkCapacity'),distance:field(detail,'NetworkTimeDistanceAtTheMoment'),from:field(detail,'FromPointCapacity'),outbound:field(detail,'OutboundProcessTime'),to:field(detail,'ToPointCapacity'),inbound:field(detail,'InboundProcessTime'),personIn:field(detail,'InPersonInboundCapacity'),personOut:field(detail,'InPersonOutboundCapacity')};r.steps.push(st);}
      if(/Capacity Selected For Route:/i.test(segment)){const d=segment.split(/Capacity Selected For Route:/i)[1];const top=d.split(/\bSteps:/i)[0];r.capacity={};for(const k of ['PickupDate','PickupTimeScopeId','DeliveryDate','DeliveryTimeScopeId','ServiceLevel','Duration','Status','DepotCapacityIds'])r.capacity[k]=field(top,k);const tail=d.split(/\bSteps:/i)[1]||'';const finalSteps=[...tail.matchAll(/^\s*Duration:\s*(\d+)/gmi)].map(x=>x[1]);r.steps.forEach((s,j)=>s.duration=finalSteps[j]||'');}
    }
    const finalId=pick(raw,/Selected The Final Route With Reservable Capacities:\s*RouteId\s*=\s*(\d+)/i);const success=/Success:\s*Process Completed With Success/i.test(raw);const selectedRoutes=routes.filter(r=>r.capacity);const finalRoute=finalId&&selectedRoutes.length===1?selectedRoutes[0]:null;
    const errors=raw.split(/\r?\n/).filter(l=>/^\s*(?:Error|Failure|Failed|Warning|Exception)\s*:/i.test(l)).map(l=>l.trim());
    return {meta,origin:endpoints?.[1]||'',destination:endpoints?.[2]||'',routes,finalId,finalRoute,success,errors};
  }
  // The DataSets sheets are the single source of truth.  IDs are looked up
  // against column A; do not assume Google Visualization inferred A as numeric.
  const sources={
    point:{gid:'215570449',cols:['A','B','C','L'],format:r=>[r[1],r[2],r[3]&&'کد: '+r[3]].filter(Boolean).join(' · '),label:'نام نقاط'},
    network:{gid:'1245285167',cols:['A','B','C'],format:r=>r[1]&&r[2]?`از ${r[1]} به ${r[2]}`:[r[1],r[2]].filter(Boolean).join(' → '),label:'مسیرهای شبکه'},
    networkCap:{gid:'831704796',cols:['A','B','C','D','G','H','M','N'],format:r=>[r[1],r[2],r[3],r[4]&&'ظرفیت: '+r[4],r[5]&&'رزرو: '+r[5]].filter(Boolean).join(' | '),label:'ظرفیت‌های شبکه'},
    pointCap:{gid:'1284094856',cols:['A','B','C','D','E','F','G','H'],format:r=>[r[1],r[2],r[3],r[4],r[5],r[6]&&'ظرفیت: '+r[6],r[7]&&'رزرو: '+r[7]].filter(Boolean).join(' | '),label:'ظرفیت‌های نقاط'}
  };
  const normId=v=>String(v??'').trim().replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-1776)).replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632)).replace(/[٬,\s]/g,'').replace(/\.0+$/,'');
  const sourceRow=(row,n)=>Array.from({length:n},(_,j)=>String((j===0 ? (row?.c?.[j]?.v??row?.c?.[j]?.f) : (row?.c?.[j]?.f??row?.c?.[j]?.v))??'').trim());
  function collect(p){const out={point:new Set([p.origin,p.destination].filter(Boolean)),network:new Set(),networkCap:new Set(),pointCap:new Set()};for(const r of p.routes){r.ids.forEach(x=>out.network.add(x));for(const s of r.steps){out.network.add(s.network);[s.cap,...s.candidates].filter(Boolean).forEach(x=>out.networkCap.add(x));[s.from,s.to,s.personIn,s.personOut].filter(Boolean).forEach(x=>out.pointCap.add(x));}ids(r.capacity?.DepotCapacityIds).forEach(x=>out.pointCap.add(x));}return out;}
  function addRows(map,rows,src,wanted){for(const row of rows){const values=sourceRow(row,src.cols.length),key=normId(values[0]);if(!key||!wanted.has(key))continue;const name=src.format(values);if(name)map.set(key,name);}}
  async function lookupKind(kind,requested,read){
    const src=sources[kind],wanted=new Set([...requested].map(normId).filter(Boolean));
    const map=new Map();if(!wanted.size)return {map,scanned:0,mode:'empty'};
    // Targeted queries are inexpensive, but some sheets store IDs as text.
    // A numeric comparison may then return zero matches without an error.
    let targetedError=null;
    const keys=[...wanted];
    for(let i=0;i<keys.length;i+=25){
      const batch=keys.slice(i,i+25);
      try {const rows=await read(src.gid,src.cols,batch.map(id=>'A = '+id).join(' or '));addRows(map,rows,src,wanted);}
      catch(err){targetedError=err;break;}
    }
    if(map.size===wanted.size)return {map,scanned:map.size,mode:'targeted'};
    // Try text-typed ID cells before downloading larger chunks.
    const missing=keys.filter(key=>!map.has(key));
    if(missing.length<150){for(let i=0;i<missing.length;i+=20){
      const batch=missing.slice(i,i+20);
      try{const rows=await read(src.gid,src.cols,batch.map(id=>"A = '"+id+"'").join(' or '));addRows(map,rows,src,wanted);}
      catch(_){break;}
    }}
    if(map.size===wanted.size)return {map,scanned:map.size,mode:'targeted-text'};
    // Fallback reads the actual records using a broad, bounded query; matching
    // is done in JS, independent of Sheets' numeric vs string column inference.
    // The offset is deterministic; stop only on an actual empty/short page.
    const pageSize=3000,maxRows=90000;let scanned=0;
    for(let offset=0;offset<maxRows;offset+=pageSize){
      let rows;
      try{rows=await read(src.gid,src.cols,`A is not null limit ${pageSize} offset ${offset}`);}
      catch(err){const msg=`${src.label}: خواندن DataSets ناموفق بود (${err?.message||err})`;if(map.size)return {map,scanned,mode:'partial',error:msg};throw Error(msg);}
      scanned+=rows.length;addRows(map,rows,src,wanted);
      if(map.size===wanted.size||rows.length<pageSize)break;
    }
    return {map,scanned,mode:'scan',error:targetedError&&map.size===0?`${src.label}: جستجوی مستقیم ناموفق بود؛ داده‌ها بررسی شدند.`:null};
  }
  async function resolve(p,read,onProgress){const requested=collect(p),maps={},fail=[],stats={};
    // Concurrent lookups share the same existing GViz reader used by Network and Point.
    await Promise.all(Object.entries(sources).map(async ([kind,src])=>{
      const wanted=requested[kind];
      if(!wanted.size){maps[kind]=new Map();stats[kind]={found:0,requested:0};return;}
      onProgress?.(`در حال خواندن ${src.label} از DataSets…`);
      try {const result=await lookupKind(kind,wanted,read);maps[kind]=result.map;stats[kind]={found:result.map.size,requested:wanted.size,scanned:result.scanned,mode:result.mode};if(result.mode==='partial')fail.push(result.error);}
      catch(err){maps[kind]=new Map();stats[kind]={found:0,requested:wanted.size,error:String(err?.message||err)};fail.push(String(err?.message||err));}
    }));
    return {maps,fail,stats};
  }
  function render(p,lookup){const root=$('route-log-output');root.replaceChildren();const maps=lookup?.maps||{};const label=(kind,id)=>id?(maps[kind]?.get(id)?maps[kind].get(id)+' (#'+id+')':id):'—';const section=(title)=>{const e=node('section',null,'log-card');e.append(node('h3',title));root.append(e);return e;};const kv=(parent,entries)=>{const g=node('div',null,'log-kv');for(const [k,v] of entries){const box=node('div');box.append(node('small',k),node('strong',v||'—'));g.append(box);}parent.append(g);};
    const overview=section('خلاصه نتیجه مسیریابی');const badge=node('div',p.success?'پردازش موفق':p.errors.length?'خطا در پردازش':'نتیجه نهایی در متن مشخص نیست','log-status '+(p.success?'ok':'warn'));overview.append(badge);kv(overview,[['مبدأ',label('point',p.origin)],['مقصد',label('point',p.destination)],['شناسه مسیر نهایی',p.finalId],['مسیرهای اولیه',String(p.routes.length)],['زمان پردازش',p.meta['Process Duration(MicroSec)']?`${(Number(p.meta['Process Duration(MicroSec)'])/1000).toFixed(2)} میلی‌ثانیه`:'—'],['زمان آماده‌بودن',faDate(p.meta['Ready Date'])],['تاریخ تعهد',faDate(p.meta['Promise Date'])],['شناسه مرسوله',p.meta['Hedwig Shipment Id']],['شناسه سفارش ارسال',p.meta['Delivery Order Shipment Id']],['سایز',sizes[p.meta['Size Id']]||p.meta['Size Id']]]);
    if(p.errors.length){const e=section('پیام‌های خطا');for(const x of p.errors)e.append(node('p',x));}
    for(let i=0;i<p.routes.length;i++){const r=p.routes[i],e=section(`مسیر ${i+1} — ${r===p.finalRoute?'مسیر نهایی انتخاب‌شده':r.capacity?'دارای ظرفیت انتخاب‌شده':r.checked?'بررسی شده؛ انتخاب نهایی ثبت نشده':'مسیر پیشنهادی؛ بررسی ظرفیت ثبت نشده'}`);const flow=node('div',null,'log-flow');r.ids.forEach((id,j)=>{if(j)flow.append(node('span','←','log-arrow'));const b=node('div',null,'log-leg');b.append(node('small',`مرحله ${j+1} · شبکه ${id}`),node('strong',label('network',id)));flow.append(b);});e.append(flow);if(r.capacity)kv(e,[['تاریخ برداشت',faDate(r.capacity.PickupDate)],['بازه برداشت (ID)',r.capacity.PickupTimeScopeId],['تاریخ تحویل',faDate(r.capacity.DeliveryDate)],['بازه تحویل (ID)',r.capacity.DeliveryTimeScopeId],['سطح سرویس',types[r.capacity.ServiceLevel]||r.capacity.ServiceLevel],['مدت مسیر',r.capacity.Duration?`${r.capacity.Duration} دقیقه`:'—']]);for(const s of r.steps){const step=node('article',null,'log-step');step.append(node('h4',`مرحله ${s.index+1} · ${s.selected?'ظرفیت انتخاب شد':'انتخاب ظرفیت ثبت نشده'}`));kv(step,[['شبکه',label('network',s.network)],['زمان آمادگی مرحله',faDate(s.ready)],['ظرفیت شبکه',label('networkCap',s.cap)],['ظرفیت خروجی نقطه',label('pointCap',s.from)],['ظرفیت ورودی نقطه',label('pointCap',s.to)],['ظرفیت حضوری ورودی',label('pointCap',s.personIn)],['ظرفیت حضوری خروجی',label('pointCap',s.personOut)],['زمان حمل',s.distance?s.distance+' دقیقه':'—'],['پردازش خروجی',s.outbound?s.outbound+' دقیقه':'—'],['پردازش ورودی',s.inbound?s.inbound+' دقیقه':'—'],['مدت ثبت‌شده مرحله',s.duration?s.duration+' دقیقه':'—']]);const nums=[['خروجی',s.outbound,'#6366f1'],['حمل',s.distance,'#0284c7'],['ورودی',s.inbound,'#16a34a']].filter(x=>x[1]!==''&&Number.isFinite(+x[1])&&+x[1]>=0);const sum=nums.reduce((a,x)=>a+Number(x[1]),0);if(sum){const bar=node('div',null,'log-bar');for(const [name,v,c] of nums){if(+v===0)continue;const x=node('span',`${name} ${v}`);x.style.flex=String(v);x.style.background=c;x.title=name+' '+v+' دقیقه';bar.append(x);}step.append(bar);if(s.duration&&Number(s.duration)>sum)step.append(node('small',`اختلاف مدت ثبت‌شده با مجموع سه زمان: ${Number(s.duration)-sum} دقیقه (علت در لاگ مشخص نشده)`));}if(s.candidates.length){const d=node('details');d.append(node('summary',`${s.candidates.length} ظرفیت کاندید شبکه`));const ul=node('ul');for(const id of s.candidates)ul.append(node('li',label('networkCap',id)));d.append(ul);step.append(d);}e.append(step);}}
    if(!p.routes.length)section('مسیر قابل تشخیص در متن یافت نشد');const coverage=section('وضعیت تطبیق با DataSets');const requested=collect(p);for(const kind of Object.keys(requested)){const n=requested[kind].size,matched=maps[kind]?.size||0;coverage.append(node('p',`${({point:'نقطه',network:'شبکه',networkCap:'ظرفیت شبکه',pointCap:'ظرفیت نقطه'})[kind]}: ${matched} از ${n} شناسه تطبیق یافت`));if(lookup?.stats?.[kind]?.error)coverage.append(node('p',lookup.stats[kind].error,'log-warn'));}if(lookup?.fail?.length)coverage.append(node('p','توجه: خواندن بعضی منابع DataSets ناموفق بود؛ برای این موارد نام واقعی هنوز تأیید نشده است.','log-warn'));coverage.append(node('small','اطلاعات ظرفیت در شیت ممکن است با زمان ثبت لاگ متفاوت باشد. شناسه‌های مرسوله و Time Scope بدون نگاشت تأییدشده به شکل خام نمایش داده می‌شوند.'));}
  window.RouteEngineLog={parse,collect,resolve,render,init(read){let token=0;const status=$('route-log-message');$('route-log-run').addEventListener('click',async()=>{const raw=$('route-log-input').value.trim();if(!raw){status.textContent='ابتدا متن لاگ را وارد کنید.';return;}const seq=++token;let p;try{p=parse(raw);if(!p.routes.length&&!p.meta['Hedwig Shipment Id']&&!p.success)throw Error('ساختار لاگ شناخته نشد.');render(p);status.textContent='در حال تطبیق شناسه‌ها با Google Sheets…';const result=await resolve(p,read,message=>{if(seq===token)status.textContent=message;});if(seq!==token)return;render(p,result);status.textContent=result.fail.length?'تحلیل انجام شد، اما بعضی منابع در دسترس نبودند؛ جزئیات تطبیق را ببینید.':'تطبیق با DataSets کامل شد؛ نام‌های موجود جایگزین شدند.';}catch(e){if(seq===token)status.textContent=e.message;}});$('route-log-clear').addEventListener('click',()=>{token++;$('route-log-input').value='';$('route-log-reference').value='';$('route-log-output').replaceChildren();status.textContent='';});$('route-log-ref-check').addEventListener('click',()=>{const ref=$('route-log-reference').value.trim();status.textContent=ref?'دریافت مستقیم لاگ با Reference هنوز متصل نیست؛ متن لاگ این رفرنس را از پنل کپی و تحلیل کنید.':'رفرنس را وارد کنید.';});}};
})();
