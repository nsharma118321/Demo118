const checkerPanel = `<div class="panel" id="checker"><div class="section-head"><h2>Strategy checker</h2><button id="reload-checker" type="button">Refresh rankings</button></div>
<p id="checker-progress" role="status">Loading saved progress…</p>
<p>Every eligible signal is tested alone and in combinations, using one setting per signal. A combination holds a long position while all its signals are bullish. Candles are aggregated from the same synthetic minute prices at 3, 5, 15 and 30 minutes.</p>
<p>Ranked by the weakest of three synthetic scenario returns minus the largest closing-equity drawdown, in percentage points. Each scenario must have at least two closed trades. The search uses these same scenarios for selection. Independent market validation is still needed.</p>
<div class="table-wrap"><table><thead><tr><th>Strategy and settings</th><th>Candles</th><th>Score</th><th>Mean net return</th><th>Worst return</th><th>Max drawdown</th><th>Trades</th><th>Win rate</th></tr></thead><tbody id="checker-rows"></tbody></table></div>
<details><summary>Execution and coverage</summary><p>95% allocation, next-open fills, 5 bps each side and liquidation at the final close. Each scenario scores the same final 5,400 synthetic minutes after 6,600 minutes of warm-up. Daily strategy rules applied to intraday bars are experimental adaptations. Price paths use a single synthetic instrument with no exchange-session calendar.</p><ul id="checker-coverage"></ul></details>
<h3>Research inbox</h3><p>Source-based discoveries awaiting implementation and testing.</p><div id="checker-discoveries"></div></div>`;
function installChecker(){
  const progress=document.getElementById('checker-progress');
  const button=document.getElementById('reload-checker');
  let pending=false;
  function element(tag,text){const el=document.createElement(tag);el.textContent=text;return el;}
  async function refresh(){
    if(pending||location.hash!=='#strategies')return;
    pending=true;button.disabled=true;
    try{
      const data=await api('',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation:'checker-status'})});
      progress.textContent=data.completed.toLocaleString()+' of '+data.total.toLocaleString()+' configurations tested. '+(data.completed===data.total?'Search complete. ':'')+(data.lastProgressUtc?'Last saved '+data.lastProgressUtc+' UTC.':'Waiting for first batch.');
      const rows=document.getElementById('checker-rows');rows.replaceChildren();
      for(const r of data.leaders){
        const row=rows.insertRow(),details=element('details','');
        const audit=element('a','Inspect trades');
        audit.href='#strategy-trades/'+r.id;audit.target='_blank';audit.rel='noopener';
        audit.setAttribute('aria-label','Inspect trades for '+r.name+' (opens in a new tab)');
        details.append(element('summary',r.name),element('p',r.parameters.join(' | ')),audit);
        row.insertCell().append(details);
        for(const value of [r.timeframe+'m',r.score.toFixed(2),r.net.toFixed(2)+'%',r.worst.toFixed(2)+'%',r.dd.toFixed(2)+'%',r.trades,(100*r.wins/r.trades).toFixed(1)+'%'])row.insertCell().textContent=value;
      }
      if(!data.leaders.length){const cell=rows.insertRow().insertCell();cell.colSpan=8;cell.textContent='No configurations meet the minimum trade count yet.';}
      document.getElementById('checker-coverage').replaceChildren(...data.excluded.map(x=>element('li',x.name+' — '+x.reason)));
      const inbox=document.getElementById('checker-discoveries');inbox.replaceChildren();
      for(const d of data.discoveries){const item=element('details',''),link=element('a','Read source');link.href=d.url;item.append(element('summary',d.name),element('p',d.rules),link);inbox.append(item);}
      if(!data.discoveries.length)inbox.textContent='No discoveries recorded yet.';
    }catch(e){progress.textContent='Rankings unavailable. '+e.message;}finally{pending=false;button.disabled=false;}
  }
  button.onclick=refresh;window.addEventListener('hashchange',refresh);
  setInterval(()=>{if(!document.hidden)refresh();},60000);refresh();
}
export { checkerPanel, installChecker };
