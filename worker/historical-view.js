function installHistorical(catalog,excluded){
  const make=(tag,text)=>{const item=document.createElement(tag);if(text!==undefined)item.textContent=text;return item;};
  const post=(operation,fields)=>api('',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation,...fields})});
  const percent=value=>Number.isFinite(value)?(value*100).toFixed(2)+'%':'—';
  window.richHistoricalControls=record=>{
    const panel=make('details'),form=make('form'),status=make('p'),output=make('div');
    status.setAttribute('role','status');
    panel.append(make('summary','Backtest historical data'),status,form,output);
    form.hidden=true;
    const history=make('div'),historyStatus=make('p'),saved=make('select'),savedLabel=make('label','Saved backtest '),open=make('button','Open saved result');
    open.type='button';savedLabel.append(saved);history.hidden=true;history.append(make('h4','Saved runs'),savedLabel,open,historyStatus);panel.insertBefore(history,output);
    let reading=false;
    async function loadHistory(selected){
      try{const {runs}=await post('data-history',{id:record.id});
        saved.replaceChildren();for(const r of runs){const opt=make('option',r.created+' / '+r.path);opt.value=r.id;saved.append(opt);}
        if(selected&&runs.some(r=>r.id===selected))saved.value=selected;
        savedLabel.hidden=open.hidden=!runs.length;
        historyStatus.textContent=runs.length?'':'No saved runs for this archive.';
      }catch(e){historyStatus.textContent='Saved runs unavailable. '+e.message;}
      history.hidden=false;
    }
    open.onclick=async()=>{
      if(reading||running||!saved.value)return;
      reading=true;open.disabled=true;run.disabled=true;status.textContent='Loading saved result?';
      try{const result=await post('data-result',{id:record.id,runId:saved.value});show(result,result.settings);status.textContent='Saved backtest opened.';}
      catch(e){status.textContent=e.message;}
      finally{reading=false;open.disabled=false;filter();}
    };
    const find=make('input');find.type='search';
    const filterLabel=make('label','Filter files ');filterLabel.append(find);
    const files=make('select'),fileLabel=make('label','Stock data file ');
    files.required=false;fileLabel.append(files);
    const fields=make('fieldset'),choices=[];
    fields.append(make('legend','Strategies'));
    function addChoice(parent,value,title){
      const label=make('label'),input=make('input');
      label.className='check';input.type='checkbox';input.value=value;input.checked=true;
      label.append(input,document.createTextNode(' '+title));parent.append(label);choices.push(input);
    }
    for(const [value,title] of [['crossover','Moving-average crossover'],['breakout','Price-channel breakout'],['momentum','Price momentum']]){
      addChoice(fields,value,title);
    }
    const research=make('details');
    research.append(make('summary','Strategy Checker rules ('+catalog.length+' configurations)'),
      make('p','Each rule runs individually at the interval in the uploaded data. Lookbacks below apply to the three configurable rules above.'));
    for(const rule of catalog)addChoice(research,rule.id,rule.name+' · '+rule.parameters);
    const unavailable=make('details'),reasons=make('ul');
    unavailable.append(make('summary','Rules unavailable in Historical Data'),reasons);
    for(const rule of excluded)reasons.append(make('li',rule.name+' · '+rule.reason));
    const toggle=make('button','Clear all strategies');toggle.type='button';
    function updateToggle(){toggle.textContent=choices.every(input=>input.checked)?'Clear all strategies':'Select all strategies';}
    toggle.onclick=()=>{
      const selectAll=!choices.every(input=>input.checked);
      for(const input of choices)input.checked=selectAll;
      updateToggle();
    };
    fields.onchange=updateToggle;fields.append(toggle,research,unavailable);
    const numbers=make('div');numbers.className='inputs';
    for(const [key,title,value,min,max] of [['capital','Starting capital',100000,1000,10000000],['costBps','Cost per side (bps)',5,0,100],['fast','Fast lookback',8,2,60],['slow','Slow lookback',24,3,160]]){
      const label=make('label',title),input=make('input');
      Object.assign(input,{type:'number',name:key,value:String(value),min:String(min),max:String(max),step:'1',required:true});
      label.append(input);numbers.append(label);
    }
    const run=make('button','Run historical backtest');run.type='submit';run.className='primary';
    const allFiles=make('button','Backtest all supported files');allFiles.type='submit';
    const matchCount=make('p');form.append(filterLabel,fileLabel,matchCount,fields,numbers,run,allFiles);
    let members=null,loading=false,running=false;
    function filter(){
      if(!members)return;
      const prior=files.value,query=find.value.trim().toLowerCase(),matches=members.filter(m=>m.path.toLowerCase().includes(query));
      files.replaceChildren();
      const visible=matches.slice(0,200);
      for(const member of visible){
        const opt=make('option',member.available?member.path:member.path+' — '+member.reason);
        opt.value=String(member.index);opt.disabled=!member.available;files.append(opt);
      }
      const selected=visible.find(m=>m.available&&String(m.index)===prior)||visible.find(m=>m.available);
      if(selected)files.value=String(selected.index);
      run.disabled=running||reading||!selected;allFiles.disabled=running||reading||!members.some(m=>m.available);
      matchCount.textContent=matches.length>visible.length?'Showing the first 200 of '+matches.length+' matching entries. Filter by filename to see more.':!selected?'No runnable files match this selection.':'';
    }
    find.oninput=filter;
    panel.ontoggle=async()=>{
      if(!panel.open||members||loading)return;
      loading=true;loadHistory();status.textContent='Reading archive directory…';
      try{
        const data=await post('data-members',{id:record.id});members=data.members;
        members.sort((a,b)=>Number(b.available)-Number(a.available));
        form.hidden=false;filterLabel.hidden=members.length<10;filter();status.textContent='';
      }catch(e){status.textContent=e.message+' Close and reopen to retry.';}
      finally{loading=false;}
    };
    function show(result,config){
      output.replaceChildren(make('h4','Historical results · '+result.path),make('p',result.rows.toLocaleString()+' candles · '+result.series.length+' instrument'+(result.series.length===1?'':'s')));
      const select=make('select'),label=make('label','Instrument '),metrics=make('div');label.append(select);
      for(const [index,series] of result.series.entries()){
        const opt=make('option',series.symbol+(series.sheet?' / '+series.sheet:''));opt.value=String(index);select.append(opt);
      }
      label.hidden=result.series.length<2;output.append(label,metrics);
      function display(){
        const series=result.series[Number(select.value)];if(!series)return;
        metrics.replaceChildren(make('h4',series.symbol+(series.sheet?' / '+series.sheet:'')),make('p',series.from+' – '+series.to+' · '+series.bars.toLocaleString()+' candles'+(series.intervalMinutes?' · observed interval '+series.intervalMinutes+' min':'')+' · '+series.gaps+' longer intervals (including session breaks)'));
        if(series.warning)metrics.append(make('p',series.warning));
        if(!series.results.length)return;
        const wrap=make('div'),table=make('table'),row=table.createTHead().insertRow();wrap.className='table-wrap';
        for(const title of ['Strategy','Settings','Net return','Max drawdown','Trades','Win rate']){const th=make('th',title);th.scope='col';row.append(th);}
        const body=table.createTBody();
        for(const r of series.results){
          const tr=body.insertRow();
          const values=r.skipped
            ? [r.name,r.parameters||'—',r.skipped,'—','—','—']
            : [r.name,r.parameters||'Custom lookbacks',percent(r.roi),percent(r.drawdown),String(r.trades),percent(r.winRate)];
          for(const value of values)tr.insertCell().textContent=value;
        }
        wrap.append(table);metrics.append(wrap);
      }
      select.onchange=display;display();
      for(const warning of result.warnings||[])output.append(make('p',warning));
      const link=make('button','Download result JSON');link.type='button';
      link.onclick=()=>{
        const url=URL.createObjectURL(new Blob([JSON.stringify({archive:record.name,settings:config,...result},null,2)],{type:'application/json'}));
        const a=make('a');a.href=url;a.download='rich-historical-backtest.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
      };output.append(link);
    }
    form.onsubmit=async e=>{
      e.preventDefault();if(running||reading)return;
      const batch=e.submitter===allFiles;
      const queue=members.filter(m=>m.available&&(batch||m.index===Number(files.value)));if(!queue.length)return;
      const config={selected:choices.filter(c=>c.checked).map(c=>c.value)};
      for(const key of ['capital','costBps','fast','slow'])config[key]=form.elements[key].valueAsNumber;
      if(!config.selected.length||config.slow<=config.fast){status.textContent='Choose at least one strategy and a slow lookback longer than the fast lookback.';return;}
      running=true;run.disabled=true;output.replaceChildren();status.textContent='Reading candles and running the selected strategies…';
      try{
        let last=null,savedCount=0;const errors=make('ul');
        for(const [i,m] of queue.entries()){
          status.textContent='Backtesting '+(i+1)+' of '+queue.length+' files: '+m.path;
          try{last=await post('data-backtest',{id:record.id,index:m.index,...config});savedCount++;}
          catch(ex){errors.append(make('li',m.path+' ? '+ex.message));}
        }
        if(last)show(last,config);if(errors.children.length)output.append(errors);
        status.textContent=savedCount+' of '+queue.length+' historical runs saved.';
        await loadHistory(last?.runId);
      }
      catch(e){status.textContent='Backtest failed. '+e.message;}
      finally{running=false;filter();}
    };
    return panel;
  };
}
export { installHistorical };
