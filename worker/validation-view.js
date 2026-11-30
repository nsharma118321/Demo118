const validationPanel = `<div class="panel" id="validation" aria-labelledby="validation-title">
<div class="section-head"><div><h2 id="validation-title">Walk-forward validation</h2>
<p>Freeze a shortlist, select settings on earlier synthetic windows, and see how the selected strategy performs on an untouched final window.</p></div>
<button type="button" id="validation-run" disabled>Freeze shortlist and validate</button></div>
<p id="validation-status" role="status"></p>
<div id="validation-study"></div>
<div id="validation-audit" tabindex="-1" aria-label="Strategy trade inspection"></div>
</div>`;

function installValidation(){
  const el=(tag,text)=>{const node=document.createElement(tag);if(text!=null)node.textContent=text;return node;};
  const byId=id=>document.getElementById(id);
  const run=byId('validation-run'), status=byId('validation-status'), studyBody=byId('validation-study'), auditBody=byId('validation-audit');
  const numeric=n=>Number.isFinite(n)?n.toLocaleString(undefined,{maximumFractionDigits:2,minimumFractionDigits:2}):'—';
  const pct=n=>Number.isFinite(n)?numeric(n)+'%':'—';
  const minute=n=>Number.isFinite(n)?Number(n).toLocaleString():'—';
  const post=(operation,extra={})=>api('',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation,...extra})});
  let busy=false, loaded=false, study=null, auditRequest=0;
  function table(headers,rows){
    const wrap=el('div'), t=el('table'), head=t.createTHead().insertRow(), body=t.createTBody();
    wrap.className='table-wrap';wrap.append(t);
    for(const h of headers){const th=el('th',h);th.scope='col';head.append(th);}
    for(const values of rows){const tr=body.insertRow();for(const v of values){const cell=tr.insertCell();if(v instanceof Node)cell.append(v);else cell.textContent=v;}}
    return wrap;
  }
  function action(label,fn){const b=el('button',label);b.type='button';b.onclick=fn;return b;}
  function draw(canvas,bars,trade,frame){
    const ctx=canvas.getContext('2d');
    const range=bars.filter(b=>b.time>=trade.entryTime-10*frame&&b.time<=trade.exitTime+10*frame);
    if(!ctx||!range.length){canvas.hidden=true;return;}
    const w=canvas.width,h=canvas.height,left=60,right=w-16,top=30,bottom=h-32;
    const low=Math.min(...range.map(b=>b.low),trade.entryPrice,trade.exitPrice),high=Math.max(...range.map(b=>b.high),trade.entryPrice,trade.exitPrice);
    const step=(right-left)/range.length, x=i=>left+(i+.5)*step;
    const y=p=>bottom-(p-low)/(high-low||1)*(bottom-top);
    ctx.font='13px system-ui';ctx.textBaseline='middle';
    for(let i=0;i<4;i++){
      const price=low+(high-low)*i/3, py=y(price);
      ctx.fillStyle='#bdcdd0';ctx.textAlign='right';ctx.fillText(numeric(price),left-6,py);
      ctx.strokeStyle='#30434a';ctx.beginPath();ctx.moveTo(left,py);ctx.lineTo(right,py);ctx.stroke();
    }
    range.forEach((b,i)=>{
      ctx.strokeStyle=ctx.fillStyle=b.close>=b.open?'#9ce0c3':'#e89b89';
      ctx.beginPath();ctx.moveTo(x(i),y(b.high));ctx.lineTo(x(i),y(b.low));ctx.stroke();
      const width=Math.max(.7,Math.min(13,step*.65));
      ctx.fillRect(x(i)-width/2,Math.min(y(b.open),y(b.close)),width,Math.max(1,Math.abs(y(b.close)-y(b.open))));
    });
    for(const [label,time,price,color] of [['Entry',trade.entryTime,trade.entryPrice,'#b7c9ff'],['Exit',trade.exitTime,trade.exitPrice,'#f1cc8c']]){
      const index=Math.max(0,Math.min(range.length-1,Math.floor((time-range[0].time)/frame)));
      const px=x(index),py=y(price), above=label==='Exit', markerY=above?py-7:py+7;
      ctx.fillStyle=color;ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(px-5,markerY);ctx.lineTo(px+5,markerY);ctx.fill();
      ctx.textAlign=px<left+25?'left':px>right-25?'right':'center';ctx.fillText(label,px,markerY+(above?-10:10));
    }
    ctx.fillStyle='#bdcdd0';ctx.textAlign='left';ctx.fillText('Minute '+minute(range[0].time),left,h-12);
    ctx.textAlign='right';ctx.fillText('Minute '+minute(range[range.length-1].time),right,h-12);
  }
  function inspectTrade(container,audit,t,index){
    container.replaceChildren(el('h4','Trade '+(index+1)+' · '+audit.symbol+' · '+audit.timeframe+'m'));
    container.append(el('p','Entry '+numeric(t.entryPrice)+' at minute '+minute(t.entryTime)+' · Exit '+numeric(t.exitPrice)+' at minute '+minute(t.exitTime)+' · '+t.exitReason));
    container.append(el('p','Invested '+numeric(t.invested)+' · Fees '+numeric(t.fees)+' · Net '+numeric(t.netAmount)+' ('+pct(t.netPct)+') in simulated capital units.'));
    const fields=[];
    for(const [side,time,signals] of [['Entry',t.entrySignalTime,t.entrySignals],['Exit',t.exitSignalTime,t.exitSignals]]){
      for(const s of signals||[])fields.push([side,minute(time),s.name,String(s.event),String(s.state),Object.entries(s.values||{}).map(([key,value])=>key+" "+numeric(value)).join(" ? ")]);
    }
    if(fields.length)container.append(table(['Decision','Signal minute','Indicator rule','Signal','Position state','Indicator readings'],fields));
    const chart=el('canvas');chart.width=900;chart.height=260;chart.setAttribute('role','img');
    chart.setAttribute('aria-label','Candlesticks for trade '+(index+1)+'. Entry '+numeric(t.entryPrice)+' at simulated minute '+minute(t.entryTime)+', exit '+numeric(t.exitPrice)+' at minute '+minute(t.exitTime)+'.');
    container.append(chart);draw(chart,audit.candles,t,audit.timeframe);
  }
  function renderAudit(audit,title){
    auditBody.replaceChildren(el('h3',title),el('h4',audit.name+' · '+audit.timeframe+'m'),el('p',audit.parameters.join(' · ')));
    auditBody.append(el('p',audit.symbol+' · Seed '+audit.seed+' · Simulated minutes '+minute(audit.from)+'–'+minute(audit.to)));
    const rows=[{name:'Selected strategy',...audit.metrics},...audit.comparisons].map(r=>[r.name,pct(r.net),pct(r.dd),r.trades,pct(r.exposure)]);
    auditBody.append(table(['Portfolio or execution rule','Net return','Max drawdown','Trades','Time invested'],rows),el('h4','Trade ledger'));
    if(!audit.ledger.length){auditBody.append(el('p','No trades closed in this window.'));return;}
    const label=el('label','Inspect a trade '), select=el('select'), detail=el('div');
    audit.ledger.forEach((t,i)=>{const opt=el('option',(i+1)+'. Minute '+minute(t.entryTime)+'–'+minute(t.exitTime)+' · '+pct(t.netPct));opt.value=String(i);select.append(opt);});
    select.onchange=()=>inspectTrade(detail,audit,audit.ledger[select.selectedIndex],select.selectedIndex);
    label.append(select);auditBody.append(label,detail);inspectTrade(detail,audit,audit.ledger[0],0);
  }
  async function openAudit(id){
    if(!Number.isSafeInteger(id)||id<0)return;
    const request=++auditRequest;
    auditBody.replaceChildren(el('p','Loading strategy trades…'));auditBody.focus();
    try{const {audit}=await post('validation-audit',{candidateId:id});if(request===auditRequest)renderAudit(audit,'Synthetic screening replay');}
    catch(e){if(request===auditRequest)auditBody.replaceChildren(el('p','Trade inspection unavailable. '+e.message));}
  }
  const tradesTitle=byId('strategy-trades-title'), tradesLedger=byId('strategy-trades-ledger');
  let tradesRequest=0;
  async function loadTradePage(){
    const request=++tradesRequest;
    if(!location.hash.startsWith('#strategy-trades/'))return;
    const match=location.hash.match(/^#strategy-trades\/(\d+)$/);
    const id=match?Number(match[1]):NaN;
    tradesTitle.textContent='Strategy trades';
    if(!Number.isSafeInteger(id)){
      tradesLedger.replaceChildren(el('p','This strategy link is invalid.'));
      return;
    }
    const loading=el('p','Loading strategy trades…');loading.setAttribute('role','status');
    tradesLedger.replaceChildren(loading);
    try{
      const {audit}=await post('validation-audit',{candidateId:id});
      if(request!==tradesRequest)return;
      tradesTitle.textContent=audit.name+' · '+audit.timeframe+'m';
      tradesLedger.replaceChildren(el('h2','Trades'),el('p',audit.parameters.join(' · ')),
        el('p','Synthetic screening replay · '+audit.symbol+' · Seed '+audit.seed+
          ' · Simulated minutes '+minute(audit.from)+'–'+minute(audit.to)));
      if(!audit.ledger.length){
        tradesLedger.append(el('p','No trades closed in this window.'));
        return;
      }
      const detail=el('div');
      const rows=audit.ledger.map((trade,index)=>[
        index+1,minute(trade.entryTime),numeric(trade.entryPrice),minute(trade.exitTime),numeric(trade.exitPrice),
        pct(trade.netPct),trade.exitReason,
        action('Details',()=>inspectTrade(detail,audit,trade,index))
      ]);
      tradesLedger.append(table(['Trade','Entry minute','Entry price','Exit minute','Exit price','Net return','Exit reason','Inspection'],rows),detail);
    }catch(error){
      if(request===tradesRequest)tradesLedger.replaceChildren(el('p','Trade inspection unavailable. '+error.message));
    }
  }
  window.addEventListener('hashchange',loadTradePage);loadTradePage();
  function renderStudy(){
    studyBody.replaceChildren();
    if(!study){status.textContent='No frozen study yet.';return;}
    status.textContent=study.evidence+' · Frozen '+study.created;
    const details=el('details'),shortlist=el('summary','Frozen shortlist ('+study.shortlist.length+')');
    details.append(shortlist,table(['Screening replay','Candles','Screen score','Settings'],study.shortlist.map(s=>[action(s.name,()=>openAudit(s.id)),s.timeframe+'m',numeric(s.screenScore),s.parameters.join(' · ')])));
    const h=study.holdout;
    studyBody.append(el('p',study.method),details,el('h3','Walk-forward windows'),
      table(['Window','Selected strategy','Candles','Net return','Buy and hold','Max drawdown','Trades','Time invested'],study.folds.map(f=>[f.label,f.winner.name,f.winner.timeframe+'m',pct(f.net),pct(f.buyHoldNet),pct(f.dd),f.trades,pct(f.exposure)])),
      el('h3','Final holdout'),el('p',h.qualifies?'The selected strategy met the study criteria.':'The selected strategy did not meet the study criteria.'),
      action('Inspect final holdout trades',()=>{auditRequest++;renderAudit(h,'Synthetic final holdout');auditBody.focus();}));
    if(!auditRequest)renderAudit(h,'Synthetic final holdout');
  }
  async function loadStudy(create){
    if(busy||(!create && (loaded||location.hash!=='#strategies')))return;
    busy=true;run.disabled=true;status.textContent=create?'Running frozen validation…':'Loading saved validation…';
    try{const result=await post(create?'validation-run':'validation-read');study=result.study;loaded=true;renderStudy();}
    catch(e){status.textContent='Validation unavailable. '+e.message;loaded=false;}
    finally{busy=false;run.disabled=!!study;run.hidden=!!study;}
  }
  run.onclick=()=>loadStudy(true);
  window.addEventListener('hashchange',()=>loadStudy(false));loadStudy(false);
}
export { validationPanel, installValidation };
