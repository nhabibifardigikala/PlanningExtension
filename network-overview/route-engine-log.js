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
  // Read-only, narrow ID lookups are serviced by the private DataSets Apps Script.
  // Never query the private spreadsheet via public GViz/CSV endpoints.
  const sources={
    point:{label:'نقاط'},network:{label:'شبکه‌ها'},networkCap:{label:'ظرفیت شبکه'},
    pointCap:{label:'ظرفیت نقطه'},networkTD:{label:'تایم‌اسکوپ شبکه'},
    pointTS:{label:'تایم‌اسکوپ نقطه'},polygon:{label:'پلیگان مبدأ'}
  };
  const REQUIRED_SHEETS=[
    'Shipping Network TD','Shipping Network','Shipping Point TS (DS)',
    'new Shipping Point (DS)','Shipping Point Cap','Shipping Network Cap','Pick-up Polygons'
  ];
  const normId=v=>String(v??'').trim().replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-1776)).replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632)).replace(/[٬,\s]/g,'').replace(/\.0+$/,'');
  function collect(p){
    const out={point:new Set([p.origin,p.destination].filter(Boolean)),network:new Set(),networkCap:new Set(),pointCap:new Set(),networkTD:new Set(),pointTS:new Set(),polygon:new Set([p.origin].filter(Boolean))};
    for(const r of p.routes){r.ids.forEach(x=>{out.network.add(x);out.networkTD.add(x);});for(const st of r.steps){
      out.network.add(st.network);out.networkTD.add(st.network);
      [st.cap,...st.candidates].filter(Boolean).forEach(x=>out.networkCap.add(x));
      [st.from,st.to,st.personIn,st.personOut].filter(Boolean).forEach(x=>out.pointCap.add(x));
    }ids(r.capacity?.DepotCapacityIds).forEach(x=>out.pointCap.add(x));}
    return out;
  }
  const DEFAULT_READER_URL = 'https://script.google.com/macros/s/AKfycbxrsZ8HRgA8Fo0nf4m0Tih6yrWCMMev1i3EAQ_7bSzdrnJ-yugYyFqQYjuTASxl2b9-qA/exec';
  const LOOKUPS = {
    point:{sheet:'new Shipping Point (DS)',idColumn:'ID'},
    network:{sheet:'Shipping Network',idColumn:'id'},
    networkCap:{sheet:'Shipping Network Cap',idColumn:'id'},
    pointCap:{sheet:'Shipping Point Cap',idColumn:'id'},
    polygon:{sheet:'Pick-up Polygons',idColumn:'Drop ID'},
    networkTD:{sheet:'Shipping Network TD',searchColumn:'shipping_network_id'},
    pointTS:{sheet:'Shipping Point TS (DS)',searchColumn:'Shipping Point'}
  };
  let counter=0;
  function bridge(method,args,timeoutMs=75000){return new Promise((resolve,reject)=>{
    const id='dx-route-log-'+Date.now()+'-'+(++counter);
    const timeout=setTimeout(()=>finish(new Error('پاسخ Stable Host در زمان مجاز دریافت نشد.')),timeoutMs);
    function finish(err,result){clearTimeout(timeout);window.removeEventListener('message',onMessage);err?reject(err):resolve(result);}
    function onMessage(evt){if(evt.source!==window||evt.origin!==location.origin)return;const d=evt.data||{};if(d.type!=='DIGIEXPRESS_PLATFORM_RESULT'||d.requestId!==id)return;if(d.ok===false)return finish(new Error(d.error||'Bridge request failed'));finish(null,d.result);}
    window.addEventListener('message',onMessage);
    window.postMessage({type:'DIGIEXPRESS_PLATFORM_CALL',requestId:id,method,args},location.origin);
  });}
  const validWebApp=url=>/^https:\/\/script\.google\.com\/macros\/s\/[^/?#]+\/exec\/?$/i.test(url);
  function connection(){
    const url=String($('route-log-script-url')?.value||DEFAULT_READER_URL).trim();
    const apiKey=String($('route-log-api-key')?.value||'');
    if(!validWebApp(url))throw Error('آدرس Web App Reader معتبر نیست؛ باید به /exec ختم شود.');
    if(apiKey.length<32)throw Error('کلید DATASETS_API_KEY را از تنظیمات اسکریپت Reader وارد کنید (حداقل ۳۲ کاراکتر).');
    return {url,apiKey};
  }
  async function requestReader(url,apiKey,action,args={}){
    const body={action,...args,apiKey};
    const result=await bridge('runtime.sendMessage',{message:{type:'REMOTE_HTTP_REQUEST',request:{
      url,method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8','Accept':'application/json'},
      body:JSON.stringify(body),responseType:'json',credentials:'omit',timeoutMs:60000
    }}});
    if(!result?.ok)throw Error(result?.error||`خطای HTTP ${result?.status||'unknown'}`);
    if(!result.data||result.data.ok!==true)throw Error(result?.data?.error||'پاسخ Reader API معتبر نبود.');
    return result.data;
  }
  const normHeader=s=>String(s||'').toLowerCase().replace(/[\u200c\u200d]/g,'').replace(/[_\-]+/g,' ').replace(/[^a-z0-9\u0600-\u06ff]+/g,' ').trim().replace(/\s+/g,' ');
  function cell(headers,values,names){
    const hh=headers.map(normHeader);
    for(const name of names){const ix=hh.indexOf(normHeader(name));if(ix>=0)return String(values[ix]??'').trim();}
    return '';
  }
  function displayLabel(kind,headers,values,id){
    const v=(...a)=>cell(headers,values,a);
    if(kind==='point'){
      const name=v('TITLE FA','title fa','title','name');const type=v('TYPE');const code=v('CODE');
      return [name,type&&`نوع: ${type}`,code&&`کد: ${code}`].filter(Boolean).join(' | ') || '';
    }
    if(kind==='network'){
      const from=v('From Shipping Point','From','Origin','from shipping point name','Source');
      const to=v('To Shipping Point','To','Destination','to shipping point name');
      const title=v('Name','Title','Network Name');
      return (from&&to?`${from} ← ${to}`:[from,to,title].filter(Boolean).join(' | ')) || '';
    }
    if(kind==='networkCap'){
      const network=v('Shipping Network','Shipping Network ID','Network','Network ID');
      const date=v('date');const scope=v('time scope','time slot');
      const cap=v('capacity','max capacity');const reserve=v('reserved capacity','capacity reserved','reserved');
      const arr=[network&&`شبکه ${network}`,date,scope,cap&&`ظرفیت: ${cap}`,reserve&&`رزرو: ${reserve}`].filter(Boolean);
      return arr.join(' | ');
    }
    if(kind==='pointCap'){
      const point=v('Shipping Point','Point','name');const type=v('type');const date=v('date');
      const scope=v('Time Scope');const capacity=v('capacity');const reserved=v('reserved capacity');
      return [point,type&&`نوع: ${type}`,date,scope,capacity&&`ظرفیت: ${capacity}`,reserved&&`رزرو: ${reserved}`].filter(Boolean).join(' | ');
    }
    if(kind==='networkTD'){
      const scope=v('time scope id','time scope','time slot','time scope name');
      const distance=v('time distance','time distance(min)','time distance (min)');
      const active=v('active');
      return [scope&&`بازه: ${scope}`,distance&&`فاصله زمانی: ${distance} دقیقه`,active&&`فعال: ${active}`].filter(Boolean).join(' | ');
    }
    if(kind==='pointTS'){
      const scope=v('Time Scope');const type=v('type');const active=v('active');
      return [scope,type&&`نوع: ${type}`,active&&`فعال: ${active}`].filter(Boolean).join(' | ');
    }
    if(kind==='polygon'){
      const title=v('name','title','polygon','coverage polygon','title fa');
      const hub=v('hub','hub name');
      return [title,hub&&`هاب: ${hub}`].filter(Boolean).join(' | ');
    }
    return '';
  }
  function rowObject(headers,values){const out={};headers.forEach((h,i)=>{out[normHeader(h)]=String(values?.[i]??'').trim();});return out;}
  async function resolve(p,_unused,onProgress){
    const requested=collect(p),maps={},fail=[],stats={},meta={sheets:[],missingSheets:[]};
    for(const [kind,set] of Object.entries(requested)){maps[kind]=new Map();stats[kind]={requested:set.size,found:0};}
    if(!Object.values(requested).some(set=>set.size))return {maps,fail,stats,meta};
    const {url,apiKey}=connection();
    try{
      onProgress?.('بررسی دسترسی به هفت تب موردنیاز DataSets…');
      const listed=await requestReader(url,apiKey,'listSheets');
      meta.sheets=(listed.sheets||[]).map(s=>s.name);
      meta.missingSheets=REQUIRED_SHEETS.filter(n=>!meta.sheets.includes(n));
      if(meta.missingSheets.length)fail.push('تب‌های غیرمجاز یا ناموجود در Reader: '+meta.missingSheets.join('، '));
    }catch(err){const msg='اتصال Reader: '+String(err?.message||err);fail.push(msg);for(const kind of Object.keys(stats))stats[kind].error=msg;return {maps,fail,stats,meta};}
    const readable=kind=>meta.sheets.includes(LOOKUPS[kind].sheet);
    const doIds=async(kind)=>{
      const set=requested[kind],source=LOOKUPS[kind];
      if(!set.size||!readable(kind))return;
      const arr=[...set];
      try{
        for(let i=0;i<arr.length;i+=200){
          onProgress?.(`تطبیق ${sources[kind].label}: ${Math.min(arr.length,i+200)} از ${arr.length}…`);
          const r=await requestReader(url,apiKey,'lookupIds',{sheetName:source.sheet,idColumn:source.idColumn,ids:arr.slice(i,i+200)});
          for(const item of r.rows||[]){
            const id=normId(item.id),value=rowObject(r.headers||[],item.values||[]);
            const text=displayLabel(kind,r.headers||[],item.values||[],id);
            if(text&&set.has(id))maps[kind].set(id,text);
            if(kind==='point'&&set.has(id)){
              const pointName=value[normHeader('TITLE FA')];
              if(pointName){requested.pointTS.add(pointName);meta.pointNames??=new Map();meta.pointNames.set(id,pointName);}
            }
          }
        }
      }catch(e){stats[kind].error=`${sources[kind].label}: ${e.message||e}`;fail.push(stats[kind].error);}
      stats[kind].found=maps[kind].size;
    };
    // Point resolution must happen first: its TITLE FA becomes the Shipping Point TS lookup key.
    await doIds('point');
    for(const kind of ['network','networkCap','pointCap','polygon'])await doIds(kind);
    for(const kind of ['networkTD','pointTS']){
      const set=requested[kind],source=LOOKUPS[kind];
      stats[kind].requested=set.size;
      if(!set.size||!readable(kind))continue;
      try{
        for(const key of set){
          onProgress?.(`در حال جستجوی ${sources[kind].label}: ${key}`);
          const r=await requestReader(url,apiKey,'searchRows',{sheetName:source.sheet,column:source.searchColumn,query:String(key),exact:true,limit:100});
          const details=(r.rows||[]).map(item=>displayLabel(kind,r.headers||[],item.values||[],key)).filter(Boolean);
          if(details.length)maps[kind].set(String(key),[...new Set(details)].slice(0,15).join(' ؛ ')+(details.length>15?' …':''));
        }
      }catch(e){stats[kind].error=`${sources[kind].label}: ${e.message||e}`;fail.push(stats[kind].error);}
      stats[kind].found=maps[kind].size;
    }
    return {maps,fail,stats,meta};
  }
  function render(p,lookup){const root=$('route-log-output');root.replaceChildren();const maps=lookup?.maps||{};const label=(kind,id)=>id?(maps[kind]?.get(id)?maps[kind].get(id)+' (#'+id+')':id):'—';const section=(title)=>{const e=node('section',null,'log-card');e.append(node('h3',title));root.append(e);return e;};const kv=(parent,entries)=>{const g=node('div',null,'log-kv');for(const [k,v] of entries){const box=node('div');box.append(node('small',k),node('strong',v||'—'));g.append(box);}parent.append(g);};
    const overview=section('خلاصه نتیجه مسیریابی');const badge=node('div',p.success?'پردازش موفق':p.errors.length?'خطا در پردازش':'نتیجه نهایی در متن مشخص نیست','log-status '+(p.success?'ok':'warn'));overview.append(badge);kv(overview,[['مبدأ',label('point',p.origin)],['مقصد',label('point',p.destination)],['شناسه مسیر نهایی',p.finalId],['مسیرهای اولیه',String(p.routes.length)],['زمان پردازش',p.meta['Process Duration(MicroSec)']?`${(Number(p.meta['Process Duration(MicroSec)'])/1000).toFixed(2)} میلی‌ثانیه`:'—'],['زمان آماده‌بودن',faDate(p.meta['Ready Date'])],['تاریخ تعهد',faDate(p.meta['Promise Date'])],['شناسه مرسوله',p.meta['Hedwig Shipment Id']],['شناسه سفارش ارسال',p.meta['Delivery Order Shipment Id']],['سایز',sizes[p.meta['Size Id']]||p.meta['Size Id']]]);
    const datasets=section('جزئیات مرتبط از DataSets');
    const originPolygon=maps.polygon?.get(p.origin);
    if(originPolygon)datasets.append(node('p',`پلیگان مبدأ: ${originPolygon} (#${p.origin})`));
    for(const r of p.routes)for(const networkId of r.ids){
      const scope=maps.networkTD?.get(networkId);
      if(scope)datasets.append(node('p',`بازه‌های شبکه ${label('network',networkId)}: ${scope}`));
    }
    for(const [id,name] of lookup?.meta?.pointNames||[]){
      const scope=maps.pointTS?.get(name);
      if(scope)datasets.append(node('p',`بازه‌های نقطه ${name} (#${id}): ${scope}`));
    }
    if(!datasets.querySelector('p'))datasets.append(node('small','مورد مرتبطی در Time Scope یا پلیگان‌های مبدا پیدا نشد.'));
    if(p.errors.length){const e=section('پیام‌های خطا');for(const x of p.errors)e.append(node('p',x));}
    for(let i=0;i<p.routes.length;i++){const r=p.routes[i],e=section(`مسیر ${i+1} — ${r===p.finalRoute?'مسیر نهایی انتخاب‌شده':r.capacity?'دارای ظرفیت انتخاب‌شده':r.checked?'بررسی شده؛ انتخاب نهایی ثبت نشده':'مسیر پیشنهادی؛ بررسی ظرفیت ثبت نشده'}`);const flow=node('div',null,'log-flow');r.ids.forEach((id,j)=>{if(j)flow.append(node('span','←','log-arrow'));const b=node('div',null,'log-leg');b.append(node('small',`مرحله ${j+1} · شبکه ${id}`),node('strong',label('network',id)));flow.append(b);});e.append(flow);if(r.capacity)kv(e,[['تاریخ برداشت',faDate(r.capacity.PickupDate)],['بازه برداشت (ID)',r.capacity.PickupTimeScopeId],['تاریخ تحویل',faDate(r.capacity.DeliveryDate)],['بازه تحویل (ID)',r.capacity.DeliveryTimeScopeId],['سطح سرویس',types[r.capacity.ServiceLevel]||r.capacity.ServiceLevel],['مدت مسیر',r.capacity.Duration?`${r.capacity.Duration} دقیقه`:'—']]);for(const s of r.steps){const step=node('article',null,'log-step');step.append(node('h4',`مرحله ${s.index+1} · ${s.selected?'ظرفیت انتخاب شد':'انتخاب ظرفیت ثبت نشده'}`));kv(step,[['شبکه',label('network',s.network)],['زمان آمادگی مرحله',faDate(s.ready)],['ظرفیت شبکه',label('networkCap',s.cap)],['ظرفیت خروجی نقطه',label('pointCap',s.from)],['ظرفیت ورودی نقطه',label('pointCap',s.to)],['ظرفیت حضوری ورودی',label('pointCap',s.personIn)],['ظرفیت حضوری خروجی',label('pointCap',s.personOut)],['زمان حمل',s.distance?s.distance+' دقیقه':'—'],['پردازش خروجی',s.outbound?s.outbound+' دقیقه':'—'],['پردازش ورودی',s.inbound?s.inbound+' دقیقه':'—'],['مدت ثبت‌شده مرحله',s.duration?s.duration+' دقیقه':'—']]);const nums=[['خروجی',s.outbound,'#6366f1'],['حمل',s.distance,'#0284c7'],['ورودی',s.inbound,'#16a34a']].filter(x=>x[1]!==''&&Number.isFinite(+x[1])&&+x[1]>=0);const sum=nums.reduce((a,x)=>a+Number(x[1]),0);if(sum){const bar=node('div',null,'log-bar');for(const [name,v,c] of nums){if(+v===0)continue;const x=node('span',`${name} ${v}`);x.style.flex=String(v);x.style.background=c;x.title=name+' '+v+' دقیقه';bar.append(x);}step.append(bar);if(s.duration&&Number(s.duration)>sum)step.append(node('small',`اختلاف مدت ثبت‌شده با مجموع سه زمان: ${Number(s.duration)-sum} دقیقه (علت در لاگ مشخص نشده)`));}if(s.candidates.length){const d=node('details');d.append(node('summary',`${s.candidates.length} ظرفیت کاندید شبکه`));const ul=node('ul');for(const id of s.candidates)ul.append(node('li',label('networkCap',id)));d.append(ul);step.append(d);}e.append(step);}}
    if(!p.routes.length)section('مسیر قابل تشخیص در متن یافت نشد');const coverage=section('وضعیت تطبیق با DataSets');if(lookup?.meta?.sheets?.length){
      for(const name of REQUIRED_SHEETS)coverage.append(node('p',`${lookup.meta.sheets.includes(name)?'✓':'✕'} ${name}`,
        lookup.meta.sheets.includes(name)?'':'log-warn'));
    }const requested=collect(p);for(const kind of Object.keys(requested)){const n=requested[kind].size,matched=maps[kind]?.size||0;coverage.append(node('p',`${(sources[kind]?.label||kind)}: ${matched} از ${n} شناسه تطبیق یافت`));if(lookup?.stats?.[kind]?.error)coverage.append(node('p',lookup.stats[kind].error,'log-warn'));}if(lookup?.fail?.length)coverage.append(node('p','توجه: خواندن بعضی منابع DataSets ناموفق بود؛ برای این موارد نام واقعی هنوز تأیید نشده است.','log-warn'));coverage.append(node('small','اطلاعات ظرفیت در شیت ممکن است با زمان ثبت لاگ متفاوت باشد. شناسه‌های مرسوله و شناسه‌های Time Scope بدون نگاشت صریح در ستون‌های منابع انتخاب‌شده، به‌صورت خام نمایش داده می‌شوند.'));}
  window.RouteEngineLog={parse,collect,resolve,render,init(read){let token=0;const status=$('route-log-message');const configured=$('route-log-script-url');if(configured&&!configured.value)configured.value=DEFAULT_READER_URL;$('route-log-test-connection').addEventListener('click',async()=>{try{const {url,apiKey}=connection();status.textContent='در حال بررسی اتصال…';const r=await requestReader(url,apiKey,'listSheets');const available=new Set((r.sheets||[]).map(s=>s.name));const missing=REQUIRED_SHEETS.filter(n=>!available.has(n));status.textContent=missing.length?'اتصال برقرار است؛ اما این تب‌ها در Reader مجاز نیستند یا وجود ندارند: '+missing.join('، '):'اتصال موفق؛ هر ۷ تب لازم در دسترس است.';}catch(e){status.textContent='اتصال ناموفق: '+e.message;}});$('route-log-run').addEventListener('click',async()=>{const raw=$('route-log-input').value.trim();if(!raw){status.textContent='ابتدا متن لاگ را وارد کنید.';return;}const seq=++token;let p;try{p=parse(raw);if(!p.routes.length&&!p.meta['Hedwig Shipment Id']&&!p.success)throw Error('ساختار لاگ شناخته نشد.');render(p);status.textContent='در حال تطبیق شناسه‌ها با Apps Script خصوصی DataSets…';const result=await resolve(p,read,message=>{if(seq===token)status.textContent=message;});if(seq!==token)return;render(p,result);status.textContent=result.fail.length?'تحلیل انجام شد، اما بعضی منابع در دسترس نبودند؛ جزئیات تطبیق را ببینید.':'تطبیق با DataSets کامل شد؛ نام‌های موجود جایگزین شدند.';}catch(e){if(seq===token)status.textContent=e.message;}});$('route-log-clear').addEventListener('click',()=>{token++;$('route-log-input').value='';$('route-log-reference').value='';$('route-log-output').replaceChildren();status.textContent='';});$('route-log-ref-check').addEventListener('click',()=>{const ref=$('route-log-reference').value.trim();status.textContent=ref?'دریافت مستقیم لاگ با Reference هنوز متصل نیست؛ متن لاگ این رفرنس را از پنل کپی و تحلیل کنید.':'رفرنس را وارد کنید.';});}};
})();
