/* Tiny XLSX reader for standard first-worksheet Excel files. No external network/CDN. */
const XlsxLite = (() => {
  const decoder = new TextDecoder();
  const u16=(a,i)=>a[i]|a[i+1]<<8;
  const u32=(a,i)=>(a[i]|a[i+1]<<8|a[i+2]<<16|a[i+3]<<24)>>>0;
  async function unzip(buffer){
    const a=new Uint8Array(buffer), entries=new Map();
    let pos=-1;
    for(let i=a.length-22;i>=Math.max(0,a.length-65557);i--){if(u32(a,i)===0x06054b50){pos=i;break;}}
    if(pos<0)throw Error('ساختار ZIP اکسل معتبر نیست');
    const count=u16(a,pos+10),central=u32(a,pos+16);let p=central;
    for(let n=0;n<count;n++){
      if(u32(a,p)!==0x02014b50)throw Error('خطا در فهرست فایل‌های اکسل');
      const method=u16(a,p+10),compressed=u32(a,p+20),namelen=u16(a,p+28),extra=u16(a,p+30),comment=u16(a,p+32),offset=u32(a,p+42);
      const name=decoder.decode(a.subarray(p+46,p+46+namelen));p+=46+namelen+extra+comment;
      if(!name.endsWith('/')){
        if(u32(a,offset)!==0x04034b50)throw Error('ورودی ZIP نامعتبر');
        const s=offset+30+u16(a,offset+26)+u16(a,offset+28),data=a.slice(s,s+compressed);
        entries.set(name,async()=>{
          if(method===0)return decoder.decode(data);
          if(method!==8)throw Error('فشرده‌سازی پشتیبانی نمی‌شود');
          const stream=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
          return decoder.decode(await new Response(stream).arrayBuffer());
        });
      }
    }return entries;
  }
  const xml=s=>{const d=new DOMParser().parseFromString(s,'application/xml');if(d.querySelector('parsererror'))throw Error('ساختار XML اکسل خراب است');return d;};
  const els=(root,name)=>Array.from(root.getElementsByTagNameNS('*',name));
  async function read(file){
    const z=await unzip(await file.arrayBuffer());
    const get=async name=>z.has(name)?xml(await z.get(name)()):null;
    const sharedDoc=await get('xl/sharedStrings.xml');
    const shared=sharedDoc?els(sharedDoc,'si').map(si=>els(si,'t').map(t=>t.textContent).join('')):[];
    const wb=await get('xl/workbook.xml');if(!wb)throw Error('فایل workbook یافت نشد');
    const sheet=els(wb,'sheet')[0];if(!sheet)throw Error('شیت یافت نشد');
    let sheetPath='xl/worksheets/sheet1.xml';
    const rel=await get('xl/_rels/workbook.xml.rels');
    const rid=sheet.getAttribute('r:id')||sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id');
    if(rel&&rid){const r=els(rel,'Relationship').find(x=>x.getAttribute('Id')===rid);if(r){const target=r.getAttribute('Target');sheetPath=target.startsWith('/')?target.slice(1):'xl/'+target.replace(/^\.\//,'');}}
    const doc=await get(sheetPath);if(!doc)throw Error('فایل شیت اول یافت نشد');
    const rows=[];
    for(const row of els(doc,'row')){
      const cols=[];
      for(const c of els(row,'c')){
        const ref=c.getAttribute('r')||'';const letters=ref.match(/^[A-Z]+/)?.[0];if(!letters)continue;
        let idx=0;for(const char of letters)idx=idx*26+char.charCodeAt(0)-64;idx--;
        const type=c.getAttribute('t'),v=els(c,'v')[0]?.textContent;
        let value=type==='inlineStr'?els(c,'t').map(t=>t.textContent).join(''):type==='s'?shared[Number(v)]:v;
        cols[idx]=value===undefined?'':value;
      }rows.push({number:Number(row.getAttribute('r')),cells:cols});
    }return rows;
  }
  return {read};
})();
