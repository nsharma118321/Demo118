import { workbookTables } from './workbook.js';
import { historicalBacktest, historicalCatalog } from './historical.js';
﻿const partBytes=8*1024*1024, maxArchiveBytes=2*1024**3;
const archiveType='application/vnd.rich.zip-part';
class ArchiveError extends Error{}
function demand(test,message){if(!test)throw new ArchiveError(message);}
async function readChunk(request,size){
  demand(request.body && size>0 && size<=partBytes,'Invalid part.');
  const reader=request.body.getReader(),bytes=new Uint8Array(size);
  let received=0;
  for(;;){
    const {done,value}=await reader.read();if(done)break;
    if(received+value.length>size){await reader.cancel();throw new ArchiveError('Part exceeded the declared size.');}
    bytes.set(value,received);received+=value.length;
  }
  demand(received===size,'Part was incomplete.');return bytes;
}
async function summarizeZip(bucket,key,size,visit){
  async function range(offset,length){
    demand(length>0 && offset>=0 && offset+length<=size,'ZIP directory range is invalid.');
    const obj=await bucket.get(key,{range:{offset,length}});
    if(!obj)throw Error('Archive content unavailable.');
    return new DataView(await obj.arrayBuffer());
  }
  const tailLen=Math.min(size,65557), tail=await range(size-tailLen,tailLen);
  let end=-1;
  for(let i=tail.byteLength-22;i>=0;i--){
    if(tail.getUint32(i,true)===0x06054b50 && i+22+tail.getUint16(i+20,true)===tail.byteLength){end=i;break;}
  }
  demand(end>=0,'The file has no valid ZIP end directory.');
  demand(!tail.getUint16(end+4,true)&&!tail.getUint16(end+6,true),'Split-volume ZIP files are unsupported.');
  const count=tail.getUint16(end+10,true),length=tail.getUint32(end+12,true),offset=tail.getUint32(end+16,true);
  demand(count>0&&count<65535&&length<=8*1024**2&&count===tail.getUint16(end+8,true),'Use a nonempty standard ZIP with a directory under 8 MiB.');
  demand(offset+length<=size-tailLen+end,'Invalid ZIP directory offset.');
  const directory=await range(offset,length),formats=new Map(),examples=[],decoder=new TextDecoder();
  let i=0,files=0,dataFiles=0,expanded=0,encrypted=0;
  for(let j=0;j<count;j++){
    demand(i+46<=length && directory.getUint32(i,true)===0x02014b50,'ZIP directory entry is malformed.');
    const n=directory.getUint16(i+28,true),extra=directory.getUint16(i+30,true),comment=directory.getUint16(i+32,true),next=i+46+n+extra+comment;
    demand(next<=length,'ZIP entry extends beyond directory.');
    const path=decoder.decode(new Uint8Array(directory.buffer,i+46,n));
    if(!path.endsWith('/')){
      const bytes=directory.getUint32(i+24,true);
      demand(bytes!==0xffffffff,'ZIP64 archives are unsupported.');
      files++;expanded+=bytes;encrypted+=directory.getUint16(i+8,true)&1;
      const ext=path.split('/').pop().match(/\.([a-z0-9]{1,12})$/i)?.[1].toUpperCase()||'Other';
      if(!path.split('/').some(segment=>segment.startsWith('.')||segment==='__MACOSX') && /^(CSV|TSV|TXT|PARQUET|JSON|JSONL|NDJSON|XLSX?|XLSV|FEATHER|ARROW|DBN|HDF5?|H5|DB|SQLITE|DAT|PQ)$/i.test(ext) && !/^(readme|license|changelog)\./i.test(path.split('/').pop()))dataFiles++;
      if(visit)visit({index:j,path,ext,bytes,flags:directory.getUint16(i+8,true),method:directory.getUint16(i+10,true),crc:directory.getUint32(i+16,true),packed:directory.getUint32(i+20,true),offset:directory.getUint32(i+42,true),limit:offset});
      formats.set(ext,(formats.get(ext)||0)+1);if(examples.length<50)examples.push(path.slice(0,240));
    }
    i=next;
  }
  demand(files>0,'The archive contains no files.');
  return {files,dataFiles,expanded,encrypted,formats:Object.fromEntries(formats),examples};
}
function memberIssue(e){
  if(e.path.split('/').some(part=>part==='__MACOSX'||part.startsWith('.')))return 'Archive metadata';
  if(/^(readme|license|changelog)\./i.test(e.path.split('/').pop()))return 'Archive documentation';
  if(!['CSV','TSV','TXT','JSON','JSONL','NDJSON','XLSX','XLSV'].includes(e.ext))return 'Unsupported stock file format';
  if(e.flags&1)return 'Encrypted file';
  if(e.method!==0&&e.method!==8)return 'Unsupported ZIP compression';
  if(!e.bytes||e.bytes>16*1024**2||e.packed>16*1024**2)return 'Choose a nonempty member up to 16 MiB';
  return '';
}
async function readMemberBytes(bucket,key,e){
  demand(e.offset+30<=e.limit,'Invalid ZIP local header offset.');
  const front=await bucket.get(key,{range:{offset:e.offset,length:30}});
  demand(front,'Stored archive unavailable.');
  const h=new DataView(await front.arrayBuffer());
  demand(h.byteLength===30&&h.getUint32(0,true)===0x04034b50&&h.getUint16(8,true)===e.method,'Invalid member header.');
  const start=e.offset+30+h.getUint16(26,true)+h.getUint16(28,true);
  demand(e.packed>0&&start+e.packed<=e.limit,'Invalid member data range.');
  const obj=await bucket.get(key,{range:{offset:start,length:e.packed}});
  demand(obj,'Member data unavailable.');
  const stream=e.method===8?obj.body.pipeThrough(new DecompressionStream('deflate-raw')):obj.body;
  const reader=stream.getReader(),out=new Uint8Array(e.bytes);let n=0;
  for(;;){const {value,done}=await reader.read();if(done)break;
    if(n+value.length>out.length){await reader.cancel();throw new ArchiveError('ZIP member exceeds declared size.');}
    out.set(value,n);n+=value.length;
  }
  demand(n===e.bytes,'Truncated ZIP member.');
  const table=new Uint32Array(256);
  for(let i=0;i<256;i++){let v=i;for(let bit=0;bit<8;bit++)v=(v>>>1)^((v&1)?0xedb88320:0);table[i]=v;}
  let crc=0xffffffff;for(const byte of out)crc=(crc>>>8)^table[(crc^byte)&255];
  demand(((crc^0xffffffff)>>>0)===e.crc,'ZIP member checksum mismatch.');
  return out;
}
async function backtestWorkbook(path,bytes,config,simulate){
  const tables=await workbookTables(bytes),series=[],warnings=new Set();
  const base=path.replace(/\.[^./]+$/,'');
  let count=0;
  for(const table of tables){
    const start=table.rows.findIndex(row=>{
      const keys=new Set(row.map(value=>String(value??'').toLowerCase().replace(/[^a-z0-9]/g,'')));
      return ['open|openprice|opnpric|o','high|highprice|hghpric|h','low|lowprice|lwpric|l','close|closeprice|closingprice|clspric|c'].every(names=>names.split('|').some(n=>keys.has(n)));
    });
    if(start<0){warnings.add('Skipped sheet '+table.name+' (no OHLC header).');continue;}
    const rows=table.rows.slice(start).filter(r=>r.some(v=>v!=null&&v!==''));
    const label=tables.length===1?base:table.name;
    let result;try{result=historicalBacktest(label+'.json',null,config,simulate,rows);}
    catch(e){throw new ArchiveError(path+' / '+table.name+': '+e.message);}
    count+=result.rows;
    demand(count<=150000,'Split workbooks exceeding 150,000 price rows.');
    for(const stock of result.series)series.push({...stock,sheet:table.name});
    for(const warning of result.warnings)warnings.add(warning);
  }
  demand(series.length,'No worksheet contains a date or timestamp and open, high, low and close prices.');
  return {path,rows:count,series,warnings:[...warnings]};
}
async function archiveRow(db,scope,id){
  const row=await db.prepare('SELECT * FROM stock_archives WHERE scope=? AND id=?').bind(scope,id||'').first();
  demand(row,'Archive unavailable.');return row;
}
async function uploadPart(request,env,scope){
  const type=request.headers.get('content-type')||'';
  const match=/^application\/vnd\.rich\.zip-part;\s*id=([a-f0-9-]{36});\s*part=(\d+)$/i.exec(type);
  demand(match,'Missing upload identifier or part number.');
  const row=await archiveRow(env.DB,scope,match[1]),number=Number(match[2]);
  demand(row.phase==="uploading"&&!row.summary&&number>=1&&number<=Math.ceil(row.bytes/partBytes),'Invalid part number or archive is already saved.');
  const bytes=await readChunk(request,Math.min(partBytes,row.bytes-(number-1)*partBytes));
  if(number===1)demand(new DataView(bytes.buffer).getUint32(0,true)===0x04034b50,'Choose a standard ZIP archive.');
  const mp=env.BUCKET.resumeMultipartUpload(scope+'/'+row.id,row.upload_id);
  const result=await mp.uploadPart(number,bytes);
  await env.DB.prepare('INSERT INTO stock_parts(archive_id,number,etag) VALUES (?,?,?) ON CONFLICT(archive_id,number) DO UPDATE SET etag=excluded.etag').bind(row.id,number,result.etag).run();
  return Response.json({number});
}
async function archiveAction(input,env,scope,simulator){
  const db=env.DB,bucket=env.BUCKET;
  if(!bucket)throw Error('Archive storage is unavailable.');
  if(input.operation==='data-list'){
    const {results}=await db.prepare('SELECT id,name,bytes,created,summary FROM stock_archives WHERE scope=? AND summary IS NOT NULL ORDER BY created DESC,id DESC').bind(scope).all();
    return Response.json(results.map(r=>({...r,summary:JSON.parse(r.summary)})),{headers:{'Cache-Control':'no-store'}});
  }
  if(input.operation==='data-start'){
    const {name,bytes}=input;
    demand(typeof name==='string'&&name.length<=240&&!/[\\/\x00-\x1f]/.test(name)&&/\.zip$/i.test(name),'Choose a .zip file.');
    demand(Number.isSafeInteger(bytes)&&bytes>=22&&bytes<=maxArchiveBytes,'ZIP size must be between 22 bytes and 2 GiB.');
    const count=await db.prepare('SELECT COUNT(*) AS n FROM stock_archives WHERE scope=? AND summary IS NOT NULL').bind(scope).first();
    demand(count.n<500,'Your library already has 500 ZIP archives.');
    const id=crypto.randomUUID(),mp=await bucket.createMultipartUpload(scope+'/'+id,{httpMetadata:{contentType:'application/zip'}});
    try{await db.prepare('INSERT INTO stock_archives(id,scope,name,bytes,upload_id) VALUES (?,?,?,?,?)').bind(id,scope,name,bytes,mp.uploadId).run();}
    catch(e){await mp.abort();throw e;}
    return Response.json({id,partBytes});
  }
  const row=await archiveRow(db,scope,input.id),key=scope+'/'+row.id;
  if(['data-members','data-backtest','data-history','data-result'].includes(input.operation)){
    demand(row.phase==='saved'&&row.summary,'Archive unavailable.');
    if(input.operation==='data-history'){
      const {results}=await db.prepare('SELECT id,path,created FROM historical_runs WHERE archive_id=? ORDER BY created DESC,rowid DESC LIMIT 100').bind(row.id).all();
      return Response.json({runs:results});
    }
    if(input.operation==='data-result'){
      const run=await db.prepare('SELECT payload FROM historical_runs WHERE archive_id=? AND id=?').bind(row.id,input.runId||'').first();
      demand(run,'Saved backtest unavailable.');return Response.json(JSON.parse(run.payload));
    }
    const members=[];let selected;
    await summarizeZip(bucket,key,row.bytes,e=>{
      if(input.operation==='data-members'){const reason=memberIssue(e);members.push({index:e.index,path:e.path,available:!reason,reason});}
      else if(e.index===input.index)selected=e;
    });
    if(input.operation==='data-members')return Response.json({members});
    demand(selected,'Choose a file in this archive.');
    const config=simulator.settings({...input,seed:0},['crossover','breakout','momentum',...historicalCatalog.map(rule=>rule.id)]);delete config.seed;
    demand(!memberIssue(selected),memberIssue(selected));
    const bytes=await readMemberBytes(bucket,key,selected);
    const result=(selected.ext==='XLSX'||selected.ext==='XLSV')
      ? await backtestWorkbook(selected.path,bytes,config,simulator.simulate)
      : historicalBacktest(selected.path,new TextDecoder('utf-8',{fatal:true}).decode(bytes),config,simulator.simulate);
    const payload={...result,archive:row.name,settings:config,runId:crypto.randomUUID(),evidence:'Historical backtest'};
    const serialized=JSON.stringify(payload);
    demand(new TextEncoder().encode(serialized).length<1800000,'Result is too large to save. Split the stock file into smaller groups.');
    await db.prepare('INSERT INTO historical_runs(id,archive_id,path,payload) VALUES (?,?,?,?)').bind(payload.runId,row.id,selected.path,serialized).run();
    return Response.json(payload);
  }
  if(input.operation==='data-delete'){
    demand(row.summary,'Only saved archives can be deleted.');
    if(!env.RICH_ARCHIVE_DELETE_PASSWORD)return Response.json({error:'Archive deletion is unavailable.'},{status:503});
    if(typeof input.password!=='string'||!input.password.length||input.password.length>256)return Response.json({error:'Enter the deletion password.'},{status:403});
    const cutoff=Math.floor(Date.now()/600000);
    const allowed=await db.prepare("INSERT INTO archive_delete_attempts(id,window,attempts) VALUES (?,?,1) ON CONFLICT(id) DO UPDATE SET window=excluded.window,attempts=CASE WHEN window=excluded.window THEN attempts+1 ELSE 1 END WHERE window<>excluded.window OR attempts<8").bind(row.id,cutoff).run();
    if(!allowed.meta.changes)return Response.json({error:'Too many attempts. Try again in ten minutes.'},{status:429});
    const encoder=new TextEncoder(),digest=s=>crypto.subtle.digest('SHA-256',encoder.encode(s));
    const [expected,actual]=(await Promise.all([digest(env.RICH_ARCHIVE_DELETE_PASSWORD),digest(input.password)])).map(buffer=>new Uint8Array(buffer));
    let difference=0;for(let i=0;i<expected.length;i++)difference|=expected[i]^actual[i];
    if(difference)return Response.json({error:'Incorrect deletion password.'},{status:403});
    await db.prepare("UPDATE stock_archives SET phase='deleting' WHERE scope=? AND id=? AND summary IS NOT NULL").bind(scope,row.id).run();
    await bucket.delete(key);
    await db.batch([db.prepare('DELETE FROM archive_delete_attempts WHERE id=?').bind(row.id),db.prepare('DELETE FROM stock_archives WHERE scope=? AND id=?').bind(scope,row.id)]);
    return Response.json({deleted:true});
  }
  if(input.operation==='data-download'){
    demand(row.phase==='saved','Archive unavailable.');
    demand(row.summary,'Upload is incomplete.');const obj=await bucket.get(key);
    if(!obj)throw Error('Stored archive is unavailable.');
    return new Response(obj.body,{headers:{'Content-Type':'application/zip','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(row.name),'Cache-Control':'no-store'}});
  }
  const mp=bucket.resumeMultipartUpload(key,row.upload_id);
  if(input.operation==='data-finish'){
    if(row.summary)return Response.json(JSON.parse(row.summary));
    const claim=await db.prepare("UPDATE stock_archives SET phase='finishing' WHERE id=? AND phase IN ('uploading','finishing')").bind(row.id).run();
    demand(claim.meta.changes===1,'Upload was cancelled.');
    if(!(await bucket.head(key))){
      const {results}=await db.prepare('SELECT number AS partNumber,etag FROM stock_parts WHERE archive_id=? ORDER BY number').bind(row.id).all();
      demand(results.length===Math.ceil(row.bytes/partBytes),'Missing ZIP parts. Retry upload.');
      try{await mp.complete(results);}catch(e){if(!(await bucket.head(key)))throw e;}
    }
    const head=await bucket.head(key);demand(head?.size===row.bytes,'Stored file size differs from upload.');
    let summary;
    try{summary=await summarizeZip(bucket,key,row.bytes);}catch(e){if(e instanceof ArchiveError)await db.prepare("UPDATE stock_archives SET phase='uploading' WHERE id=? AND summary IS NULL").bind(row.id).run();throw e;}
    const saved=await db.prepare("UPDATE stock_archives SET phase='saved',summary=? WHERE id=? AND summary IS NULL AND (SELECT COUNT(*) FROM stock_archives WHERE scope=? AND summary IS NOT NULL)<500").bind(JSON.stringify(summary),row.id,scope).run();
    if(!saved.meta.changes){
      const current=await archiveRow(db,scope,row.id);
      if(!current.summary){
        await db.prepare("UPDATE stock_archives SET phase='uploading' WHERE id=? AND summary IS NULL").bind(row.id).run();
        throw new ArchiveError('Your library already has 500 ZIP archives.');
      }
    }
    await db.prepare('DELETE FROM stock_parts WHERE archive_id=?').bind(row.id).run();
    return Response.json(summary);
  }
  if(input.operation==='data-cancel'){
    demand(!row.summary,'Archive already saved.');
    const claim=await db.prepare("UPDATE stock_archives SET phase='cancelling' WHERE id=? AND summary IS NULL AND phase IN ('uploading','cancelling')").bind(row.id).run();
    demand(claim.meta.changes===1,'Archive is being finalized.');
    if(await bucket.head(key))await bucket.delete(key);else await mp.abort();
    await db.batch([db.prepare('DELETE FROM stock_parts WHERE archive_id=?').bind(row.id),db.prepare('DELETE FROM stock_archives WHERE id=? AND summary IS NULL').bind(row.id)]);
    return Response.json({cancelled:true});
  }
  throw new ArchiveError('Unknown data action.');
}
export { archiveType, ArchiveError, archiveAction, uploadPart, summarizeZip, readMemberBytes, backtestWorkbook };
