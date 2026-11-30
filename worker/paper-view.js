const paperPanel=`<div class="panel" id="paper"><h2>Forward paper tests</h2>
<p>Freeze a ranked rule for a symbol, then submit completed candles as they arrive. Signals use the latest available close. A paper order may fill only at a later candle open after the decision was recorded. Orders expire after two candle intervals.</p>
<form id="paper-enroll"><label>Ranked configuration<select name="candidateId" required></select></label>
<label>Stock symbol<input name="symbol" placeholder="e.g. NSE:RELIANCE" required maxlength="40"></label>
<details><summary>Warm-up and CSV format</summary><p>Use the selected candle interval. The timestamp is the candle open in UTC, such as 2026-01-05T09:15:00Z. OHLC prices and volume must be numeric. Submit up to 500 rows at a time. Each study holds 4,000 candles. Signals begin after 220 candles.</p>
<label>Historical warm-up CSV (optional)<textarea name="csv" rows="4" placeholder="timestamp,open,high,low,close,volume"></textarea></label></details><button>Start paper test</button></form>
<h3>Saved paper tests</h3><select id="paper-studies" aria-label="Saved paper test"></select><p id="paper-summary"></p>
<form id="paper-feed" hidden><label>Completed candles for this symbol and timeframe<textarea name="csv" rows="4" required placeholder="timestamp,open,high,low,close,volume"></textarea></label><button>Submit observations</button></form>
<p id="paper-status" role="status"></p><div id="paper-log" class="table-wrap"></div></div>`;
function installPaper(){
 const enroll=document.getElementById('paper-enroll'),feed=document.getElementById('paper-feed'),studies=document.getElementById('paper-studies');
 const message=document.getElementById('paper-status'),summary=document.getElementById('paper-summary'),log=document.getElementById('paper-log');
 const call=(operation,extras={})=>api('',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation,...extras})});
 const iso=t=>new Date(t).toISOString(),num=n=>Number(n).toFixed(2);
 function display(s){
   log.replaceChildren();feed.hidden=!s;
   if(!s){summary.textContent='No paper test selected.';return;}
   summary.textContent=s.symbol+' · '+s.name+' · '+s.timeframe+'m · enrolled '+iso(s.enrolled)+'. '+s.feed+'. '+s.forwardBars+' forward candles, '+s.seedCount+' warm-up candles. Last candle opened '+(s.lastBar?iso(s.lastBar):'—')+'. Equity '+num(s.equity)+' on 100,000 starting capital ('+num(s.net)+'%). '+(s.barCount<220?(220-s.barCount)+' more candles needed for signals.':'')+' Frozen settings: '+s.parameters.join(' / ')+'. Allocation 95%, fee 5 bps per side.';
   if(!s.fills.length){log.textContent='No simulated fills recorded.';return;}
   const table=document.createElement('table'),head=table.createTHead().insertRow();
   for(const label of ['Side','Signal close (UTC)','Decision saved (UTC)','Fill open (UTC)','Signal close price','Fill price','Quantity','Fee','Closed trade P&L']){const th=document.createElement('th');th.textContent=label;head.append(th);}
   const body=table.createTBody();
   for(const f of [...s.fills].reverse()){
    const row=body.insertRow();
    for(const v of [f.side,iso(f.signalClose),iso(f.decisionUtc),iso(f.time),num(f.signalPrice),num(f.price),f.quantity.toFixed(4),num(f.fee),f.netAmount===null?'—':num(f.netAmount)])row.insertCell().textContent=v;
   }
   log.append(table);
 }
 async function refresh(selected){
   const data=await call('paper-list'),choice=enroll.elements.candidateId.value;
   enroll.elements.candidateId.replaceChildren(...data.candidates.map(c=>new Option(c.name+' · '+c.timeframe+'m · '+c.parameters.join(' / '),String(c.id))));
   if(data.candidates.some(c=>String(c.id)===choice))enroll.elements.candidateId.value=choice;
   studies.replaceChildren(...data.trials.map(r=>new Option(r.symbol+' · #'+r.candidateId+' · '+r.enrollment,r.id)));
   if(selected && data.trials.some(r=>r.id===selected))studies.value=selected;
   const id=studies.value;const s=id?await call('paper-read',{id}):null;if(id===studies.value)display(s);
 }
 async function action(form,fn){
   const btn=form?.querySelector('button');if(btn)btn.disabled=true;
   try{message.textContent='';await fn();}catch(e){message.textContent=e.message;}finally{if(btn)btn.disabled=false;}
 }
 enroll.onsubmit=e=>{e.preventDefault();action(enroll,async()=>{const s=await call('paper-enroll',{candidateId:Number(enroll.elements.candidateId.value),symbol:enroll.elements.symbol.value,csv:enroll.elements.csv.value});await refresh(s.id);message.textContent='Frozen paper test saved.';});};
 feed.onsubmit=e=>{e.preventDefault();action(feed,async()=>{const id=studies.value,s=await call('paper-append',{id,csv:feed.elements.csv.value});if(studies.value===id){display(s);feed.reset();message.textContent='Observations saved.';}});};
 studies.onchange=()=>action(null,async()=>{const id=studies.value;const s=id?await call('paper-read',{id}):null;if(id===studies.value)display(s);});
 function onGuide(){if(location.hash==='#strategies')action(null,()=>refresh(studies.value));}
 window.addEventListener('hashchange',onGuide);onGuide();
}
export { paperPanel, installPaper };
