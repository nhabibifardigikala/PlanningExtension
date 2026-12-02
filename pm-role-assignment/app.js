import {readSheet,locate,names} from './excel.js';
const $=id=>document.getElementById(id);
const URL_PM='https://pm.digiexpress.ir/page/PurchaseRequest/BasicData/Requesters.php';
const norm=s=>String(s??'').replace(/[\uFEFF\u200c\u200e\u200f\u202a-\u202e]/g,' ').replace(/ي/g,'ی').replace(/ك/g,'ک').replace(/\s+/g,' ').trim();
let rows=[],reports=[],busy=false,stop=false,session='',sequence=0;const rowCells=new Map();const pending=new Map();
const theme=new URLSearchParams(location.search).get('theme');if(theme==='light'||theme==='dark')document.documentElement.dataset.theme=theme;
window.addEventListener('message',event=>{if(event.source!==window||event.origin!==location.origin)return;const d=event.data||{};if(d.type==='DIGIEXPRESS_THEME'&&['light','dark'].includes(d.theme))document.documentElement.dataset.theme=d.theme;if(d.type==='DIGIEXPRESS_PLATFORM_RESULT'&&pending.has(d.requestId)){const p=pending.get(d.requestId);pending.delete(d.requestId);clearTimeout(p.timer);d.ok?p.resolve(d.result):p.reject(new Error(d.error||'Stable Host bridge failed'));}});
function bridge(method,args){return new Promise((resolve,reject)=>{const id='pmra_'+Date.now()+'_'+(++sequence);const timer=setTimeout(()=>{pending.delete(id);reject(new Error('Host bridge timeout'));},120000);pending.set(id,{resolve,reject,timer});window.postMessage({type:'DIGIEXPRESS_PLATFORM_CALL',requestId:id,method,args},location.origin);});}
async function hostMessage(message){const r=await bridge('runtime.sendMessage',{message});if(r?.ok===false)throw new Error(r.error||'Stable Host error');return r;}
async function hostCall(method,args={}){const r=await bridge('platform.call',{method,args});if(r?.ok===false)throw new Error(r.error||'Stable Host error');return r?.result??r;}
async function workflow(steps){const result=await hostMessage({type:'RUN_UNIVERSAL_WORKFLOW',op:'pm-role-assignment',definition:{id:'pm-role-assignment',engineMode:'universal',workflow:steps},inputs:{},runId:'pmra-'+Date.now()+'-'+(++sequence)});return result.result||{};}
async function dom(op,selector='',opts={}){const command={op,...(selector?{selector}:{}),...opts};const r=await workflow([{type:'dom',session,command,storeAs:'result.value'}]);return r.value;}
const nap=ms=>new Promise(r=>setTimeout(r,ms));
const compareVersions=(a,b)=>{const aa=String(a).split('.').map(Number),bb=b.split('.').map(Number);for(let i=0;i<3;i++){if((aa[i]||0)!==(bb[i]||0))return (aa[i]||0)-(bb[i]||0)}return 0;};
function log(text){const e=$('log');if(e.textContent==='هنوز اجرایی انجام نشده است.')e.textContent='';e.textContent+=text+'\n';e.scrollTop=e.scrollHeight;}
function banner(text,bad=false){$('summary').textContent=text;$('summary').className='banner '+(bad?'error':'ok');}
function update(){const done=reports.length;$('done').textContent=done;$('success').textContent=reports.filter(x=>x.status==='ثبت تایید شد').length;$('errors').textContent=reports.filter(x=>!['ثبت تایید شد','از قبل موجود','نیازمند بررسی'].includes(x.status)).length;$('total').textContent=rows.length;$('progress').value=rows.length?done/rows.length*100:0;}
function setRowState(row,state,detail=''){const cells=rowCells.get(row.line);if(!cells)return;const [statusCell,detailCell]=cells;statusCell.replaceChildren();const badge=document.createElement('span');badge.className='state-pill state-'+state;badge.textContent=state==='running'?'In Progress':state==='done'?'Done':state==='review'?'Review':'Pending'===state?'Pending':'Error';statusCell.append(badge);detailCell.textContent=detail;}
function report(row,status,detail){setRowState(row,['ثبت تایید شد','از قبل موجود'].includes(status)?'done':status==='نیازمند بررسی'?'review':'error',detail);reports.push({...row,status,detail});log(`ردیف ${row.line}: ${status} ـ ${detail}`);update();}
$('open').onclick=async()=>{try{await hostCall('tabs.open',{url:URL_PM,active:true});}catch(e){banner(e.message,true);}};
$('file').onchange=async()=>{rows=[];reports=[];rowCells.clear();$('preview').replaceChildren();try{const file=$('file').files?.[0];if(!file)throw new Error('فایل انتخاب نشده');const matrix=await readSheet(file);const header=locate(matrix);if(!header)throw new Error('چهار ستون مورد انتظار در ۳۰ ردیف اول پیدا نشد.');rows=matrix.slice(header.header+1).map((r,i)=>({line:header.header+i+2,values:header.idx.map(j=>String(r[j]??'').trim())})).filter(r=>r.values.some(Boolean));$('loaded').textContent=`${rows.length} ردیف از ${file.name} آماده شد.`;for(const r of rows){const tr=document.createElement('tr');for(const val of [r.line,...r.values]){const td=document.createElement('td');td.textContent=String(val);tr.append(td)}const st=document.createElement('td'),desc=document.createElement('td');tr.append(st,desc);rowCells.set(r.line,[st,desc]);setRowState(r,'pending');$('preview').append(tr)}if(!rows.length)throw new Error('داده‌ای برای ثبت در فایل پیدا نشد');}catch(e){$('loaded').textContent='خطای فایل: '+e.message;rows=[];}update();};
$('stop').onclick=()=>{stop=true;$('stop').disabled=true;log('درخواست توقف ثبت شد؛ عملیات پس از ردیف جاری متوقف می‌شود.');};
function lock(v){busy=v;$('start').disabled=v;$('file').disabled=v;$('stop').disabled=!v;}
async function openSession(){session='pmra_'+Date.now()+'_'+Math.floor(Math.random()*10000);await workflow([{type:'tab.open',session,url:URL_PM,active:false,timeoutMs:30000}]);await until(async()=>await dom('exists','#addBtn'),30000,'صفحه PM آماده نشد. لطفاً ابتدا در پنل وارد حساب شوید.');}
async function closeSession(){if(!session)return;try{await workflow([{type:'tab.close',session}])}catch(_){/* may be closed by the user */}session='';}
async function recover(){await workflow([{type:'tab.navigate',session,url:URL_PM,active:false,timeoutMs:30000}]);await until(async()=>await dom('exists','#addBtn'),30000,'بازگشت به صفحه درخواست‌کنندگان ناموفق بود.');}
async function until(fn,ms,msg,interval=350){const end=Date.now()+ms;while(Date.now()<end){try{const x=await fn();if(x)return x}catch(_){/* navigation/async Select2 */}await nap(interval)}throw new Error(msg);}
async function readTable(){const count=Number(await dom('count','table'))||0;for(let i=0;i<Math.min(count,12);i++){const r=await dom('table','table',{index:i});const keys=(r?.headers||[]).map(norm),idx=names.map(n=>keys.indexOf(norm(n)));if(idx.every(x=>x>=0))return (r.rows||[]).map(row=>idx.map(j=>norm(row[j])));}throw new Error('جدول درخواست‌کنندگان با چهار ستون اصلی پیدا نشد.');}
async function selectExact(value,index){
 const base='.modal.show .select2-selection,.modal.in .select2-selection,[role="dialog"] .select2-selection';
 let selector=base;let count=Number(await dom('count',selector))||0;
 if(count!==4){selector='.select2-selection';count=Number(await dom('count',selector))||0;}
 if(count!==4)throw new Error(`چهار فیلد Select2 قابل شناسایی نیست (یافت‌شده: ${count}).`);
 // The source extension dispatches mousedown, then falls back to click.
 // In particular, the dependent category list must be reopened after type selection.
 await nap(350);
 await dom('mouseDown',selector,{index});
 let opened=await until(async()=>await dom('exists','.select2-container--open .select2-results'),2400,'OPEN_RETRY').catch(()=>false);
 if(!opened){await dom('click',selector,{index});await until(async()=>await dom('exists','.select2-container--open .select2-results'),9000,'فهرست انتخاب Select2 باز نشد.');}
 const options='.select2-container--open .select2-results__option:not(.select2-results__message):not([aria-disabled="true"])';
 const search='.select2-container--open .select2-search__field';
 if(await dom('exists',search)){
   // Select2 remote/AJAX query listeners may need both input and keyboard events.
   await dom('type',search,{value});
   await dom('press',search,{key:'End',code:'End'});
 }
 let matched=[];let samples=[];
 try{
   await until(async()=>{
     const n=Number(await dom('count',options))||0;matched=[];samples=[];
     for(let i=0;i<Math.min(n,160);i++){
       const t=norm(await dom('text',options,{index:i}));
       if(t&&samples.length<8)samples.push(t.slice(0,90));
       if(t===norm(value))matched.push(i);
     }
     return matched.length>0;
   },20000,`گزینه دقیق «${value}» در پنل پیدا نشد.`,500);
 }catch(err){throw new Error(`${err.message} | فیلد: ${names[index]} | گزینه‌های قابل مشاهده: ${samples.join(' / ')||'هیچ گزینه‌ای دریافت نشد'}`);}
 if(matched.length!==1)throw new Error(`گزینه «${value}» تکراری است؛ انتخاب انجام نشد.`);
 await dom('mouseUp',options,{index:matched[0]});
 let confirmed=await until(async()=>{
   const text=await dom('text','.select2-selection__rendered',{index});
   return norm(text).replace(/^×\s*/,'')===norm(value);
 },2200,'SELECT_RETRY').catch(()=>false);
 if(!confirmed){
   // Select2 can require a click following the mouseup event.
   if(await dom('exists','.select2-container--open .select2-results'))await dom('click',options,{index:matched[0]});
   await until(async()=>{const text=await dom('text','.select2-selection__rendered',{index});return norm(text).replace(/^×\s*/,'')===norm(value)},9000,`فیلد ${names[index]} پس از انتخاب تأیید نشد.`);
 }
 await nap(500);
}
async function saveRow(values){
 await dom('click','#addBtn');await until(async()=>{const n=Number(await dom('count','.select2-selection'))||0;return n===4;},9000,'فرم انتخاب درخواست‌کننده باز نشد.');
 for(let i=0;i<4;i++)await selectExact(values[i],i);
 const selector='.modal.show button[type="submit"].btn.btn-success,.modal.in button[type="submit"].btn.btn-success,[role="dialog"] button[type="submit"].btn.btn-success';
 let save=selector;let n=Number(await dom('count',save))||0;
 if(n!==1){save='button[type="submit"].btn.btn-success';n=Number(await dom('count',save))||0;}
 if(n!==1)throw new Error('دکمه ذخیره یکتا پیدا نشد.');
 if(norm(await dom('text',save))!=='ذخیره')throw new Error('عنوان دکمه ذخیره متفاوت است؛ کلیک انجام نشد.');
 // A completed Save click means the request was submitted; row position in the
 // DataTable is not a reliable signal of success (sorting, paging, async redraw).
 await dom('click',save);
 return true;
}
function matchesRow(tableRow,values){return Array.isArray(tableRow)&&tableRow.length===4&&tableRow.every((x,i)=>norm(x)===norm(values[i]));}
async function confirmInVisibleTable(values,timeoutMs=18000){
 const deadline=Date.now()+timeoutMs;
 while(Date.now()<deadline){
   try{
     const visible=await readTable();
     if(visible.some(r=>matchesRow(r,values)))return true;
   }catch(_){/* redraw or temporarily unavailable table */}
   await nap(800);
 }
 return false;
}
$('start').onclick=async()=>{if(busy||!rows.length){banner('ابتدا فایل معتبر بارگذاری کنید.',true);return;}
 stop=false;reports=[];for(const r of rows)setRowState(r,'pending');update();$('log').textContent='';lock(true);let fatal=false;
 try{const origin='https://pm.digiexpress.ir/*';const grant=await hostCall('permissions.request',{origins:[origin]});if(grant?.value!==true&&grant!==true){const has=await hostCall('permissions.contains',{origins:[origin]});if(has?.value!==true&&has!==true)throw new Error('مجوز دسترسی به پنل PM داده نشده است.');}const p=await hostCall('platform.info');if(!p?.hostVersion)throw new Error('Stable Host در دسترس نیست.');if(compareVersions(p.hostVersion,'13.0.26')<0)throw new Error('برای انتخاب صحیح Select2، Host 13.0.26 لازم است؛ عملیات آغاز نشد.');await openSession();log('صفحه درخواست‌کنندگان آماده شد.');
 for(const row of rows){if(stop)break;setRowState(row,'running','در حال بررسی در پنل PM…');log(`در حال بررسی ردیف ${row.line}…`);
 if(row.values.some(x=>!x)){report(row,'رد شد','یکی از چهار فیلد خالی است.');continue;}
 try{const before=await readTable();const match=before.some(r=>r.every((x,i)=>x===norm(row.values[i])));if(match){report(row,'از قبل موجود','چهار مقدار در جدول فعلی تطبیق دارد.');continue;}
 let submitted=false;
 try{
   await saveRow(row.values);
   submitted=true;
   if(await confirmInVisibleTable(row.values)){
     report(row,'ثبت تایید شد','رکورد با چهار ستون مطابق Excel در جدول پیدا شد.');
   }else{
     report(row,'نیازمند بررسی','فرمان ذخیره ارسال شد ولی رکورد در صفحه فعلی جدول قابل تأیید نبود (مرتب‌سازی/صفحه‌بندی/تأخیر). ممکن است ثبت شده باشد؛ ثبت مجدد خودکار ممنوع است.');
   }
 }catch(e){
   const uncertain=submitted||/navigation|Host bridge timeout/i.test(e.message);
   report(row,uncertain?'نیازمند بررسی':'خطا',e.message+(uncertain?'؛ وضعیت ثبت نامشخص است و ثبت مجدد خودکار ممنوع است.':''));
 }
 await recover();
 }catch(e){if(!reports.some(r=>r.line===row.line))report(row,'خطا',e.message);try{await recover()}catch(recovery){fatal=true;log('بازیابی صفحه ناموفق: '+recovery.message);break;}}
 }
 }catch(e){fatal=true;banner(e.message,true);log('توقف: '+e.message)}finally{await closeSession();lock(false);update();const remaining=rows.length-reports.length;banner(`تأیید: ${reports.filter(x=>x.status==='ثبت تایید شد').length} | موجود: ${reports.filter(x=>x.status==='از قبل موجود').length} | بررسی: ${reports.filter(x=>x.status==='نیازمند بررسی').length} | خطا: ${reports.filter(x=>!['ثبت تایید شد','از قبل موجود','نیازمند بررسی'].includes(x.status)).length} | باقی‌مانده: ${remaining}`,fatal);}
};
$('export').onclick=()=>{const q=v=>'"'+String(v??'').replace(/"/g,'""')+'"';const csv=[['ردیف',...names,'وضعیت','شرح'],...reports.map(r=>[r.line,...r.values,r.status,r.detail])].map(r=>r.map(q).join(',')).join('\r\n');const blob=new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='pm_role_assignment_report.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
(async()=>{try{const h=await hostCall('platform.info');$('host').textContent='Stable Host '+h.hostVersion;}catch(e){$('host').textContent='Host unavailable';banner('Stable Host Bridge در دسترس نیست: '+e.message,true);$('start').disabled=true;}})();
