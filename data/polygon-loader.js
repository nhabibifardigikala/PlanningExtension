(()=>{
  const DATASETS_SPREADSHEET_ID='1eOeX-rXyNycXAyCYCHlH8UgW-NkyQ4IsbBOG0iQaB7k';
  function clean(v){return String(v??'').replace(/\u200c|\u200d|\u200e|\u200f/g,' ').replace(/\s+/g,' ').trim()}
  function norm(v){return clean(v).toLowerCase().replace(/[_-]+/g,' ').replace(/\s+/g,' ').trim()}
  function findHeader(headers,aliases){const hs=headers.map(norm),as=aliases.map(norm);for(let i=0;i<hs.length;i++)if(as.includes(hs[i]))return i;for(let i=0;i<hs.length;i++)if(as.some(a=>hs[i].includes(a)))return i;return -1}
  function numberValue(v){if(typeof v==='number')return v;const s=String(v??'').trim().replace(/[۰-۹]/g,d=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[−–—]/g,'-');return s===''?NaN:Number(s)}
  function parseWkt(text){
    if(!/^\s*(MULTI)?POLYGON\s*\(/i.test(text))return null;
    const pairs=[...text.matchAll(/(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g)].map(m=>[Number(m[2]),Number(m[1])]);
    return pairs.length>=3?[pairs]:null;
  }
  function parseCoordinates(value){
    if(Array.isArray(value))return normalizeRings(value);
    let text=String(value??'').trim();if(!text)return[];
    const wkt=parseWkt(text);if(wkt)return wkt;
    let x=text;
    for(let d=0;d<3&&typeof x==='string';d++){
      try{x=JSON.parse(x);continue}catch(_){}
      try{x=JSON.parse(x.replace(/\(/g,'[').replace(/\)/g,']').replace(/'/g,'"'));continue}catch(_){}
      break;
    }
    return normalizeRings(x);
  }
  function normalizeRings(node){
    const rings=[];
    const isPoint=p=>Array.isArray(p)&&p.length>=2&&Number.isFinite(numberValue(p[0]))&&Number.isFinite(numberValue(p[1]));
    const walk=n=>{if(!Array.isArray(n))return;if(n.length>=3&&n.every(isPoint)){const ring=n.map(p=>[numberValue(p[0]),numberValue(p[1])]).filter(p=>p[0]>=-90&&p[0]<=90&&p[1]>=-180&&p[1]<=180);if(ring.length>=3)rings.push(ring);return}for(const c of n)walk(c)};
    walk(node);return rings;
  }
  function sheetFromSource(source){const s=String(source||'');if(/^sheet:/i.test(s))return s.slice(6).trim();if(/pickup/i.test(s))return 'Pick-up Polygons';return 'Delivery Polygons'}
  function isSuperMarketName(value){
    const s=clean(value).replace(/ي/g,'ی').replace(/ك/g,'ک');
    return /^سوپر\s*مارکت(?:ی)?/.test(s);
  }
  function mapRows(headers,rows,sheetName){
    const nameI=findHeader(headers,['Name','name','title','polygon title','coverage polygon title']);
    const coordI=findHeader(headers,['coordinates','coordinate']);
    const dcI=findHeader(headers,['distribution center id','dc id','distribution center','hub id','id']);
    const stateI=findHeader(headers,['state id']);
    const iataI=findHeader(headers,['IATA','iata','iata code']);
    const districtI=findHeader(headers,['district']);
    const natureI=findHeader(headers,['shipping nature id','shipping nature','shipping size id','shipping size']);
    const submitI=findHeader(headers,['submit type','delivery type','type']);
    const activeI=findHeader(headers,['active','is active']);
    if(nameI<0||coordI<0)throw new Error(`${sheetName}: required Name/title or coordinates column was not found. Received headers: ${headers.join(' | ')}`);
    return rows.map(r=>{
      const name=clean(r[nameI]);
      const natureId=(sheetName==='Delivery Polygons'&&isSuperMarketName(name))?7:(natureI>=0?r[natureI]:'');
      return {name,coordinates:parseCoordinates(r[coordI]),dcId:dcI>=0?r[dcI]:'',stateId:stateI>=0?r[stateI]:'',iata:iataI>=0?r[iataI]:'',district:districtI>=0?r[districtI]:'',natureId,submitType:submitI>=0?r[submitI]:'',active:activeI>=0?r[activeI]:1,timeScope:''};
    }).filter(r=>r.name&&r.coordinates.length);
  }
  // Fast Reader: fetch only the columns Coverage actually uses. The old implementation
  // made one HTTP round trip per 50 rows and fetched every column.
  const datasetCache=new Map();
  function excelLetter(index){let s='',n=index+1;while(n){n--;s=String.fromCharCode(65+n%26)+s;n=Math.floor(n/26)}return s}
  function columnSelection(headers){
    const groups=[
      ['Name','name','title','polygon title','coverage polygon title'],
      ['coordinates','coordinate'],
      ['distribution center id','dc id','distribution center','hub id','id'],
      ['state id'],['IATA','iata','iata code'],['district'],
      ['shipping nature id','shipping nature','shipping size id','shipping size'],
      ['submit type','delivery type','type'],['active','is active']
    ];
    const found=[];
    for(const aliases of groups){const i=findHeader(headers,aliases);if(i>=0&&!found.includes(i))found.push(i)}
    if(findHeader(headers,groups[0])<0||findHeader(headers,groups[1])<0)
      throw new Error('Polygon sheet must contain Name and coordinates columns. Headers: '+headers.join(' | '));
    // Preserve header-to-value correspondence, including for columns in a new order.
    return {headers:found.map(i=>headers[i]),columns:found.map(excelLetter)};
  }
  async function fetchSheet(sheetName){
    if(!globalThis.DXDataSets?.call)throw new Error('DataSets Reader bridge is unavailable. Reload DigiExpress and try again.');
    const meta=await DXDataSets.call('describeSheet',{sheetName});
    if(!Array.isArray(meta.headers))throw new Error(sheetName+': invalid headers from Reader.');
    const selected=columnSelection(meta.headers);
    const rows=[];
    let offset=0;
    for(let guard=0;guard<2000;guard++){
      const page=await DXDataSets.call('readProjected',{sheetName,columns:selected.columns,offset});
      if(!Array.isArray(page.rows))throw new Error(sheetName+': invalid projected result.');
      rows.push(...page.rows);
      if(!page.hasMore) return {headers:selected.headers,rows:mapRows(selected.headers,rows,sheetName),sheetName,updatedAt:''};
      const next=Number(page.nextOffset);
      if(!Number.isSafeInteger(next)||next<=offset)throw new Error(sheetName+': invalid Reader cursor.');
      offset=next;
    }
    throw new Error(sheetName+': pagination limit exceeded.');
  }
  function load(source){
    const sheetName=sheetFromSource(source);
    if(!datasetCache.has(sheetName))datasetCache.set(sheetName,fetchSheet(sheetName).catch(err=>{datasetCache.delete(sheetName);throw err}));
    return datasetCache.get(sheetName);
  }
  window.DXPolygonLoader={load};
})();
