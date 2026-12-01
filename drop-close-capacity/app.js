// Remote iframe client: use the existing Stable Host bridge, not page chrome APIs.
const pendingBridge = new Map();
let bridgeSeq=0;
window.addEventListener('message',e=>{
  if(e.source!==window||e.origin!==location.origin||e.data?.type!=='DIGIEXPRESS_PLATFORM_RESULT')return;
  const d=e.data,p=pendingBridge.get(d.requestId);if(!p)return;
  clearTimeout(p.timer);pendingBridge.delete(d.requestId);d.ok?p.resolve(d.result):p.reject(Error(d.error||'Host bridge failed'));
});
function bridge(method,args={}){return new Promise((resolve,reject)=>{
  const requestId=`closecap-${Date.now()}-${++bridgeSeq}-${Math.random().toString(36).slice(2)}`;
  const timer=setTimeout(()=>{pendingBridge.delete(requestId);reject(Error('DigiExpress Host bridge timeout. Reopen DigiExpress.'));},Math.max(30000,Number(args.message?.timeoutMs||0)+30000));
  pendingBridge.set(requestId,{resolve,reject,timer});
  window.postMessage({type:'DIGIEXPRESS_PLATFORM_CALL',requestId,method,args},location.origin);
});}
const storage={get:keys=>bridge('storage.local.get',{keys}),set:items=>bridge('storage.local.set',{items}),remove:keys=>bridge('storage.local.remove',{keys})};
const NETWORK_KEY='dropCloseCapacityV1';
const POINT_KEY='dropClosePointV1';
const $=id=>document.getElementById(id);
let activeMode='network';
let importedNetwork=[];
let importedPoint=[];
let currentSession='';
let processing=false;
let pauseRequested=false;
let cancelRequested=false;

const digits=s=>String(s??'').replace(/[۰-۹]/g,c=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(c)).replace(/[٠-٩]/g,c=>'٠١٢٣٤٥٦٧٨٩'.indexOf(c));
const norm=s=>digits(s).trim().replace(/\u200c/g,' ').replace(/\s+/g,' ');
function date(s,allowBlank=false){s=digits(s).trim().replace(/-/g,'/');if(allowBlank&&!s)return '';const m=s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);if(!m)throw Error('تاریخ نامعتبر: '+s);const y=+m[1],mo=+m[2],d=+m[3];if(y<1300||y>1499||mo<1||mo>12||d<1||d>31||(mo>6&&d>30)||(mo===12&&d>30))throw Error('تاریخ شمسی نامعتبر: '+s);return `${y}/${String(mo).padStart(2,'0')}/${String(d).padStart(2,'0')}`}
function timeScope(v){const s=digits(v).trim().replace(/[–—−]/g,'-').replace(/\s+/g,'');if(!s)return '';const m=s.match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);if(!m||+m[1]>23||+m[3]>23||+m[2]>59||+m[4]>59)throw Error('تایم اسکوپ نامعتبر: '+s+'؛ مثال: 09:00-12:00');return `${m[1].padStart(2,'0')}:${m[2]}-${m[3].padStart(2,'0')}:${m[4]}`}
function csvRows(s){let rows=[],row=[],cell='',q=false;for(let i=0;i<s.length;i++){const c=s[i];if(c==='"'){if(q&&s[i+1]==='"'){cell+='"';i++}else q=!q}else if(c===','&&!q){row.push(cell);cell=''}else if((c==='\n'||c==='\r')&&!q){if(c==='\r'&&s[i+1]==='\n')i++;row.push(cell);if(row.some(x=>x.trim()))rows.push(row);row=[];cell=''}else cell+=c}row.push(cell);if(row.some(x=>x.trim()))rows.push(row);return rows}

function makeNetworkItem(network,from,to,time,sourceRow){network=digits(network).trim();from=date(from);to=date(to);time=timeScope(time);if(!/^\d+$/.test(network)||from>to)throw Error('شناسه شبکه یا بازه تاریخ نامعتبر است');networkRange(from,to);return {network,from,to,time,sourceRow,status:'pending',completed:0,closedIds:[],message:''}}
function parseNetwork(rows){if(!rows.length)throw Error('فایل خالی است');const h=rows[0].map(x=>String(x||'').trim().toLowerCase());const cols=['network_id','from_date','to_date'].map(x=>h.indexOf(x));if(cols.some(x=>x<0))throw Error('ستون‌ها باید network_id, from_date, to_date باشند');return rows.slice(1).filter(r=>r.some(x=>String(x||'').trim())).map((r,i)=>{try{return makeNetworkItem(r[cols[0]],r[cols[1]],r[cols[2]],h.includes('time_scope')?r[h.indexOf('time_scope')]:'',i+2)}catch(e){throw Error(`ردیف اکسل ${i+2}: ${e.message}`)}})}

const POINT_TYPES=['In-person-outbound','In-person-inbound','Outbound','Inbound','Depot'];
const yes=v=>['بله','yes','y','true','1'].includes(norm(v).toLowerCase());
function parsePoint(rows){if(!rows||rows.length<2)throw Error('فایل اکسل باید حداقل یک ردیف اطلاعات داشته باشد');const headers=rows[0].map(x=>norm(x).toLowerCase());const find=(...names)=>headers.findIndex(h=>names.includes(h));const idCol=find('id','shipping_point_id','shipping point id');const dateCol=find('date');const timeCol=find('time scope','time_scope','timescope');if(idCol<0)throw Error('ستون ID در تمپلیت پیدا نشد');const typeCols=POINT_TYPES.map(t=>({type:t,index:find(t.toLowerCase())}));if(typeCols.every(x=>x.index<0))throw Error('ستون‌های Type در تمپلیت پیدا نشدند');return rows.slice(1).filter(r=>r.some(v=>String(v??'').trim())).map((r,i)=>{const id=digits(r[idCol]).trim();if(!/^\d+$/.test(id))throw Error(`ردیف اکسل ${i+2}: شناسه ID نامعتبر است`);const types=typeCols.filter(x=>x.index>=0&&yes(r[x.index])).map(x=>x.type);if(!types.length)throw Error(`ردیف اکسل ${i+2}: حداقل یک Type باید مقدار «بله» داشته باشد`);let d='',t='';try{d=dateCol>=0?date(r[dateCol],true):'';t=timeCol>=0?timeScope(r[timeCol]):''}catch(e){throw Error(`ردیف اکسل ${i+2}: ${e.message}`)}return {shippingPointId:id,date:d,timeScope:t,types,sourceRow:i+2,status:'pending',closedIds:[],completed:0,message:''}})}

function stateKey(){return activeMode==='point'?POINT_KEY:NETWORK_KEY}
function imported(){return activeMode==='point'?importedPoint:importedNetwork}
async function getState(mode=activeMode){const key=mode==='point'?POINT_KEY:NETWORK_KEY;const x=await storage.get(key);return x?.[key]||null}
async function saveState(state,mode=activeMode){const key=mode==='point'?POINT_KEY:NETWORK_KEY;await storage.set({[key]:state});if(mode===activeMode)renderState(state)}
async function clearState(mode=activeMode){const key=mode==='point'?POINT_KEY:NETWORK_KEY;await storage.remove(key);if(mode===activeMode)renderState(null)}

async function universal(definition,inputs={}){const r=await bridge('runtime.sendMessage',{message:{type:'RUN_UNIVERSAL_WORKFLOW',op:'drop-close-capacity',definition,inputs,timeoutMs:150000}});if(!r?.ok)throw new Error(r?.error||'Browser automation failed.');return r.context||{}}
async function openSession(session,url){return universal({id:'drop-close-capacity',workflow:[{type:'tab.open',session,url,active:true,timeoutMs:60000},{type:'dom.wait',session,selector:'table tbody tr',timeoutMs:45000,intervalMs:350,error:'جدول ظرفیت بارگذاری نشد.'},{type:'dom',session,command:{op:'table',selector:'table'},storeAs:'table'}]})}
async function closeSession(session){if(!session)return;try{await universal({id:'drop-close-capacity',workflow:[{type:'tab.close',session}]})}catch(_){}}
async function domValue(session,command){const c=await universal({id:'drop-close-capacity',workflow:[{type:'dom',session,command,storeAs:'value'}]});return c.value}
async function tableNow(session){const c=await universal({id:'drop-close-capacity',workflow:[{type:'dom.wait',session,selector:'table tbody tr',timeoutMs:30000,intervalMs:300,error:'جدول ظرفیت پس از عملیات در دسترس نیست.'},{type:'dom',session,command:{op:'table',selector:'table'},storeAs:'table'}]});return c.table||{headers:[],rows:[]}}
async function findActionSelector(session,rowNumber){
  const base=`table tbody tr:nth-child(${rowNumber}) td:last-child`;
  const controls=`${base} :is(button,a,[role="button"])`;
  const count=Number(await domValue(session,{op:'count',selector:controls})||0);
  if(!count)return '';
  
  // Reference v8.2 uses the final action only when its SVG identifies the close cross.
  const html=String(await domValue(session,{op:'html',selector:controls,index:count-1})||'');
  const cross=/M16[, ]16\s*L4[, ]4/i.test(html)&&/M16[, ]4\s*L4[, ]16/i.test(html);
  if(!cross)return '';
  return {selector:controls,index:count-1};
}
async function clickExactOkIfPresent(session,network=false){const selector=network?'.uk-modal.uk-open button.uk-button.uk-button-primary, .uk-modal[aria-hidden="false"] button.uk-button.uk-button-primary':'button.uk-button.uk-button-primary';const count=Number(await domValue(session,{op:'count',selector})||0);for(let i=0;i<count;i++){const text=String(await domValue(session,{op:'text',selector,index:i})||'').trim();if(/^ok$/i.test(text)){await universal({id:'drop-close-capacity',workflow:[{type:'dom',session,command:{op:'click',selector,index:i}}]});return true}}return false}
async function clickClose(session,rowNumber,id,network=false){
  const table=await tableNow(session);if(genericRowId(table.rows?.[rowNumber-1])!==String(id))throw Error('Row changed before Close; stopped for safety.');
  const action=await findActionSelector(session,rowNumber);if(!action)return false;const again=await tableNow(session);if(genericRowId(again.rows?.[rowNumber-1])!==String(id))throw Error('Row shifted before click.');
  await universal({id:'drop-close-capacity',workflow:[{type:'dom',session,command:{op:'armConfirmOnce',timeoutMs:7000}},{type:'dom',session,command:{op:'click',...action}},{type:'sleep',ms:650}]});
  if(!network)await clickExactOkIfPresent(session).catch(()=>false);return true;
}
async function isNetworkClosed(session,rowNumber,row){
  const table=await tableNow(session),id=genericRowId(row);
  const idx=table.rows.findIndex(r=>genericRowId(r)===id);
  if(idx<0)return false;
  const col=table.headers.findIndex(h=>norm(h).toLowerCase()==='closed');
  if(col<0)throw Error('CLOSED column not found; stopped for safety.');
  const value=String(table.rows[idx][col]||'').trim().toLowerCase();
  if(/✓|✔|checkmark/.test(value)||/^(closed|yes|true)$/.test(value))return true;
  const h=String(await domValue(session,{op:'html',selector:`table tbody tr:nth-child(${idx+1}) td:nth-child(${col+1})`})||'');
  const again=await tableNow(session);if(genericRowId(again.rows[idx])!==id)return false;
  return /data-svg=["']check["']|uk-icon-check|(?:uk-icon|icon)=["'](?:icon:\s*)?check(?:[;"'])/i.test(h);
}

function normDate(v){return digits(v).replace(/-/g,'/').replace(/\b(\d{4})\/(\d{1,2})\/(\d{1,2})\b/g,(_,y,m,d)=>`${y}/${m.padStart(2,'0')}/${d.padStart(2,'0')}`)}
function normScope(v){return digits(v).replace(/[–—−]/g,'-').replace(/\s+/g,'').replace(/(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})/,(_,a,b,c,d)=>`${a.padStart(2,'0')}:${b}-${c.padStart(2,'0')}:${d.padStart(2,'0')}`)}
function networkRowDate(row){return (normDate(row?.[3]||'').match(/(?:13|14|19|20)\d{2}\/\d{2}\/\d{2}/)||[])[0]||''}
function genericRowId(row){return digits(row?.[0]||'').match(/\d+/)?.[0]||''}
function networkRowScope(row){return normScope(row?.[2]||'')}
function networkClosed(row){const s=String(row?.[13]||'').toLowerCase();return /✓|✔|checkmark/.test(s)||/^(closed|yes|true)$/.test(s.trim())}
function capacityNumber(v){const raw=digits(v).replace(/[\s,٬]/g,'').trim();return raw===''?NaN:Number(raw)}
function pointCapacity(row){return capacityNumber(row?.[6]||'')}
function pointType(row){return norm(row?.[2]||'').toLowerCase()}
function pointDate(row){return (normDate(row?.[3]||'').match(/(?:13|14|19|20)\d{2}\/\d{2}\/\d{2}/)||[])[0]||''}
function pointScope(row){return normScope(row?.[4]||'')}
function pointMatches(row,x){return x.types.some(t=>pointType(row)===norm(t).toLowerCase())&&(!x.date||pointDate(row)===x.date)&&(!x.timeScope||pointScope(row)===x.timeScope)}

async function closeNetworkRow(session,rowNumber,id){
  if(!await clickClose(session,rowNumber,id,true))return {ok:false,message:'Close cross not found; stopped for manual verification.'};
  let modalConfirmed=false;const deadline=Date.now()+35000;
  while(Date.now()<deadline){if(cancelRequested)return {ok:false,message:'Cancelled'};await new Promise(r=>setTimeout(r,800));
    try{if(!modalConfirmed)modalConfirmed=await clickExactOkIfPresent(session,true);const table=await tableNow(session);const idx=table.rows.findIndex(r=>genericRowId(r)===String(id));if(idx>=0&&await isNetworkClosed(session,idx+1,table.rows[idx]))return {ok:true,message:'CLOSED confirmed.'};}catch(_){}
  }
  return {ok:false,message:`CLOSED not confirmed for ${id}; stopped.`};
}
async function closePointRow(session,rowNumber,id,beforeCapacity){
  if(!Number.isFinite(beforeCapacity)||beforeCapacity<=0)return {ok:false,message:'Invalid capacity; stopped.'};
  if(!await clickClose(session,rowNumber,id))return {ok:false,message:'Close cross not found; stopped for manual verification.'};
  const deadline=Date.now()+28000;while(Date.now()<deadline){if(cancelRequested)return {ok:false,message:'Cancelled'};await new Promise(r=>setTimeout(r,900));try{const table=await tableNow(session);const idx=table.rows.findIndex(r=>genericRowId(r)===String(id));if(idx>=0&&pointCapacity(table.rows[idx])===0)return {ok:true,message:`Capacity ${beforeCapacity} -> 0 confirmed.`};}catch(_){}}
  return {ok:false,message:`Capacity zero not confirmed for ${id}; stopped.`};
}

function statusClass(v){return ['done','finished'].includes(v)?'done':v==='running'?'running':['paused','cancelled','failed'].includes(v)?'paused':'pending'}
function statusText(v){return v==='done'?'تکمیل':v==='running'?'در حال اجرا':v==='paused'?'متوقف':v==='cancelled'?'لغو شده':'در انتظار'}
function setStatus(text){$('status').textContent=text}
function queueHeaders(){return activeMode==='point'?['#','Point ID','Date','Time Scope','Types','وضعیت','بسته‌شده','پیام']:['#','Network ID','از','تا','Time Scope','وضعیت','بسته‌شده','پیام']}
function renderQueueTable(state){const rows=state?.items?.length?state.items:imported();$('queueMeta').textContent=`${rows.length} مورد`;$('queueHead').innerHTML='<tr>'+queueHeaders().map(h=>`<th>${h}</th>`).join('')+'</tr>';const body=$('queueRows');if(!rows.length){body.innerHTML='<tr class="empty"><td colspan="8">هنوز موردی به صف اضافه نشده است.</td></tr>';return}body.innerHTML=rows.map((x,i)=>activeMode==='point'?`<tr><td>${i+1}</td><td>${x.shippingPointId||'-'}</td><td>${x.date||'همه'}</td><td>${x.timeScope||'همه'}</td><td>${(x.types||[]).join(' · ')}</td><td><span class="pill ${statusClass(x.status)}">${statusText(x.status)}</span></td><td>${Number(x.completed||0)}</td><td class="msg" title="${String(x.message||'').replace(/"/g,'&quot;')}">${x.message||'-'}</td></tr>`:`<tr><td>${i+1}</td><td>${x.network||'-'}</td><td>${x.from||'-'}</td><td>${x.to||'-'}</td><td>${x.time||'همه'}</td><td><span class="pill ${statusClass(x.status)}">${statusText(x.status)}</span></td><td>${Number(x.completed||0)}</td><td class="msg" title="${String(x.message||'').replace(/"/g,'&quot;')}">${x.message||'-'}</td></tr>`).join('')}
function renderState(j){const items=j?.items?.length?j.items:imported();const total=items.length,index=Math.min(Number(j?.index||0),total),pct=total?Math.round(index/total*100):0;$('progress').style.width=pct+'%';$('countLabel').textContent=`${index}/${total}`;$('stateLabel').textContent=j?.state==='running'?'در حال اجرا':j?.state==='paused'?'متوقف موقت':j?.state==='finished'?'پایان یافته':j?.state==='cancelled'?'لغو شده':'آماده';const success=(j?.log||[]).filter(x=>['closed','already_closed'].includes(x.result)).length,failed=(j?.log||[]).filter(x=>x.result==='failed').length,running=items.filter(x=>x.status==='running').length;$('statTotal').textContent=String(total);$('statSuccess').textContent=String(success);$('statFail').textContent=String(failed);$('statRunning').textContent=String(running);$('resume').style.display=j?.state==='paused'?'inline-flex':'none';const cur=j?.items?.[j?.index];if(j)setStatus(activeMode==='point'?`${j.message||cur?.message||'در حال پردازش'} • Point ${cur?.shippingPointId||'-'} • ${success} تأییدشده`:`${j.message||cur?.message||'در حال پردازش'} • Network ${cur?.network||'-'} • ${success} بسته‌شده`);else setStatus('آماده');renderQueueTable(j)}
function logNetwork(j,x,id,result,message){j.log.push({network:x.network,from:x.from,to:x.to,scope:x.time||'',sourceRow:x.sourceRow,id,result,time:new Date().toISOString(),message})}
function logPoint(j,x,id,result,message){j.log.push({shippingPointId:x.shippingPointId,date:x.date||'',timeScope:x.timeScope||'',types:(x.types||[]).join('|'),sourceRow:x.sourceRow,id,result,time:new Date().toISOString(),message})}

// Date range is inclusive. Convert Persian dates to the Gregorian query format used by Drop Shipping.
const persianCalendar=new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn',{timeZone:'UTC',year:'numeric',month:'2-digit',day:'2-digit'});
function persianDay(ms){const p=Object.fromEntries(persianCalendar.formatToParts(new Date(ms)).map(x=>[x.type,x.value]));return `${p.year}/${p.month}/${p.day}`;}
function gregorianDay(j){const y=Number(j.slice(0,4));let ms=Date.UTC(y+621,2,1);for(let i=0;i<410;i++,ms+=86400000)if(persianDay(ms)===j)return ms;throw Error('Invalid Persian calendar date: '+j);}
function networkRange(from,to){const start=gregorianDay(from),end=gregorianDay(to);if(start>end)throw Error('Invalid date range.');return {from,to,fromIso:new Date(start).toISOString().slice(0,10),toIso:new Date(end).toISOString().slice(0,10)};}
function networkDateMatches(row,range){const d=networkRowDate(row);return !!d&&((d>=range.from&&d<=range.to)||(d>=range.fromIso.replace(/-/g,'/')&&d<=range.toIso.replace(/-/g,'/')));}
function rangeNetworkUrl(x,range){return `https://drop-shipping.digikala.com/shipping-network-capacity/?crud_tab_id=&from_date=${range.fromIso}&per_page=1000&shipping_network_id=${encodeURIComponent(x.network)}&time_scope_id=0&to_date=${range.toIso}&page=1`;}
async function openNetworkRange(session,url){return universal({id:'drop-close-capacity',workflow:[{type:'tab.open',session,url,active:true,timeoutMs:60000},{type:'dom.wait',session,selector:'table thead th',timeoutMs:45000,intervalMs:350,error:'Network capacity table not loaded.'}]});}
async function networkTable(session){const c=await universal({id:'drop-close-capacity',workflow:[{type:'dom.wait',session,selector:'table thead th',timeoutMs:30000,intervalMs:300},{type:'dom',session,command:{op:'table',selector:'table'},storeAs:'table'}]});return c.table||{headers:[],rows:[]};}
async function checkNetworkPage(session,x,range){const snap=await domValue(session,{op:'snapshot',maxText:10});const u=new URL(snap.url);if(u.origin!=='https://drop-shipping.digikala.com'||u.pathname!=='/shipping-network-capacity/'||u.searchParams.get('shipping_network_id')!==x.network||u.searchParams.get('from_date')!==range.fromIso||u.searchParams.get('to_date')!==range.toIso)throw Error('Unexpected network or date filter; stopped.');const table=await networkTable(session);if(!table.headers.some(h=>norm(h).toLowerCase()==='closed'))throw Error('CLOSED column not found; stopped.');if(table.rows.some(r=>genericRowId(r)&&!networkDateMatches(r,range)))throw Error('Date filter returned rows outside '+range.from+' - '+range.to+'; stopped for safety.');if(table.rows.filter(r=>genericRowId(r)).length>=1000||await domValue(session,{op:'exists',selector:'a[aria-label="Next page"][href],a[rel="next"][href]'}))throw Error('More than one capacity page for '+range.from+' - '+range.to+'; manual review required.');const unknown=table.rows.filter(r=>!genericRowId(r)&&r.some(v=>String(v||'').trim()));if(unknown.some(r=>!/(no (data|results|records|items|rows)|nothing found|یافت نشد|وجود ندارد|بدون داده)/i.test(r.join(' '))))throw Error('Unrecognized capacity row; stopped for safety.');return table;}
async function processNetwork(){
 if(processing)return;processing=true;pauseRequested=false;cancelRequested=false;
 try{const j=await getState('network');if(!j||!['running','paused'].includes(j.state))return;j.state='running';await saveState(j,'network');
 while(j.index<j.items.length&&!pauseRequested&&!cancelRequested){const x=j.items[j.index];x.status='running';x.closedIds=x.closedIds||[];if(!x.pendingId){const last=(j.log||[]).filter(e=>e.network===x.network&&e.from===x.from&&e.to===x.to&&e.result==='failed').at(-1);if(last&&!x.closedIds.includes(last.id))x.pendingId=last.id;}
 try{const range=networkRange(x.from,x.to);
 x.message=`Network ${x.network} | ${range.from} - ${range.to}`;j.message=x.message;await saveState(j,'network');
 currentSession=`dropnet_${Date.now()}_${j.index}`;const url=rangeNetworkUrl(x,range);await openNetworkRange(currentSession,url);
 let table=await checkNetworkPage(currentSession,x,range);
 // Recover a pending action in the same full-range result, without repeating a click.
 if(x.pendingId){const i=table.rows.findIndex(r=>genericRowId(r)===x.pendingId);if(i<0||!await isNetworkClosed(currentSession,i+1,table.rows[i]))throw Error('Previous close not confirmed for '+x.pendingId+'; verify manually before starting a new queue.');if(!x.closedIds.includes(x.pendingId)){x.closedIds.push(x.pendingId);x.completed++;logNetwork(j,x,x.pendingId,'closed','CLOSED verified on resume | '+networkRowDate(table.rows[i]));}x.pendingId=null;x.pendingDate=null;await saveState(j,'network');}
 const ids=table.rows.filter(r=>genericRowId(r)&&networkDateMatches(r,range)&&(!x.time||networkRowScope(r)===x.time)).map(genericRowId);
 if(ids.some(id=>!id)||new Set(ids).size!==ids.length)throw Error('Missing or duplicate capacity row ID; stopped.');
 for(const id of ids){if(pauseRequested||cancelRequested)break;table=await checkNetworkPage(currentSession,x,range);const idx=table.rows.findIndex(r=>genericRowId(r)===id);if(idx<0)throw Error('Capacity row missing: '+id);const row=table.rows[idx];const rowDate=networkRowDate(row);if(!networkDateMatches(row,range)||(x.time&&networkRowScope(row)!==x.time))throw Error('Row filters changed; stopped.');
 if(await isNetworkClosed(currentSession,idx+1,row)){if(x.pendingId===id)x.pendingId=null;if(!x.closedIds.includes(id)){x.closedIds.push(id);logNetwork(j,x,id,'already_closed','CLOSED confirmed | '+rowDate);await saveState(j,'network');}continue;}
 if(x.closedIds.includes(id))throw Error('Previously closed row is no longer confirmed: '+id);
 // Persist the pending ID before any click. Resume never retries an unconfirmed close automatically.
 if(x.pendingId)throw Error('Previous close not confirmed for '+x.pendingId+'; verify manually before starting a new queue.');
 x.pendingId=id;x.pendingDate=rowDate;x.message=`${rowDate} | ${id}`;j.message=x.message;await saveState(j,'network');
 let res=await closeNetworkRow(currentSession,idx+1,id);
 if(!res.ok&&!cancelRequested){ // Read-only reload to verify persisted status; never click a second time.
 try{await universal({id:'drop-close-capacity',workflow:[{type:'tab.navigate',session:currentSession,url,active:true,timeoutMs:60000}]});const verified=await checkNetworkPage(currentSession,x,range);const vi=verified.rows.findIndex(r=>genericRowId(r)===id);if(vi>=0&&await isNetworkClosed(currentSession,vi+1,verified.rows[vi]))res={ok:true,message:'CLOSED confirmed after reload.'};}catch(_){}
 }
 if(!res.ok){logNetwork(j,x,id,'failed',res.message+' | '+rowDate);throw Error(res.message+' | '+rowDate);}
 x.pendingId=null;x.pendingDate=null;x.completed++;x.closedIds.push(id);logNetwork(j,x,id,'closed',res.message+' | '+rowDate);await saveState(j,'network');
 }
 if(!ids.length)logNetwork(j,x,'','no_matching_rows','No matching capacity rows | '+range.from+' - '+range.to);await saveState(j,'network');
 if(!pauseRequested&&!cancelRequested){if(x.pendingId)throw Error('Pending close remains unconfirmed: '+x.pendingId);x.status='done';x.message='Network completed.';j.index++;await saveState(j,'network');}
 }catch(e){x.status='paused';x.message=String(e.message||e);j.message=x.message;pauseRequested=true;await saveState(j,'network');}finally{await closeSession(currentSession);currentSession='';}
 }
 j.state=cancelRequested?'cancelled':pauseRequested?'paused':'finished';if(j.state==='finished')j.message='تمام Networkها پردازش شدند.';await saveState(j,'network');
 }finally{processing=false;}
}

async function processPoint(){if(processing)return;processing=true;pauseRequested=false;cancelRequested=false;try{let j=await getState('point');if(!j||!['running','paused'].includes(j.state))return;j.state='running';await saveState(j,'point');while(j.index<j.items.length){if(cancelRequested){j.state='cancelled';j.message='صف لغو شد.';await saveState(j,'point');break}if(pauseRequested){j.state='paused';j.message='صف متوقف موقت است.';await saveState(j,'point');break}const x=j.items[j.index];x.status='running';x.message='در حال باز کردن ظرفیت Shipping Point…';await saveState(j,'point');currentSession=`droppoint_${Date.now()}_${j.index}`;const url=`https://drop-shipping.digikala.com/shipping-point-capacity/?id=&shipping_point_id=${encodeURIComponent(x.shippingPointId)}&time_scope_id=0&from_date=&to_date=&type=&is_active=&is_mid_mile=&per_page=1000&crud_tab_id=`;try{const ctx=await openSession(currentSession,url);let table=ctx.table||{rows:[]};let matching=(table.rows||[]).map((row,idx)=>({row,idx})).filter(({row})=>pointMatches(row,x));for(const c of matching){const id=genericRowId(c.row);if(!id||x.closedIds.includes(id))continue;if(pointCapacity(c.row)===0){x.closedIds.push(id);x.completed++;logPoint(j,x,id,'already_closed','Capacity از قبل صفر بود؛ از کلیک مجدد صرف‌نظر شد.')}}await saveState(j,'point');while(true){if(cancelRequested||pauseRequested)break;table=await tableNow(currentSession);matching=(table.rows||[]).map((row,idx)=>({row,idx})).filter(({row})=>pointMatches(row,x));const c=matching.find(({row})=>{const id=genericRowId(row);return id&&!x.closedIds.includes(id)&&pointCapacity(row)!==0});if(!c)break;const id=genericRowId(c.row),before=pointCapacity(c.row);x.message=`در حال بستن ${id} (${norm(c.row?.[2]||'')})`;j.message=x.message;await saveState(j,'point');const res=await closePointRow(currentSession,c.idx+1,id,before);if(res.ok){x.completed++;x.closedIds.push(id);logPoint(j,x,id,'closed',res.message);j.message=`${id} بسته شد.`;await saveState(j,'point')}else if(res.skip){logPoint(j,x,id,'skipped',res.message);x.closedIds.push(id);await saveState(j,'point')}else{logPoint(j,x,id,'failed',res.message);x.status='paused';x.message=res.message;j.state='paused';j.message=res.message;await saveState(j,'point');pauseRequested=true;break}}await closeSession(currentSession);currentSession='';if(pauseRequested||cancelRequested)continue;x.status='done';j.index++;j.message=`Shipping Point ${x.shippingPointId} تکمیل شد.`;await saveState(j,'point')}catch(e){await closeSession(currentSession);currentSession='';x.status='paused';x.message=String(e.message||e);j.state='paused';j.message=x.message;await saveState(j,'point');pauseRequested=true}}if(j.index>=j.items.length&&!cancelRequested&&!pauseRequested){j.state='finished';j.message='تمام Shipping Pointها پردازش شدند.';await saveState(j,'point')}}finally{processing=false}}
function processActive(){return activeMode==='point'?processPoint():processNetwork()}

$('networkFile').onchange=async()=>{try{const f=$('networkFile').files[0];if(!f)return;$('networkFileName').textContent=f.name;const rows=f.name.toLowerCase().endsWith('.csv')?csvRows(await f.text()):await XlsxReader.read(await f.arrayBuffer());importedNetwork=parseNetwork(rows);renderState(null)}catch(e){importedNetwork=[];$('networkFileName').textContent='خطا: '+e.message;renderState(null)}};
$('pointFile').onchange=async()=>{try{const f=$('pointFile').files[0];if(!f)return;$('pointFileName').textContent=f.name;const rows=f.name.toLowerCase().endsWith('.csv')?csvRows(await f.text()):await XlsxReader.read(await f.arrayBuffer());importedPoint=parsePoint(rows);renderState(null)}catch(e){importedPoint=[];$('pointFileName').textContent='خطا: '+e.message;renderState(null)}};
$('manualAdd').onclick=()=>{try{importedNetwork.push(makeNetworkItem($('network').value,$('from').value,$('to').value,$('time').value,'manual-'+(importedNetwork.length+1)));$('manualStatus').textContent='به صف اضافه شد';renderState(null)}catch(e){$('manualStatus').textContent=e.message}};
$('start').onclick=async()=>{try{if(processing||cleaning)return;const items=imported();if(!items.length)throw Error(activeMode==='point'?'ابتدا فایل Shipping Point را انتخاب کنید.':'ابتدا ورودی دستی یا Excel اضافه کنید.');const old=await getState();if(old&&['running','paused'].includes(old.state)&&!confirm('صف قبلی این بخش جایگزین شود؟'))return;if(!confirm(`عملیات Close برای ${items.length} مورد شروع شود؟`))return;const j={items:structuredClone(items),index:0,state:'running',log:[],started:new Date().toISOString(),message:'شروع صف'};await saveState(j);processActive()}catch(e){setStatus(e.message)}};
$('pause').onclick=async()=>{pauseRequested=true;const j=await getState();if(j){j.state='paused';j.message='درخواست توقف ثبت شد؛ پس از مرحله جاری متوقف می‌شود.';await saveState(j)}};
$('resume').onclick=async()=>{if(processing||cleaning)return;const j=await getState();if(!j||!['paused','running'].includes(j.state))return;j.state='running';j.message='در حال ادامه صف…';await saveState(j);pauseRequested=false;processActive()};
$('cancel').onclick=async()=>{const j=await getState();if(!j||!confirm('صف لغو شود؟'))return;cancelRequested=true;j.state='cancelled';j.message='صف لغو شد.';await saveState(j);if(currentSession)await closeSession(currentSession);currentSession=''};
// The two cleanup actions are independent; neither sends Close requests.
function terminalItem(x){return ['done','finished','cancelled'].includes(x.status)}
function pendingItems(j){return (j?.items||[]).filter((x,i)=>i>=Number(j?.index||0)&&!terminalItem(x))}
function preservePendingNetworkIds(j){
  for(const x of pendingItems(j)){
    if(x.pendingId)continue;
    const last=(j.log||[]).filter(e=>e.network===x.network&&e.from===x.from&&e.to===x.to&&e.result==='failed').at(-1);
    if(last?.id&&!(x.closedIds||[]).includes(last.id))x.pendingId=last.id;
  }
}
function replaceImported(mode,items){if(mode==='point')importedPoint=items;else importedNetwork=items}
function resetQueueInput(mode){
  const file=$(mode==='point'?'pointFile':'networkFile');file.value='';
  $(mode==='point'?'pointFileName':'networkFileName').textContent='فایلی انتخاب نشده است';
  if(mode==='network')$('manualStatus').textContent='';
}
let cleaning=false;
async function cleanup(mode,kind){
  if(processing||cleaning)return alert('ابتدا صف را متوقف کنید و تا پایان مرحله جاری صبر کنید.');
  cleaning=true;
  try{
    const j=await getState(mode);
    if(processing||j?.state==='running')return alert('ابتدا صف را متوقف کنید و تا پایان مرحله جاری صبر کنید.');
    if(!confirm(kind==='queue'?'تمام موارد در انتظار این بخش پاک شوند؟ سوابق اجرا حفظ می‌شوند.':'سوابق اجرا و گزارش CSV این بخش پاک شوند؟ صف انتظار حفظ می‌شود.'))return;
    if(j&&mode==='network')preservePendingNetworkIds(j);
    if(kind==='queue'){
      if(pendingItems(j).some(x=>x.pendingId))return alert('یک Close تأیید نشده وجود دارد. ابتدا وضعیت آن را بررسی و با ادامه صف تأیید کنید.');
      if(j){
        const retained=(j.items||[]).filter((x,i)=>i<Number(j.index||0)||terminalItem(x)||(x.closedIds||[]).length||Number(x.completed||0)>0);
        j.items=retained.map(x=>terminalItem(x)?x:{...x,status:'cancelled',message:'باقی‌مانده صف پاک شد؛ نتیجه اجراهای قبلی حفظ شد.'});
        j.index=j.items.length;j.state='finished';j.message='صف انتظار پاک شد؛ سوابق اجرا حفظ شدند.';
        await saveState(j,mode);
      }
      replaceImported(mode,[]);resetQueueInput(mode);
      if(mode===activeMode)renderState(j);
    }else{
      if(!j){if(mode===activeMode)setStatus('سابقه‌ای برای پاک کردن وجود ندارد.');return;}
      const remaining=pendingItems(j);
      const draft=(mode==='point'?importedPoint:importedNetwork).filter(x=>!terminalItem(x));
      replaceImported(mode,draft);
      j.items=remaining;j.index=0;j.log=[];j.state=remaining.length?'paused':'finished';
      j.message='سوابق اجرا پاک شدند؛ صف انتظار حفظ شد.';
      // Keep closedIds and pendingId in unfinished tasks for safe resumption.
      await saveState(j,mode);
      if(mode===activeMode)renderState(j);
    }
  }catch(e){setStatus(String(e.message||e))}finally{cleaning=false}
}
$('clear').onclick=()=>cleanup(activeMode,'queue');
$('clearHistory').onclick=()=>cleanup(activeMode,'history');

async function switchMode(mode){if(processing){alert('در زمان اجرای عملیات نمی‌توان نوع عملیات را تغییر داد.');return}activeMode=mode;document.querySelectorAll('.mode-tab').forEach(x=>x.classList.toggle('active',x.dataset.mode===mode));$('networkMode').classList.toggle('active',mode==='network');$('pointMode').classList.toggle('active',mode==='point');$('networkTemplate').style.display=mode==='network'?'inline-flex':'none';$('pointTemplate').style.display=mode==='point'?'inline-flex':'none';$('activeModeLabel').textContent=mode==='point'?'Shipping Point':'Shipping Network';$('queueHint').textContent=mode==='point'?'فیلترها بر اساس Point ID، Type، Date و Time Scope اعمال می‌شوند.':'آخرین وضعیت صف به‌صورت خودکار ذخیره می‌شود.';const j=await getState(mode);renderState(j)}
document.querySelectorAll('.mode-tab').forEach(btn=>btn.addEventListener('click',()=>switchMode(btn.dataset.mode)));
document.querySelectorAll('.tab[data-tab]').forEach(btn=>btn.addEventListener('click',()=>{document.querySelectorAll('.tab[data-tab]').forEach(x=>x.classList.toggle('active',x===btn));$('manualPane').classList.toggle('active',btn.dataset.tab==='manual');$('excelPane').classList.toggle('active',btn.dataset.tab==='excel')}));
function applyTheme(theme){document.documentElement.dataset.theme=theme==='dark'?'dark':'light'}
window.addEventListener('message',e=>{if(e.data?.type==='DIGIEXPRESS_THEME')applyTheme(e.data.theme)});try{parent.postMessage({type:'DIGIEXPRESS_THEME_REQUEST'},'*')}catch(_){}
(async()=>{const n=await getState('network');if(n?.state==='running'){n.state='paused';n.message='Previous run interrupted; verify last action before resuming.';await saveState(n,'network');}if(n?.items?.length)importedNetwork=pendingItems(n).map(x=>({...x}));const p=await getState('point');if(p?.state==='running'){p.state='paused';p.message='Previous run interrupted; verify last action before resuming.';await saveState(p,'point');}if(p?.items?.length)importedPoint=pendingItems(p).map(x=>({...x}));await switchMode('network')})().catch(e=>setStatus(e.message));

$('report').onclick=async()=>{try{const j=await getState();if(!j)throw Error('No report available');const point=activeMode==='point';const keys=point?['shippingPointId','date','timeScope','types','sourceRow','id','result','time','message']:['network','from','to','scope','sourceRow','id','result','time','message'];const rows=[keys,...(j.log||[]).map(e=>keys.map(k=>e[k]??''))];const csv=rows.map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');const u=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=u;a.download=`close-cap-${activeMode}-report.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(u),3000);}catch(e){setStatus(e.message)}};
