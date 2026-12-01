"use strict";
(() => {
  const DEFAULT_URL = 'https://script.google.com/macros/s/AKfycbxrsZ8HRgA8Fo0nf4m0Tih6yrWCMMev1i3EAQ_7bSzdrnJ-yugYyFqQYjuTASxl2b9-qA/exec';
  const STORE_URL='digiexpress.datasets.reader.url';
  const STORE_KEY='digiexpress.datasets.reader.apiKey';
  const GID = {
    '1245285167':'Shipping Network',
    '1506524187':'Shipping Network TD',
    '831704796':'Shipping Network Cap',
    '215570449':'new Shipping Point (DS)',
    '829821463':'Shipping Point TS (DS)',
    '1284094856':'Shipping Point Cap',
    '361817120':'Pick-up Polygons',
    '0':'Distribution Centers (LG)',
    '5458246':'DC Capacity (LG)',
    '45715641':'Flex MidMile TS',
    '1715952535':'Flex Hub TS'
  };
  const CORE=['Shipping Network','Shipping Network TD','Shipping Network Cap','new Shipping Point (DS)','Shipping Point TS (DS)','Shipping Point Cap','Pick-up Polygons'];
  const EXTRA=['Distribution Centers (LG)','DC Capacity (LG)','Flex MidMile TS','Flex Hub TS'];
  let url=localStorage.getItem(STORE_URL)||DEFAULT_URL, apiKey=localStorage.getItem(STORE_KEY)||'', counter=0, busy=false;
  const cache=new Map();
  const $=id=>document.getElementById(id);
  const valid=u=>/^https:\/\/script\.google\.com\/macros\/s\/[^/?#]+\/exec\/?$/i.test(u);
  const fail=e=>e instanceof Error?e:new Error(String(e));
  function config(){
    if(!valid(url))throw Error('آدرس Reader باید HTTPS و منتهی به /exec باشد.');
    if(apiKey.length<32)throw Error('ابتدا از بخش تنظیمات، کلید DATASETS_API_KEY را وارد کنید.');
    return {url,apiKey};
  }
  function bridge(method,args,timeoutMs=90000){return new Promise((resolve,reject)=>{
    const id='dx-datasets-'+Date.now()+'-'+(++counter);
    const timer=setTimeout(()=>finish(new Error('Host Bridge timeout')),timeoutMs);
    function finish(err,data){clearTimeout(timer);window.removeEventListener('message',receive);err?reject(err):resolve(data);}
    function receive(event){const d=event.data||{};if(event.source!==window||event.origin!==location.origin||d.type!=='DIGIEXPRESS_PLATFORM_RESULT'||d.requestId!==id)return;d.ok===false?finish(new Error(d.error||'Bridge failed')):finish(null,d.result);}
    window.addEventListener('message',receive);
    window.postMessage({type:'DIGIEXPRESS_PLATFORM_CALL',requestId:id,method,args},location.origin);
  });}
  async function call(action,args={},override){
    const c=override||config();
    const result=await bridge('runtime.sendMessage',{message:{type:'REMOTE_HTTP_REQUEST',request:{url:c.url,method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8','Accept':'application/json'},body:JSON.stringify({action,...args,apiKey:c.apiKey}),responseType:'json',credentials:'omit',timeoutMs:60000}}});
    if(!result?.ok)throw Error(result?.error||'Reader HTTP error '+(result?.status||''));
    if(!result.data||result.data.ok!==true)throw Error(result?.data?.error||'Invalid Reader response');
    return result.data;
  }
  const columnIndex=s=>{
    let n=0;for(const c of s.toUpperCase()){const d=c.charCodeAt(0)-64;if(d<1||d>26)throw Error('Invalid column '+s);n=n*26+d;}return n-1;
  };
  function matches(row,where){
    if(!where)return true;
    const clauses=where.split(/\s+(or|and)\s+/i);
    function test(s){
      let m=/^([A-Z]+)\s+is\s+not\s+null$/i.exec(s.trim());
      if(m)return String(row[columnIndex(m[1])]??'').trim()!=='';
      m=/^([A-Z]+)\s*=\s*(\d+)$/i.exec(s.trim());
      if(m)return String(row[columnIndex(m[1])]??'').trim()===m[2];
      throw Error('Unsupported Reader filter: '+s);
    }
    let value=test(clauses[0]);for(let i=1;i<clauses.length;i+=2)value=clauses[i].toLowerCase()==='and'?(value&&test(clauses[i+1])):(value||test(clauses[i+1]));return value;
  }
  async function readSheet(gid,columns,condition){
    const name=GID[String(gid)];if(!name)throw Error('Reader source not configured: '+gid);
    const id=url+'|'+name;
    if(!cache.has(id))cache.set(id,(async()=>{
      const rows=[];let headers=null,page=1;
      while(true){
        const d=await call('readPage',{sheetName:name,page,pageSize:500});
        if(!headers)headers=d.headers||[];
        if(!Array.isArray(d.rows))throw Error('Invalid Reader rows in '+name);
        rows.push(...d.rows);
        if(!d.hasMore)break;
        if(page>=1000)throw Error('Reader pagination limit exceeded: '+name);
        page++;
      }
      return {headers,rows};
    })().catch(e=>{cache.delete(id);throw e;}));
    const data=await cache.get(id);
    const indexes=columns.map(columnIndex);
    return data.rows.filter(row=>matches(row,condition)).map(row=>({c:indexes.map(i=>{const value=row[i]??'';return {v:value,f:value};})}));
  }
  function isConfigured(){return !!apiKey&&valid(url);}
  function initSettings({onConnect}={}){
    const u=$('ds-settings-url'),k=$('ds-settings-key'),status=$('ds-settings-status');
    u.value=url;k.value=apiKey;
    const setStatus=text=>{status.textContent=text;};
    const capture=()=>{url=u.value.trim();apiKey=k.value;};
    $('ds-settings-test').addEventListener('click',async()=>{
      capture();setStatus('در حال بررسی API و تب‌های مجاز…');
      try{const r=await call('listSheets');const names=new Set((r.sheets||[]).map(s=>s.name));const missing=[...CORE,...EXTRA].filter(x=>!names.has(x));const required=CORE.filter(x=>!names.has(x));
        setStatus((required.length?'تب‌های اصلی ناموجود یا غیرمجاز: '+required.join('، '):'✓ اتصال برقرار است؛ هفت تب اصلی مجاز هستند.')+(missing.filter(x=>!CORE.includes(x)).length?'\nتب‌های تکمیلی Network (برای تمام جزئیات): '+missing.filter(x=>!CORE.includes(x)).join('، '):''));
      }catch(e){setStatus('اتصال ناموفق: '+e.message);}
    });
    $('ds-settings-apply').addEventListener('click',async()=>{
      if(busy)return;busy=true;capture();setStatus('در حال اعتبارسنجی اتصال…');
      try{const r=await call('listSheets');const names=new Set((r.sheets||[]).map(s=>s.name)),missing=CORE.filter(n=>!names.has(n));
        if(missing.length)throw Error('تب‌های ضروری Reader در دسترس نیستند: '+missing.join('، '));
        localStorage.setItem(STORE_URL,url);localStorage.setItem(STORE_KEY,apiKey);cache.clear();setStatus('اتصال ذخیره شد؛ در بازدیدهای بعدی خودکار برقرار می‌شود. در حال بارگذاری Network و Point…');onConnect?.();
      }catch(e){setStatus('ذخیره انجام نشد: '+e.message);}finally{busy=false;}
    });
    $('ds-settings-clear').addEventListener('click',()=>{if(!confirm('اتصال ذخیره‌شده از این مرورگر پاک شود؟'))return;apiKey='';k.value='';localStorage.removeItem(STORE_KEY);cache.clear();setStatus('اتصال ذخیره‌شده از این مرورگر حذف شد.');});
  }
  window.DXDataSets={config,call,readSheet,isConfigured,initSettings};
})();
