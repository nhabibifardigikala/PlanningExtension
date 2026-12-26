"use strict";
(() => {
  const SHEET = 'Dashboards';
  const FIELDS = ['Name','Link','Description'];
  const $ = id => document.getElementById(id);
  const input = $('search'), tbody = $('rows'), refresh = $('refresh');
  let rows = [], loaded = false, busy = false, sortKey = '', direction = 1;
  const str = value => String(value ?? '').trim();
  const normalized = value => str(value).normalize('NFKC').toLocaleLowerCase()
    .replace(/[يى]/g,'ی').replace(/ك/g,'ک').replace(/[\u200c\u200d]/g,' ').replace(/\s+/g,' ');
  function columnLetter(index) {
    let out = '';
    for (let n = index + 1; n > 0; n = Math.floor((n-1)/26)) out = String.fromCharCode(65+(n-1)%26)+out;
    return out;
  }
  function safeLink(value) {
    try { const url = new URL(value); return ['https:','http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null; }
    catch (_) { return null; }
  }
  async function loadRows() {
    if (!globalThis.DXDataSets?.call) throw Error('DataSets Reader is unavailable. Open this tool inside DigiExpress.');
    const meta = await DXDataSets.call('describeSheet',{sheetName:SHEET});
    if (!Array.isArray(meta.headers)) throw Error('Invalid Reader response: headers missing.');
    const indices = FIELDS.map(field => meta.headers.findIndex(header => normalized(header)===normalized(field)));
    const missing = FIELDS.filter((_,i) => indices[i]<0);
    if (missing.length) throw Error('Missing column(s): '+missing.join(', '));
    const columns = indices.map(columnLetter);
    const result = [];
    let offset = 0;
    for (let page=0; page<2000; page++) {
      const data = await DXDataSets.call('readProjected',{sheetName:SHEET,columns,offset});
      if (!Array.isArray(data.rows)) throw Error('Invalid Reader response: rows missing.');
      for (const cells of data.rows) {
        if (!Array.isArray(cells)) throw Error('Invalid row from Reader.');
        const [name,link,description] = cells.map(str);
        if (name || link || description) result.push({name:name||'',link:link||'',description:description||''});
      }
      if (!data.hasMore) return result;
      const next = Number(data.nextOffset);
      if (!Number.isSafeInteger(next)||next<=offset) throw Error('Reader pagination did not advance.');
      offset = next;
    }
    throw Error('Reader pagination limit exceeded.');
  }
  function empty(message) {
    const tr=document.createElement('tr'), td=document.createElement('td');
    td.colSpan=3; td.className='empty'; td.textContent=message; tr.append(td); tbody.append(tr);
  }
  const collator=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
  function render() {
    const terms = normalized(input.value).split(' ').filter(Boolean);
    const filtered = rows.filter(row => {
      const hay = normalized([row.name,row.link,row.description].join(' '));
      return terms.every(term => hay.includes(term));
    });
    if (sortKey) filtered.sort((a,b)=>direction*collator.compare(a[sortKey],b[sortKey]));
    tbody.replaceChildren();
    if (!loaded) {
      empty(busy?'Loading from Google Sheets…':'No data loaded. Use Refresh to retry.');
    } else if (!filtered.length) {
      empty(rows.length?'No dashboards match your search.':'The Dashboards sheet is empty.');
    } else {
      const frag=document.createDocumentFragment();
      for (const row of filtered) {
        const tr=document.createElement('tr');
        const name=document.createElement('td'); name.dir='auto'; name.textContent=row.name||'—';
        const link=document.createElement('td');
        const href=safeLink(row.link);
        if (href) {
          const a=document.createElement('a'); a.href=href; a.target='_blank'; a.rel='noopener noreferrer'; a.className='open-link'; a.textContent='Open'; a.setAttribute('aria-label',row.name?'Open '+row.name+' in a new tab':'Open dashboard in a new tab');
          const out=document.createElement('span'); out.className='out'; out.setAttribute('aria-hidden','true'); out.textContent='↗'; a.append(out); link.append(a);
        } else {
          link.className='invalid'; link.textContent=row.link?'Invalid link':'—'; if(row.link)link.title='Link must be a valid HTTP or HTTPS URL';
        }
        const desc=document.createElement('td'); desc.dir='auto'; desc.textContent=row.description||'—';
        tr.append(name,link,desc); frag.append(tr);
      }
      tbody.append(frag);
    }
    $('count').textContent=loaded ? `${filtered.length.toLocaleString()} of ${rows.length.toLocaleString()} dashboards` : (busy?'Loading dashboards…':'No data loaded');
  }
  async function reload() {
    if(busy)return;
    busy=true; refresh.disabled=true; refresh.setAttribute('aria-busy','true'); $('refreshText').textContent='Refreshing…';
    $('notice').hidden=true; render();
    try {
      const result=await loadRows();
      rows=result; loaded=true;
      $('updated').textContent='Updated '+new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
    } catch(e) {
      $('notice').textContent=(loaded?'Refresh failed; showing the last loaded data. ':'Could not load Dashboards. ')+(e?.message||String(e));
      $('notice').hidden=false;
    } finally {
      busy=false; refresh.disabled=false; refresh.setAttribute('aria-busy','false'); $('refreshText').textContent='Refresh'; render();
    }
  }
  input.addEventListener('input',render);
  refresh.addEventListener('click',reload);
  document.querySelectorAll('[data-sort]').forEach(button => button.addEventListener('click',()=>{
    const key=button.dataset.sort;
    direction=sortKey===key?-direction:1; sortKey=key;
    document.querySelectorAll('[data-sort]').forEach(b=>{
      const selected=b.dataset.sort===sortKey;
      b.closest('th').setAttribute('aria-sort', selected?(direction===1?'ascending':'descending'):'none');
      b.querySelector('span').textContent=selected?(direction===1?'↑':'↓'):'↕';
    });
    render();
  }));
  reload();
})();
