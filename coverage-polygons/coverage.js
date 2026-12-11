const DATASETS={
  delivery:{label:'Delivery',url:'sheet:Delivery Polygons'},
  pickup:{label:'Pickup',url:'sheet:Pick-up Polygons'}
};
const PICKUP_STATUS_SOURCE={spreadsheetId:'1Lmi-6SgJdC2O91KDeqrobPHq_jIKvdDSlZ3_NLgFVJg',sheetName:'Pickup Capacity'};
let currentService='delivery';
const myMapsSelected=new Set();
let myMapsSeq=0;
let rows=[],shown=[],pointHits=[],searchedPoint=null,sortKey='name',sortDir=1;
const $=s=>document.querySelector(s), esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const map=L.map('map',{zoomControl:true,preferCanvas:true}).setView([32,51],6), polygons=L.featureGroup().addTo(map), points=L.layerGroup().addTo(map);
const polygonCanvas=L.canvas({padding:0.35});
let drawEpoch=0,loadEpoch=0;

const TILE_TIMEOUT_MS=15000;
const tilePending=new Map();
let tileSeq=0;
window.addEventListener('message',event=>{
  if(event.source!==parent)return;
  const data=event.data||{};
  if(data.type!=='DIGIEXPRESS_RESOURCE_RESULT')return;
  const p=tilePending.get(String(data.requestId||''));
  if(!p)return;
  tilePending.delete(String(data.requestId||''));
  clearTimeout(p.timer);
  if(data.ok&&data.dataUrl)p.resolve(data.dataUrl); else p.reject(new Error(data.error||'Tile request failed'));
});
function requestTileFromHost(url){
  return new Promise((resolve,reject)=>{
    const requestId='tile-'+Date.now()+'-'+(++tileSeq);
    const timer=setTimeout(()=>{tilePending.delete(requestId);reject(new Error('Tile bridge timeout'));},TILE_TIMEOUT_MS);
    tilePending.set(requestId,{resolve,reject,timer});
    parent.postMessage({type:'DIGIEXPRESS_FETCH_RESOURCE',requestId,url},'*');
  });
}
const DigiexpressTileLayer=L.TileLayer.extend({
  createTile(coords,done){
    const tile=document.createElement('img');
    tile.alt=''; tile.setAttribute('role','presentation');
    const url=this.getTileUrl(coords);
    requestTileFromHost(url).then(dataUrl=>{tile.onload=()=>done(null,tile);tile.onerror=()=>done(new Error('Tile decode failed'),tile);tile.src=dataUrl;}).catch(err=>done(err,tile));
    return tile;
  }
});
const baseTiles=new DigiexpressTileLayer('https://osm.digiexpress.ir/tile/{z}/{x}/{y}.png',{maxZoom:19,keepBuffer:2,updateWhenIdle:true});
baseTiles.addTo(map);
baseTiles.on('tileerror',e=>console.warn('OSM tile bridge failed',e?.error||e));

let lastFitBounds=null;
let mapRefreshTimer=null;
function refreshMapSize(refit=false){
  if(mapRefreshTimer) clearTimeout(mapRefreshTimer);
  mapRefreshTimer=setTimeout(()=>{
    try{
      map.invalidateSize({pan:false,animate:false});
      if(refit&&lastFitBounds&&lastFitBounds.isValid()) map.fitBounds(lastFitBounds,{padding:[12,12],animate:false});
    }catch(e){console.warn('Coverage map resize refresh failed',e)}
  },30);
}
function armMapVisibilityRefresh(){
  const host=document.querySelector('.map-wrap')||document.getElementById('map');
  if(window.ResizeObserver&&host){
    const ro=new ResizeObserver(()=>refreshMapSize(false));
    ro.observe(host);
  }
  window.addEventListener('resize',()=>refreshMapSize(false));
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshMapSize(true)});
  window.addEventListener('focus',()=>refreshMapSize(false));
  [0,100,300,700,1400,2500].forEach(ms=>setTimeout(()=>refreshMapSize(ms>=300),ms));
}

function statusKey(v){return String(v??'').replace(/ي/g,'ی').replace(/ك/g,'ک').replace(/[\u200c\u200d\u200e\u200f\u202a-\u202e]/g,' ').replace(/\s+/g,' ').trim().toLowerCase()}
function headerIndex(headers,names){const h=(headers||[]).map(statusKey);for(const name of names){const key=statusKey(name),i=h.indexOf(key);if(i>=0)return i}return -1}
async function markInactivePickupPolygons(list){
  const legend=document.getElementById('inactivePickupLegend');if(legend)legend.style.display='none';
  if(currentService!=='pickup'||!Array.isArray(list)||!list.length)return {count:0,error:''};
  if(!globalThis.DigiExpressPlatform?.call)return {count:0,error:'Stable Host Sheets bridge is unavailable.'};
  try{
    const table=await DigiExpressPlatform.call('sheets.readRows',{spreadsheetId:PICKUP_STATUS_SOURCE.spreadsheetId,sheetName:PICKUP_STATUS_SOURCE.sheetName,limit:100000});
    const headers=table?.headers||[],data=table?.rows||[];
    const activeI=headerIndex(headers,['Active']),idI=headerIndex(headers,['Coverage Polygon ID','Coverage Polygon Id','Polygon ID']),nameI=headerIndex(headers,['Coverage Polygon','Coverage Polygon Name','Polygon']),dateI=headerIndex(headers,['Creation Date','Created At','Date']);
    if(activeI<0||(idI<0&&nameI<0))throw new Error(`Pickup Capacity status columns were not found. Headers: ${headers.join(' | ')}`);
    const latestById=new Map(),latestByName=new Map();
    const dateRank=v=>{const digits=String(v??'').replace(/\D/g,'');return digits?Number(digits):0};
    const remember=(map,key,state,rank,rowIndex)=>{if(!key)return;const prev=map.get(key);if(!prev||rank>prev.rank||(rank===prev.rank&&rowIndex>prev.rowIndex))map.set(key,{inactive:state,rank,rowIndex})};
    data.forEach((row,rowIndex)=>{const active=statusKey(row?.[activeI]),inactive=active==='0'||active==='false'||active==='no'||active==='inactive';const id=idI>=0?String(row?.[idI]??'').trim():'';const name=nameI>=0?statusKey(row?.[nameI]):'';const rank=dateI>=0?dateRank(row?.[dateI]):0;remember(latestById,id,inactive,rank,rowIndex);remember(latestByName,name,inactive,rank,rowIndex)});
    let count=0;for(const r of list){const ids=[r?.stateId,r?.dcId].map(v=>String(v??'').trim()).filter(Boolean);let inactive=false;for(const id of ids){const status=latestById.get(id);if(status){inactive=!!status.inactive;break}}if(!ids.some(id=>latestById.has(id))){const status=latestByName.get(statusKey(r?.name));inactive=!!status?.inactive}r.inactivePickup=inactive;if(inactive)count++}
    if(legend)legend.style.display=count?'':'none';return {count,error:''};
  }catch(error){for(const r of list)r.inactivePickup=false;return {count:0,error:String(error?.message||error)}}
}
function natureLabel(n){return ({1:'Normal',2:'Medium',3:'Large',4:'Barbari',5:'Business',6:'Fast',7:'SuperMarket',8:'Post'})[Number(n)]||String(n??'-')}
function polyColor(n){return ({1:'#1976d2',2:'#16a34a',3:'#7c3aed',4:'#2563eb',5:'#d946ef',6:'#0891b2',7:'#0f766e'})[Number(n)]||'#64748b'}
function cleanSubmit(v){return String(v||'').replace(/^EXPRESS\s+/i,'').trim()||'-'}
function makeFilter(host, values, cls){host.innerHTML=values.map(v=>`<label class="filter-chip"><input type="checkbox" class="${cls}" value="${esc(v)}"><span>${esc(v)}</span></label>`).join('');host.querySelectorAll('input').forEach(x=>x.addEventListener('change',applyFilters))}
function selected(cls){return [...document.querySelectorAll('.'+cls+':checked')].map(x=>x.value)}
function pass(r){const ts=selected('f-type'),ds=selected('f-district');if(!ts.includes(natureLabel(r.natureId)))return false;if(ds.length&&!ds.some(x=>String(r.district||'').startsWith(x)))return false;return true}
function cancelPolygonDraw(){drawEpoch++;}
function draw(list,fit=false,onComplete){
  const token=++drawEpoch;
  const service=currentService;
  polygons.clearLayers();
  // Canvas avoids thousands of individual SVG DOM nodes. Chunk construction across
  // frames so filters and the list stay responsive even for complex polygons.
  let rowIndex=0,ringIndex=0;
  let bounds=null;
  const step=()=>{
    if(token!==drawEpoch)return;
    let count=0;
    while(rowIndex<list.length&&count<90){
      const r=list[rowIndex],parts=r.coordinates||[];
      if(ringIndex>=parts.length){rowIndex++;ringIndex=0;continue}
      const part=parts[ringIndex++];
      if(!Array.isArray(part)||part.length<3)continue;
      const inactive=service==='pickup'&&r.inactivePickup;
      const poly=L.polygon(part,{renderer:polygonCanvas,color:inactive?'#dc2626':polyColor(r.natureId),weight:inactive?3:2,fillOpacity:inactive?.28:.22});
      poly.bindPopup(`<b>${esc(r.name)}</b><br>ID: ${esc(r.dcId||r.stateId||'-')}<br>IATA: ${esc(r.iata||'-')}`);
      polygons.addLayer(poly);
      if(fit){const b=poly.getBounds();if(b.isValid())bounds?bounds.extend(b):bounds=b;}
      count++;
    }
    if(rowIndex<list.length){requestAnimationFrame(step);return}
    if(token!==drawEpoch)return;
    if(fit&&bounds&&bounds.isValid()){
      lastFitBounds=bounds;
      map.invalidateSize({pan:false,animate:false});
      map.fitBounds(bounds,{padding:[12,12],animate:false});
    }
    if(typeof onComplete==='function')onComplete();
  };
  requestAnimationFrame(step);
}

function csvEscape(v){const s=String(v??'');return /[",\r\n]/.test(s)?`"${s.replace(/"/g,'""')}"`:s}
function fmtCoord(n){const x=Number(n);if(!Number.isFinite(x))return'';return String(Number(x.toFixed(10)))}
function ringToWkt(ring){const pts=(ring||[]).filter(p=>Array.isArray(p)&&p.length>=2&&Number.isFinite(Number(p[0]))&&Number.isFinite(Number(p[1]))).map(p=>[Number(p[0]),Number(p[1])]);if(pts.length<3)return'';const first=pts[0],last=pts[pts.length-1];if(first[0]!==last[0]||first[1]!==last[1])pts.push([...first]);return pts.map(([lat,lon])=>`${fmtCoord(lon)} ${fmtCoord(lat)}`).join(', ')}
function polygonWkt(r){const parts=(r.coordinates||[]).map(ringToWkt).filter(Boolean);if(!parts.length)return'';if(parts.length===1)return `POLYGON ((${parts[0]}))`;return `MULTIPOLYGON (${parts.map(p=>`((${p}))`).join(', ')})`}
function safeCsvName(v){return String(v||'polygon').replace(/[\/:*?"<>|]+/g,' ').replace(/\s+/g,' ').trim().slice(0,120)||'polygon'}
function exportPolygonCsv(r){const wkt=polygonWkt(r);if(!wkt){$('#datasetStatus').textContent=`${r.name||'Polygon'}: no valid coordinates to export.`;$('#datasetStatus').className='status error';return}const csv=['WKT,name,description',[csvEscape(wkt),csvEscape(r.name||''),''].join(',')].join('\r\n')+'\r\n';const blob=new Blob([csv],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`${safeCsvName(r.name)}.csv`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);$('#datasetStatus').textContent=`Exported ${r.name||'polygon'} as CSV.`;$('#datasetStatus').className='status ok'}
// My Maps has no supported automatic layer-creation endpoint. Export a combined KML
// and one KML per selected polygon, so each can be imported into its own named layer.
function kmlXml(v){return String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[ch]));}
function kmlRing(part){
  const pts=(part||[]).filter(p=>Array.isArray(p)&&p.length>=2&&Number.isFinite(Number(p[0]))&&Number.isFinite(Number(p[1]))&&Math.abs(Number(p[0]))<=90&&Math.abs(Number(p[1]))<=180)
    .map(p=>[Number(p[0]),Number(p[1])]);
  if(pts.length<3)return '';
  const a=pts[0],b=pts[pts.length-1];if(a[0]!==b[0]||a[1]!==b[1])pts.push(a);
  return pts.map(([lat,lon])=>`${fmtCoord(lon)},${fmtCoord(lat)},0`).join(' ');
}
function polygonKmlPlacemark(r){
  const pieces=(r.coordinates||[]).map(kmlRing).filter(Boolean);
  if(!pieces.length)return '';
  const geometries=pieces.map(x=>`<Polygon><outerBoundaryIs><LinearRing><coordinates>${x}</coordinates></LinearRing></outerBoundaryIs></Polygon>`).join('');
  return `<Placemark><name>${kmlXml(r.name||'Polygon')}</name><description>${kmlXml('ID: '+(r.dcId||r.stateId||''))}</description>${pieces.length>1?`<MultiGeometry>${geometries}</MultiGeometry>`:geometries}</Placemark>`;
}
function kmlDocument(name,body){return `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${kmlXml(name)}</name>${body}</Document></kml>`;}
// Standalone uncompressed ZIP writer; avoids remote JS dependencies / extension CSP.
const MYMAPS_CRC_TABLE=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?(0xedb88320^(c>>>1)):(c>>>1);t[n]=c>>>0;}return t})();
function myMapsCrc(bytes){let v=0xffffffff;for(const b of bytes)v=MYMAPS_CRC_TABLE[(v^b)&255]^(v>>>8);return(v^0xffffffff)>>>0;}
function createMyMapsZip(entries){
  const enc=new TextEncoder(),chunks=[],central=[];let offset=0;
  const u16=(dv,o,n)=>dv.setUint16(o,n,true),u32=(dv,o,n)=>dv.setUint32(o,n>>>0,true);
  entries.forEach(([name,text])=>{
    const fname=enc.encode(name),payload=enc.encode(text),crc=myMapsCrc(payload);
    const local=new Uint8Array(30+fname.length),d=new DataView(local.buffer);
    u32(d,0,0x04034b50);u16(d,4,20);u16(d,6,0x0800);u16(d,8,0);u32(d,14,crc);u32(d,18,payload.length);u32(d,22,payload.length);u16(d,26,fname.length);local.set(fname,30);
    chunks.push(local,payload);
    const c=new Uint8Array(46+fname.length),v=new DataView(c.buffer);
    u32(v,0,0x02014b50);u16(v,4,20);u16(v,6,20);u16(v,8,0x0800);u16(v,10,0);u32(v,16,crc);u32(v,20,payload.length);u32(v,24,payload.length);u16(v,28,fname.length);u32(v,42,offset);c.set(fname,46);central.push(c);
    offset+=local.length+payload.length;
  });
  if(offset>0xffffffff)throw Error('Export exceeds ZIP limit');
  const centralSize=central.reduce((n,c)=>n+c.length,0),end=new Uint8Array(22),v=new DataView(end.buffer);
  u32(v,0,0x06054b50);u16(v,8,entries.length);u16(v,10,entries.length);u32(v,12,centralSize);u32(v,16,offset);
  return new Blob([...chunks,...central,end],{type:'application/zip'});
}
function triggerMyMapsDownload(blob,filename){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
function exportSelectionToMyMaps(){
  const status=$('#mymapsStatus');const chosen=rows.filter(r=>myMapsSelected.has(polygonSelectionId(r)));
  if(!chosen.length){status.textContent='Select polygons first.';status.className='status error';return;}
  if(chosen.length>10){status.textContent=`${chosen.length} selected. Google My Maps supports at most 10 layers per map; reduce selection to 10.`;status.className='status error';return;}
  const entries=[],folders=[],names=new Set(),invalid=[];
  for(const r of chosen){
    const p=polygonKmlPlacemark(r);if(!p){invalid.push(r.name||'unnamed');continue;}
    const nm=String(r.name||'Polygon').trim()||'Polygon';
    let file=safeCsvName(nm).replace(/\\/g,'_');let counter=2;
    while(names.has(file.toLowerCase()))file=safeCsvName(nm).slice(0,100)+'-'+counter++;
    names.add(file.toLowerCase());
    entries.push([`layers/${file}.kml`,kmlDocument(nm,p)]);
    folders.push(`<Folder><name>${kmlXml(nm)}</name>${p}</Folder>`);
  }
  if(invalid.length){status.textContent=`Missing valid coordinates: ${invalid.join(' · ')}`;status.className='status error';return;}
  entries.unshift(['all-selected.kml',kmlDocument('DigiExpress selected polygons',folders.join(''))]);
  entries.push(['IMPORT-IN-MY-MAPS.txt',`DigiExpress Coverage Polygons — ${chosen.length} selected\r\n\r\nGoogle My Maps does not automatically turn KML folders into separate map layers.\r\n1. Open https://www.google.com/maps/d/ and create one map.\r\n2. For each file in layers/, click Add layer, rename the layer to its polygon name, then Import the corresponding KML file.\r\n3. Optional: import all-selected.kml into ONE layer to view all polygons immediately.\r\nGoogle My Maps allows up to 10 layers on a map.\r\n`]);
  try{
    triggerMyMapsDownload(createMyMapsZip(entries),`DigiExpress-My-Maps-${currentService}-${chosen.length}-polygons.zip`);
    status.textContent=`Downloaded ${chosen.length} named KML layers in one ZIP. Open My Maps and import each KML into a layer with the same name. Google My Maps does not support automatic multi-layer upload.`;
    status.className='status ok';
    window.open('https://www.google.com/maps/d/','_blank','noopener,noreferrer');
  }catch(err){status.textContent='My Maps export failed: '+String(err.message||err);status.className='status error';}
}
function polygonSelectionId(r){return r._myMapsId||''}
function updateMyMapsControls(){
  const n=myMapsSelected.size;
  const button=$('#mymapsExport');if(button){button.disabled=n===0;button.textContent=`My Maps · Selected (${n})`;}
  const badge=$('#selectedCount');if(badge)badge.textContent=`${n} selected`;
}
function visiblePolygonRows(){
  const q=$('#search').value.trim().toLocaleLowerCase();
  const source=pointHits.length?pointHits:shown;
  return [...source.filter(r=>!q||[r.name,r.dcId,r.stateId,r.iata,r.district,r.timeScope,cleanSubmit(r.submitType),natureLabel(r.natureId)].join(' ').toLocaleLowerCase().includes(q))]
    .sort((x,y)=>String(x[sortKey]??'').localeCompare(String(y[sortKey]??''),undefined,{numeric:true})*sortDir);
}
function render(){
  const a=visiblePolygonRows();
  $('#count').textContent=`${a.length} polygon${a.length===1?'':'s'}`;
  $('#results').innerHTML=a.length?`<table><thead><tr><th class="polygon-check-head" title="Select all visible polygons"><input type="checkbox" id="selectVisiblePolygons" aria-label="Select visible polygons"></th><th data-key="name">Name</th><th data-key="dcId">ID</th><th data-key="iata">IATA</th><th class="export-head" title="Export CSV">⇩</th></tr></thead><tbody>${a.map((r,i)=>`<tr class="${myMapsSelected.has(polygonSelectionId(r))?'polygon-selected':''}" data-id="${esc(r.dcId||r.stateId)}" data-name="${esc(r.name)}"><td class="polygon-check-cell"><input type="checkbox" class="polygon-select" data-select-index="${i}" ${myMapsSelected.has(polygonSelectionId(r))?'checked':''} aria-label="Select ${esc(r.name)}"></td><td>${esc(r.name)}</td><td>${esc(r.dcId||r.stateId||'-')}</td><td>${esc(r.iata||'-')}</td><td class="export-cell"><button type="button" class="polygon-export" data-export-index="${i}" title="Export ${esc(r.name)} as CSV" aria-label="Export ${esc(r.name)} as CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v11m0 0 4-4m-4 4-4-4M5 17v3h14v-3"/></svg></button></td></tr>`).join('')}</tbody></table>`:'<div class="empty">No polygons found.</div>';
  document.querySelectorAll('th[data-key]').forEach(h=>h.onclick=()=>{sortKey=h.dataset.key;sortDir*=-1;render()});
  document.querySelectorAll('tbody tr').forEach(tr=>tr.onclick=e=>{if(e.target.closest('button,input'))return;focusPolygon(tr.dataset.id,tr.dataset.name)});
  document.querySelectorAll('.polygon-export').forEach(btn=>btn.onclick=e=>{e.preventDefault();e.stopPropagation();const r=a[Number(btn.dataset.exportIndex)];if(r)exportPolygonCsv(r)});
  document.querySelectorAll('.polygon-select').forEach(input=>input.addEventListener('change',e=>{
    const r=a[Number(e.target.dataset.selectIndex)];if(!r)return;
    const key=polygonSelectionId(r);if(e.target.checked)myMapsSelected.add(key);else myMapsSelected.delete(key);
    render();
  }));
  const head=$('#selectVisiblePolygons');if(head){
    const keys=a.map(polygonSelectionId).filter(Boolean);
    head.checked=keys.length>0&&keys.every(k=>myMapsSelected.has(k));
    head.indeterminate=keys.some(k=>myMapsSelected.has(k))&&!head.checked;
    head.addEventListener('change',e=>{keys.forEach(k=>e.target.checked?myMapsSelected.add(k):myMapsSelected.delete(k));render()});
  }
  updateMyMapsControls();
}
function applyFilters(){shown=rows.filter(pass);pointHits=[];draw(shown,false);render()}
function focusPolygon(id,name){cancelPolygonDraw();const r=rows.find(x=>String(x.dcId||x.stateId)===String(id)&&String(x.name)===String(name))||rows.find(x=>String(x.dcId||x.stateId)===String(id));if(!r)return;polygons.clearLayers();(r.coordinates||[]).forEach(part=>L.polygon(part,{color:'#e11d48',weight:4,fillOpacity:.34}).addTo(polygons));const b=polygons.getBounds();if(b.isValid())map.fitBounds(b,{padding:[20,20]})}
function parseLatLonInput(value){const text=String(value||'').trim();const labeled=text.match(/lat(?:itude)?\s*=\s*([-+]?\d+(?:\.\d+)?)\s*[,;،]?\s*(?:long|lon|lng|longitude)\s*=\s*([-+]?\d+(?:\.\d+)?)/i);const p=labeled?[Number(labeled[1]),Number(labeled[2])]:text.split(/(?:\s*,\s*|\s+)/).filter(Boolean).map(Number);if(p.length!==2||p.some(x=>!Number.isFinite(x))||p[0]<-90||p[0]>90||p[1]<-180||p[1]>180)throw new Error('Use format: latitude, longitude; latitude longitude; or Lat=34.48162, Long=47.65790');return p}
function checkPoint(){cancelPolygonDraw();let p;try{p=parseLatLonInput($('#latlon').value)}catch(e){$('#pointStatus').textContent=e.message;$('#pointStatus').className='status error';return}const [lat,lon]=p;searchedPoint=[lat,lon];points.clearLayers();L.marker(searchedPoint).addTo(points);const pt=turf.point([lon,lat]);pointHits=shown.filter(r=>(r.coordinates||[]).some(part=>{try{return turf.booleanPointInPolygon(pt,turf.polygon([[...part.map(c=>[c[1],c[0]])]]))}catch{return false}}));draw(shown,false);L.marker(searchedPoint).addTo(points);pointHits.forEach(r=>(r.coordinates||[]).forEach(part=>L.polygon(part,{color:'#e11d48',weight:4,fillOpacity:.32}).addTo(polygons)));$('#pointStatus').textContent=pointHits.length?`${pointHits.length} matching polygon(s)`:'No polygon contains this point.';$('#pointStatus').className='status '+(pointHits.length?'ok':'error');render();if(pointHits.length){const b=polygons.getBounds();if(b.isValid())map.fitBounds(b,{padding:[20,20]})}else map.setView([lat,lon],14)}
function reset(){document.querySelectorAll('.f-type').forEach(x=>x.checked=x.value==='Normal');document.querySelectorAll('.f-district').forEach(x=>x.checked=false);$('#search').value='';$('#latlon').value='';$('#pointStatus').textContent='';searchedPoint=null;pointHits=[];points.clearLayers();shown=rows.filter(pass);draw(shown,true);render()}
function normalizePickupIds(list){if(currentService!=='pickup')return list;return list.map(r=>{if((r.dcId===''||r.dcId==null)&&r.stateId!=='')r.dcId=r.stateId;return r;});}
async function loadDataset(service,{fit=true}={}){
  const token=++loadEpoch;
  cancelPolygonDraw();
  currentService=service;
  myMapsSelected.clear();updateMyMapsControls();
  const cfg=DATASETS[service]||DATASETS.delivery;
  $('#datasetStatus').textContent=`Loading ${cfg.label} polygons…`;
  $('#datasetStatus').className='status';
  try{
    const dataset=await DXPolygonLoader.load(cfg.url);
    if(token!==loadEpoch)return;
    rows=normalizePickupIds(dataset.rows||[]).map((r,i)=>({...r,_myMapsId:`${service}-${i}`}));
    shown=[...rows];pointHits=[];searchedPoint=null;points.clearLayers();
    const district=[...new Set(rows.map(r=>String(r.district||'').split('(')[0].trim()).filter(Boolean))].sort();
    const typeValues=[...new Set(rows.map(r=>natureLabel(r.natureId)).filter(Boolean))].sort((a,b)=>Number(({Normal:1,Medium:2,Large:3,Barbari:4,Business:5,Fast:6,SuperMarket:7,Post:8})[a]||99)-Number(({Normal:1,Medium:2,Large:3,Barbari:4,Business:5,Fast:6,SuperMarket:7,Post:8})[b]||99));
    makeFilter($('#typeFilters'),typeValues,'f-type');document.querySelectorAll('.f-type').forEach(x=>x.checked=x.value==='Normal');
    makeFilter($('#districtFilters'),district,'f-district');
    $('#search').value='';$('#latlon').value='';$('#pointStatus').textContent='';
    shown=rows.filter(pass);
    // Show the table immediately. Drawing polygons is progressive and never blocks
    // the data panel or waits on the optional, access-controlled Pickup Capacity sheet.
    render();
    const status=$('#datasetStatus');
    status.textContent=`${cfg.label}: ${rows.length} polygons loaded. Rendering map…`;
    status.className='status ok';
    draw(shown,fit,()=>{if(token===loadEpoch){status.textContent=`${cfg.label}: ${rows.length} polygons loaded.`;status.className='status ok';}});
    if(service==='pickup'){
      void markInactivePickupPolygons(rows).then(result=>{
        if(token!==loadEpoch)return;
        if(result.count){status.textContent=`${cfg.label}: ${rows.length} polygons loaded. ${result.count} inactive polygon(s) marked red.`;draw(shown,false);}
        else if(result.error){status.textContent=`${cfg.label}: ${rows.length} polygons loaded. Inactive status unavailable: ${result.error}`;}
      });
    }
  }catch(e){
    if(token!==loadEpoch)return;
    rows=[];shown=[];cancelPolygonDraw();polygons.clearLayers();render();
    $('#datasetStatus').textContent=e.message||String(e);
    $('#datasetStatus').className='status error';
  }
}

async function init(){
  document.querySelectorAll('input[name=polygonService]').forEach(r=>r.addEventListener('change',()=>{if(r.checked)loadDataset(r.value,{fit:true})}));
  await loadDataset(currentService,{fit:true});
}
$('#check').onclick=checkPoint;$('#latlon').addEventListener('keydown',e=>{if(e.key==='Enter')checkPoint()});$('#search').addEventListener('input',render);$('#reset').onclick=reset;$('#mymapsExport').onclick=exportSelectionToMyMaps;$('#clearPolygonSelection').onclick=()=>{myMapsSelected.clear();render()};armMapVisibilityRefresh();init();
