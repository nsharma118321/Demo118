import { candidate, experiment, market, positions } from './search.js';

const studyVersion=experiment+'-walk-forward-1';
const walkSeed=27469, holdoutSeed=93871;
const testStart=6600, testEnd=12000;
const baseExecution={fee:.0005,slip:0,lag:1};
const stressExecution={fee:.001,slip:.0005,lag:2};

function runWindow(m,frame,states,from,to,execution=baseExecution,audit=false){
  const start=from/frame,end=to/frame,ledger=[];
  let cash=100000,units=0,entry=null,wins=0,trades=0,inMarket=0,dd=0,peak=cash;
  function sell(i,signalIndex,raw,forced){
    const price=raw*(1-execution.slip),gross=units*price,fee=gross*execution.fee;
    const proceeds=gross-fee,netAmount=proceeds-entry.invested;
    cash+=proceeds;trades++;wins+=Number(netAmount>0);
    if(audit)ledger.push({...entry,exitIndex:forced?null:signalIndex,exitTime:m.bars[i].time+(forced?frame:0),exitPrice:price,exitFee:fee,fees:entry.entryFee+fee,netAmount,netPct:100*netAmount/entry.invested,exitReason:forced?'End of test window':'Consensus ended'});
    units=0;entry=null;
  }
  for(let i=start;i<end;i++){
    const b=m.bars[i],signalIndex=i-execution.lag;
    const long=states.every(line=>line[signalIndex]===1);
    if(units&&!long)sell(i,signalIndex,b.open,false);
    else if(!units&&long){
      const invested=cash*.95,price=b.open*(1+execution.slip);
      units=invested/(price*(1+execution.fee));cash-=invested;
      entry={entryTime:b.time,entryIndex:signalIndex,entryPrice:price,invested,quantity:units,entryFee:units*price*execution.fee};
    }
    if(units)inMarket++;
    if(i===end-1&&units)sell(i,signalIndex,b.close,true);
    const equity=cash+units*b.close;peak=Math.max(peak,equity);dd=Math.max(dd,100*(1-equity/peak));
  }
  return {net:100*(cash/100000-1),dd,trades,wins,exposure:100*inMarket/(end-start),ledger};
}
function measured(c,seed,from,to){
  const m=market(seed,c.timeframe);
  const {ledger,...metrics}=runWindow(m,c.timeframe,c.variants.map(v=>positions(m,v)),from,to);
  return metrics;
}
function auditCandidate(id,seed){
  const c=candidate(id),frame=c.timeframe,m=market(seed,frame);
  const lines=c.variants.map(v=>positions(m,v));
  const args=[testStart,testEnd];
  const {ledger,...metrics}=runWindow(m,frame,lines,...args,baseExecution,true);
  function compare(name,states,execution){
    const {ledger:unused,...summary}=runWindow(m,frame,states,...args,execution);
    return {name,...summary};
  }
  const components=c.name.split(' + ');
  const comparisons=c.variants.map((v,i)=>compare(components[i],[lines[i]]));
  comparisons.push(compare('Buy and hold (95%)',[]),{name:'Cash',net:0,dd:0,trades:0,wins:0,exposure:0},
    compare('Stress: 10 bps fees + 5 bps slippage each side; one extra bar delay',lines,stressExecution));
  const indices=new Set(ledger.flatMap(t=>[t.entryIndex,t.exitIndex]).filter(Number.isInteger));
  const values=c.variants.map(v=>v.readings(m.bars,indices));
  function signals(i){
    if(i===null)return [];
    return c.variants.map((v,j)=>({name:components[j],event:v.signal(m.bars,i),state:lines[j][i],values:values[j].get(i)||{}}));
  }
  for(const t of ledger){
    t.entrySignals=signals(t.entryIndex);t.exitSignals=signals(t.exitIndex);
    t.entrySignalTime=m.bars[t.entryIndex].time+frame;
    t.exitSignalTime=t.exitIndex===null?null:m.bars[t.exitIndex].time+frame;
    delete t.entryIndex;delete t.exitIndex;
  }
  const candles=m.bars.slice(testStart/frame-2,testEnd/frame);
  return {id,name:c.name,timeframe:frame,parameters:c.parameters,symbol:'SYN-'+seed,seed,from:testStart,to:testEnd,metrics,comparisons,ledger,candles};
}
function makeStudy(row){
  const shortlist=JSON.parse(row.shortlist);
  const options=shortlist.map(s=>({id:s.id,config:candidate(s.id),prior:[]}));
  function merit(o){
    if(!o.prior.length)return shortlist.find(s=>s.id===o.id).screenScore;
    if(o.prior.every(x=>!x.trades))return -Infinity;
    return Math.min(...o.prior.map(x=>x.net))-Math.max(...o.prior.map(x=>x.dd));
  }
  function winner(){return options.reduce((a,b)=>merit(b)>merit(a)?b:a);}
  const folds=[];
  for(let from=testStart;from<testEnd;from+=1800){
    const selected=winner(),to=from+1800;
    for(const option of options)option.prior.push(measured(option.config,walkSeed,from,to));
    const c=selected.config;
    const buyHold=runWindow(market(walkSeed,c.timeframe),c.timeframe,[],from,to);
    folds.push({label:'Minutes '+from+'–'+to,from,to,winner:{id:selected.id,name:c.name,timeframe:c.timeframe},...selected.prior.at(-1),buyHoldNet:buyHold.net});
  }
  const finalist=winner(),holdout=auditCandidate(finalist.id,holdoutSeed);
  const baselines=holdout.comparisons.slice(0,-1);
  if(finalist.config.variants.length===1)baselines.shift();
  holdout.qualifies=holdout.metrics.trades>=5&&holdout.metrics.dd<=20&&holdout.comparisons.at(-1).net>0&&baselines.every(b=>holdout.metrics.net>b.net);
  return {id:row.id,created:row.created,evidence:'Synthetic validation',shortlist,folds,holdout,
    method:'Snapshot of up to eight eligible screening leaders. Three successive 1,800-minute folds use synthetic seed '+walkSeed+'. At each cutoff, select using only completed folds (worst return minus worst drawdown; retain screening order on ties). The first selection uses screening rank. A separate seed is reserved for the final frozen configuration. Each period starts flat with 100,000 units, 95% allocation and five basis points of fees per side. Holdout qualification requires five trades, at most 20% drawdown, positive stressed return and higher net return than cash, buy-and-hold and every standalone component of a combination. All changes to live positions occur at open after a completed decision candle, with liquidation at the window’s last close. Times are synthetic minute offsets.'};
}
async function validationAction(input,env){
  const db=env.DB;
  if(input.operation==='validation-audit'){
    const id=input.candidateId;
    candidate(id);
    const scored=await db.prepare('SELECT id FROM checker_scores WHERE experiment=? AND id=?').bind(experiment,id).first();
    if(!scored)throw Error('This configuration has no saved screening result.');
    return {audit:{...auditCandidate(id,118),evidence:'Synthetic screening replay'}};
  }
  if(!['validation-read','validation-run'].includes(input.operation))throw Error('Unknown validation operation.');
  const read=()=>db.prepare('SELECT id,created,shortlist,result FROM validation_studies WHERE id=?').bind(studyVersion).first();
  let row=await read();
  if(row?.result)return {study:JSON.parse(row.result)};
  if(input.operation==='validation-read')return {study:null};
  if(!row){
    const rows=await db.prepare('SELECT id,score FROM checker_scores WHERE experiment=? AND score IS NOT NULL ORDER BY score DESC,id LIMIT 8').bind(experiment).all();
    if(!rows.results.length)throw Error('The checker needs a ranked candidate first.');
    const shortlist=rows.results.map(({id,score})=>{const {name,timeframe,parameters}=candidate(id);return {id,name,timeframe,parameters,screenScore:score};});
    await db.prepare('INSERT INTO validation_studies(id,shortlist) VALUES (?,?) ON CONFLICT(id) DO NOTHING').bind(studyVersion,JSON.stringify(shortlist)).run();
    row=await read();
  }
  const study=makeStudy(row);
  await db.prepare('UPDATE validation_studies SET result=? WHERE id=? AND result IS NULL').bind(JSON.stringify(study),studyVersion).run();
  return {study};
}
export { validationAction, auditCandidate, runWindow };
