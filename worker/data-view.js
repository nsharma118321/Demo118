const dataPanel=`<main id="data" hidden><a href="#dashboard">Back to Strategy Lab</a><h1>Historical data</h1><div class="layout">
<form id="stock-upload" class="panel config"><h2>Upload stock data</h2><label class="stock-drop">Drop ZIP files here or choose files<input id="stock-files" type="file" accept=".zip,application/zip" multiple required></label><p>Standard ZIP files, up to 2 GiB each. Keep this tab open until the upload finishes.</p><button class="primary">Upload ZIP files</button><p id="upload-message" role="status"></p><progress id="upload-meter" hidden></progress></form>
<div class="panel"><div class="section-head"><h2>Saved archives</h2><button id="data-refresh">Refresh</button></div><p>Search archive names and the first 50 filenames in each ZIP.</p><label class="archive-search">Search stocks<input type="search" id="archive-search" placeholder="Stock or filename"></label><p id="archive-count" role="status"></p><div class="archive-actions"><label><input type="checkbox" id="archives-all"> Select all matching archives</label><button type="button" id="delete-selected" disabled>Delete selected</button></div><div id="stock-library"></div></div></div><dialog class="archive-delete" id="archive-delete" aria-labelledby="delete-title"><form><h2 id="delete-title">Delete archive?</h2><p id="delete-file"></p><label>Deletion password<input type="password" name="password" autocomplete="off" required maxlength="256"></label><p id="delete-error" role="alert"></p><div class="archive-actions"><button type="button" id="delete-cancel">Cancel</button><button type="submit">Delete archive</button></div></form></dialog></main>`;
function installData(){
  const field=document.querySelector('#stock-files'),form=document.querySelector('#stock-upload'),library=document.querySelector('#stock-library'),msg=document.querySelector('#upload-message'),meter=document.querySelector('#upload-meter');
  const endpoint="/api/runs";
  const post=(operation,extra={})=>api('',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation,...extra})});
  const node=(tag,text)=>{const e=document.createElement(tag);e.textContent=text;return e;};
  const dialog=document.querySelector('#archive-delete'),confirmation=dialog.querySelector('form'),error=document.querySelector('#delete-error');
  const chosen=new Set(),all=document.querySelector('#archives-all'),bulk=document.querySelector('#delete-selected');
  const search=document.querySelector('#archive-search'),count=document.querySelector('#archive-count'),cards=new Map();
  const archiveNames=new Intl.Collator('en',{sensitivity:'base',numeric:true});
  let records=[],visible=[],target=[],deleting=false,revision=0;
  function updateSelection(){
    const selected=visible.filter(r=>chosen.has(r.id)).length;
    all.checked=visible.length>0&&selected===visible.length;all.indeterminate=selected>0&&!all.checked;all.disabled=!visible.length;
    bulk.disabled=!chosen.size;bulk.textContent=chosen.size?'Delete selected ('+chosen.size+')':'Delete selected';
  }
  function filterArchives(){
    const term=search.value.trim().toLowerCase();
    visible=records.filter(r=>{
      const card=cards.get(r.id),match=card.names.includes(term);
      card.item.hidden=!match;return match;
    });
    count.textContent=!records.length?'No stock archives uploaded yet.':term?visible.length+' of '+records.length+' archives match.':records.length+' of 500 archives';
    updateSelection();
  }
  search.oninput=filterArchives;
  all.onchange=()=>{
    for(const r of visible){
      cards.get(r.id).box.checked=all.checked;
      if(all.checked)chosen.add(r.id);else chosen.delete(r.id);
    }
    updateSelection();
  };
  bulk.onclick=()=>confirmArchive(records.filter(r=>chosen.has(r.id)));
  function confirmArchive(batch){
    if(!batch.length)return;target=[...batch];confirmation.reset();error.textContent='';
    document.querySelector('#delete-title').textContent=batch.length===1?'Delete archive?':'Delete '+batch.length+' archives?';
    document.querySelector('#delete-file').textContent='Permanently delete '+batch.map(r=>r.name).join(', ')+' and their saved historical backtests?';
    dialog.showModal();confirmation.elements.password.focus();
  }
  dialog.onclose=()=>{confirmation.reset();target=[];};
  dialog.oncancel=e=>{if(deleting)e.preventDefault();};
  document.querySelector('#delete-cancel').onclick=()=>{if(!deleting)dialog.close();};
  confirmation.onsubmit=async e=>{
    e.preventDefault();if(!target.length||deleting)return;
    deleting=true;const button=confirmation.querySelector('[type="submit"]');button.disabled=true;error.textContent='';
    const count=target.length,password=confirmation.elements.password.value;
    try{
      while(target.length){
        const record=target[0];await post('data-delete',{id:record.id,password});
        chosen.delete(record.id);target.shift();
      }
      msg.textContent=count+' archive'+(count===1?'':'s')+' deleted.';dialog.close();await refresh();
    }catch(ex){await refresh();error.textContent=(count-target.length)+' deleted; '+target.length+' remaining. '+ex.message;confirmation.elements.password.value='';confirmation.elements.password.focus();}
    finally{deleting=false;button.disabled=false;}
  };
  function archiveCard(r){
    const item=node('article',''),title=node('h3',''),label=node('label',''),box=node('input','');
    box.type='checkbox';box.className='archive-select';box.value=r.id;box.checked=chosen.has(r.id);
    box.onchange=()=>{if(box.checked)chosen.add(r.id);else chosen.delete(r.id);updateSelection();};
    label.append(box,document.createTextNode(' '+r.name));title.append(label);
    const head=node('div',''),controls=node('div',''),body=node('div','');
    head.className='archive-row-head';controls.className='archive-row-controls';head.append(title,controls);
    function disclosure(text,kind,build){
      const button=node('button',text),pane=node('div','');let content;
      button.type='button';pane.id='archive-'+kind+'-'+r.id;pane.hidden=true;
      button.setAttribute('aria-controls',pane.id);button.setAttribute('aria-expanded','false');
      button.onclick=()=>{
        if(!content){content=build();pane.append(content);}
        pane.hidden=!pane.hidden;button.setAttribute('aria-expanded',String(!pane.hidden));
        if(kind==='backtest')content.open=!pane.hidden;
      };
      controls.append(button);body.append(pane);
    }
    disclosure('Backtest','backtest',()=>{
      const panel=window.richHistoricalControls(r);panel.classList.add('archive-backtest');return panel;
    });
    const examples=r.summary.examples||[],n=r.summary.files;
    disclosure('Archive contents','contents',()=>{
      const listing=node('div','');
      listing.append(node('h4','Archive contents'),node('p',n+' file'+(n===1?'':'s')+(n>examples.length?' (showing '+examples.length+')':'')));
      for(const path of examples)listing.append(node('p',path));
      if(r.summary.encrypted)listing.append(node('p',r.summary.encrypted+' encrypted entries.'));
      return listing;
    });
    const formats=Object.entries(r.summary.formats);
    const dataFiles=r.summary.dataFiles??formats.reduce((sum,[format,n])=>sum+(/^(CSV|TSV|TXT|PARQUET|JSON|JSONL|NDJSON|XLSX?|XLSV|FEATHER|ARROW|DBN|HDF5?|H5|DB|SQLITE|DAT|PQ)$/i.test(format)?n:0),0);
    const download=document.createElement('form');download.method='post';download.action=endpoint;
    for(const [name,value] of Object.entries({operation:'data-download',id:r.id})){
      const input=document.createElement('input');input.type='hidden';input.name=name;input.value=value;download.append(input);
    }
    download.append(node('button','Download original ZIP'));
    const actions=node('div',''),remove=node('button','Delete archive');
    actions.className='archive-actions';remove.type='button';remove.onclick=()=>confirmArchive([r]);actions.append(download,remove);
    item.append(head,node('strong',dataFiles+' data file'+(dataFiles===1?'':'s')),node('p',Math.ceil(r.bytes/1024).toLocaleString()+' KiB · '+r.created+' UTC · '+formats.map(([ext,n])=>n+' '+ext).join(', ')),body,actions);
    return {item,box,names:[r.name,...examples].join('\n').toLowerCase()};
  }
  async function refresh(){
    if(!['#data','#historical-data'].includes(location.hash))return;
    const request=++revision;
    try{
      const next=await post('data-list');if(request!==revision)return;
      const ids=new Set(next.map(r=>r.id));
      for(const id of cards.keys())if(!ids.has(id)){cards.delete(id);chosen.delete(id);}
      for(const r of next)if(!cards.has(r.id))cards.set(r.id,archiveCard(r));
      records=next.sort((a,b)=>archiveNames.compare(a.name,b.name));
      library.replaceChildren(...records.map(r=>cards.get(r.id).item));filterArchives();
    }catch(e){if(request===revision)count.textContent='Could not load saved archives. '+e.message;}
  }
  async function upload(selection){
    if(field.disabled)return;
    const files=Array.from(selection).filter(file=>/\.zip$/i.test(file.name));
    const skipped=selection.length-files.length;
    const notice=skipped?' Skipped '+skipped+' non-ZIP item'+(skipped===1?'.':'s.'):'';
    if(!files.length){msg.textContent='Choose or drop ZIP files only.'+notice;return;}
    const submit=form.querySelector('button');field.disabled=submit.disabled=true;meter.hidden=false;let saved=0;
    try{for(const file of files){
      msg.textContent='Uploading '+file.name+'…';meter.max=file.size;meter.value=0;
      const {id,partBytes}=await post('data-start',{name:file.name,bytes:file.size});
      try{
        for(let start=0,part=1;start<file.size;start+=partBytes,part++){
          const end=Math.min(start+partBytes,file.size);
          let sent=false;
          for(let attempt=0;attempt<3&&!sent;attempt++){
            try{const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/vnd.rich.zip-part; id='+id+'; part='+part},body:file.slice(start,end)});
              if(!response.ok)throw Error((await response.text()).slice(0,200));sent=true;}
            catch(e){if(attempt===2)throw e;await new Promise(resolve=>setTimeout(resolve,500*(attempt+1)));}
          }
          meter.value=end;
        }
        await post('data-finish',{id});saved++;
      }catch(e){await post('data-cancel',{id}).catch(()=>{});throw e;}
    }
    msg.textContent=saved+' archive'+(saved===1?'':'s')+' saved.'+notice;field.value='';
    }catch(e){msg.textContent='Saved '+saved+' of '+files.length+'. Upload stopped: '+e.message;}
    finally{if(saved)await refresh();field.disabled=submit.disabled=false;meter.hidden=true;}
  };
  form.onsubmit=event=>{event.preventDefault();upload(field.files);};
  form.ondragover=event=>{
    if(!Array.from(event.dataTransfer.types).includes('Files'))return;
    event.preventDefault();event.dataTransfer.dropEffect=field.disabled?'none':'copy';form.classList.toggle('dragging',!field.disabled);
  };
  form.ondragleave=event=>{if(!form.contains(event.relatedTarget))form.classList.remove('dragging');};
  form.ondrop=event=>{event.preventDefault();form.classList.remove('dragging');upload(event.dataTransfer.files);};
  document.querySelector('#data-refresh').onclick=refresh;window.addEventListener('hashchange',refresh);refresh();
}
export { dataPanel, installData };
