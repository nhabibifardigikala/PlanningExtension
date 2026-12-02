"use strict";
(() => {
  const DEFAULT_URL = 'https://script.google.com/macros/s/AKfycbxrsZ8HRgA8Fo0nf4m0Tih6yrWCMMev1i3EAQ_7bSzdrnJ-yugYyFqQYjuTASxl2b9-qA/exec';
  const STORE_URL='digiexpress.datasets.reader.url';
  const STORE_AUTH='digiexpress.datasets.reader.credentials.v1';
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
    '1715952535':'Flex Hub TS',
    "1959827784": "DK OTD (LG)",
    "498940059": "FlexHubMapper",
    "248866532": "Time Slot",
    "1022727509": "Time Scope ",
    "576941386": "hubs",
    "800339011": "new FlexHubMapper",
    "2026111804": "تعریف پلیگان پیکاپ",
    "2026111501": "تعریف سایر نتورک‌ها",
    "849770664": "تعریف نتورک گنجه",
    "2026111803": "تعریف پوینت",
    "1660653046": "Rejected Shipments",
    "717123701": "Delivery Polygons",
    "1147466760": "DC PIC",
    "1228552786": "DC Capacity (Flex)",
    "557843480": "End DC Capacity (LG)",
    "45907415": "FC Duration",
    "418035675": "Time Scope (DS)",
    "165197274": "Network",
    "246255333": "Hub Network Crud_2",
    "2134268245": "Disturibtion Center (LG)",
    "651626847": "DC TIME SCOPE (LG)"
  };
  const CORE=['Shipping Network','Shipping Network TD','Shipping Network Cap','new Shipping Point (DS)','Shipping Point TS (DS)','Shipping Point Cap','Pick-up Polygons'];
  const EXTRA=['Distribution Centers (LG)','DC Capacity (LG)','Flex MidMile TS','Flex Hub TS'];
  let url=localStorage.getItem(STORE_URL)||DEFAULT_URL, apiKey='', counter=0, busy=false;
  let authorizedSheets=[];
  const cache=new Map();
  const $=id=>document.getElementById(id);
  const valid=u=>/^https:\/\/script\.google\.com\/macros\/s\/[^/?#]+\/exec\/?$/i.test(u);
  const fail=e=>e instanceof Error?e:new Error(String(e));
  function config(){
    if(!valid(url))throw Error('آدرس Reader باید HTTPS و منتهی به /exec باشد.');
    if(apiKey.length<32)throw Error('اتصال احراز هویت نشده؛ کلید را فقط یک‌بار در تنظیمات ثبت کنید.');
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
  // The API filters and projects rows server-side; no full workbook pages cross the bridge.
  async function readProjectedByName(name,columns,condition){
    const id=[url,name,columns.join(','),condition||''].join('|');
    if(!cache.has(id))cache.set(id,(async()=>{
      let offset=0, iterations=0;
      const rows=[];
      while(true){
        const d=await call('readProjected',{sheetName:name,columns,condition:condition||'',offset});
        if(!Array.isArray(d.rows))throw Error('Reader v1.1 readProjected returned invalid rows for '+name);
        for(const values of d.rows)rows.push({c:values.map(value=>({v:value,f:value}))});
        if(!d.hasMore)return rows;
        if(!Number.isSafeInteger(d.nextOffset)||d.nextOffset<=offset)throw Error('Reader cursor did not advance for '+name);
        offset=d.nextOffset;
        if(++iterations>1000)throw Error('Reader pagination guard exceeded for '+name);
      }
    })().catch(e=>{cache.delete(id);throw e;}));
    return cache.get(id);
  }
  async function readSheet(gid,columns,condition){
    const name=GID[String(gid)];if(!name)throw Error('Reader source not configured: '+gid);
    return readProjectedByName(name,columns,condition);
  }
  async function restoreSaved(){
    try{
      const record=await bridge('storage.local.get',{keys:[STORE_AUTH]});
      const credentials=record?.[STORE_AUTH];
      if(credentials&&valid(credentials.url)&&typeof credentials.apiKey==='string'&&credentials.apiKey.length>=32){
        url=credentials.url;apiKey=credentials.apiKey;return true;
      }
    }catch(e){console.warn('Reader credentials could not be restored from extension storage',e);}
    return false;
  }
  async function storeSaved(){
    await bridge('storage.local.set',{items:{[STORE_AUTH]:{url,apiKey}}});
    localStorage.setItem(STORE_URL,url);
  }
  async function clearSaved(){await bridge('storage.local.remove',{keys:[STORE_AUTH]});apiKey='';cache.clear();}
  function describeAvailable(){return authorizedSheets.slice();}
  async function readByName(name,columns,condition){
    if(!authorizedSheets.includes(name))throw Error('تب در Reader موجود یا مجاز نیست: '+name);
    const gid=Object.keys(GID).find(k=>GID[k]===name);
    if(gid)return readSheet(gid,columns,condition);
    // Other workbook tabs are addressable by name, without pre-loading all of them.
    return readNamed(name,columns,condition);
  }
  async function readNamed(name,columns,condition){
    return readProjectedByName(name,columns,condition);
  }
  async function listAvailable(){
    const r=await call('listSheets');
    authorizedSheets=(r.sheets||[]).map(s=>s.name).filter(Boolean);
    return r.sheets||[];
  }
  function isConfigured(){return !!apiKey&&valid(url);}
  async function initSettings({onConnect}={}){
    const u=$('ds-settings-url'),k=$('ds-settings-key'),status=$('ds-settings-status');
    const list=$('ds-settings-sheets');
    const setStatus=message=>{status.textContent=message;};
    const capture=()=>{url=u.value.trim();if(k.value.trim())apiKey=k.value.trim();};
    function showSheets(sheets){
      if(!list)return;
      list.replaceChildren();
      const caption=document.createElement('p');
      caption.textContent=`${sheets.length} تب در Reader در دسترس است؛ هر تب فقط هنگام نیاز خوانده می‌شود.`;
      list.append(caption);
      const details=document.createElement('details');
      const summary=document.createElement('summary');summary.textContent='نمایش فهرست تب‌های مجاز';details.append(summary);
      const names=document.createElement('p');names.dir='auto';
      names.textContent=sheets.map(x=>`${x.name} (${x.rows} ردیف)`).join('، ');
      details.append(names);list.append(details);
    }
    async function verify(){
      const sheets=await listAvailable();showSheets(sheets);
      const missing=CORE.filter(x=>!authorizedSheets.includes(x));
      setStatus(missing.length?`اتصال برقرار است؛ ${sheets.length} تب قابل خواندن است. تب‌های اصلی ناموجود: ${missing.join('، ')}`:`✓ اتصال برقرار است؛ ${sheets.length} تب قابل خواندن است.`);
      return sheets;
    }
    $('ds-settings-test').addEventListener('click',async()=>{
      capture();setStatus('در حال بررسی اتصال و فهرست تمام تب‌ها…');
      try{await verify();}catch(e){setStatus('اتصال ناموفق: '+e.message);}
    });
    $('ds-settings-apply').addEventListener('click',async()=>{
      if(busy)return;busy=true;capture();setStatus('در حال بررسی و ثبت اتصال در اکستنشن…');
      try{
        await verify();await storeSaved();cache.clear();k.value='';if(setup)setup.open=false;
        setStatus(`اتصال به‌صورت ماندگار در اکستنشن ذخیره شد؛ ${authorizedSheets.length} تب در دسترس است. در حال بارگذاری…`);
        onConnect?.();
      }catch(e){setStatus('اتصال ذخیره نشد: '+e.message);}finally{busy=false;}
    });
    $('ds-settings-clear').addEventListener('click',async()=>{
      try{await clearSaved();k.value='';authorizedSheets=[];showSheets([]);setStatus('اطلاعات اتصال ذخیره‌شده از اکستنشن پاک شد.');}
      catch(e){setStatus('پاک‌کردن اتصال ناموفق بود: '+e.message);}
    });
    await restoreSaved();u.value=url;k.value='';const setup=$('ds-key-setup');if(setup)setup.open=!isConfigured();
    if(isConfigured()){
      setStatus('اتصال قبلی از حافظه اکستنشن بازیابی شد.');
      try{await verify();}catch(e){setStatus('کلید ذخیره‌شده بازیابی شد ولی اتصال فعلاً پاسخ نداد: '+e.message);}
    }else setStatus('اتصال ذخیره‌شده‌ای وجود ندارد. راه‌اندازی دستگاه جدید نیاز به تنظیم امن اعتبارنامه دارد.');
  }
  window.DXDataSets={config,call,readSheet,readByName,listAvailable,describeAvailable,isConfigured,initSettings};
})();
