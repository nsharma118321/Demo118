import { candidate, experiment } from './search.js';

const paperWarmup=220;
const paperBarLimit=4000;
function paperParse(csv,frame,now){
  if(typeof csv!=='string'||csv.length>180000)throw Error('Use up to 500 OHLCV rows per submission.');
  const lines=csv.trim().split(/\r?\n/);
  if(lines.shift()?.trim().toLowerCase()!=='timestamp,open,high,low,close,volume')throw Error('Expected timestamp,open,high,low,close,volume header.');
  if(!lines.length||lines.length>500)throw Error('Provide between 1 and 500 completed candles.');
  let previous=0;
  return lines.map((line,i)=>{
    const cells=line.split(',').map(s=>s.trim());
    const [stamp,...values]=cells;
    const time=Date.parse(stamp),numbers=values.map(Number);
    const [open,high,low,close,volume]=numbers;
    if(cells.length!==6||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00Z$/.test(stamp)||!Number.isFinite(time)||new Date(time).toISOString().replace('.000','')!==stamp||
      values.some(v=>!v)||numbers.some(n=>!Number.isFinite(n)||Math.abs(n)>1e14)||low<=0||low>Math.min(open,close)||high<Math.max(open,close)||volume<0||
      time+frame*60000>now||time<previous||previous&&time-previous<frame*60000)throw Error('Invalid, overlapping or unfinished candle at CSV row '+(i+2)+'. Use UTC candle open times.');
    previous=time;
    return [time,...numbers];
  });
}
function paperSummary(state,now){
  const {bars,...details}=state,latest=bars.at(-1);
  const barCount=bars.length,forwardBars=barCount-state.seedCount,age=latest?now-latest[0]-state.timeframe*60000:null;
  const feed=!forwardBars?'Awaiting post-enrollment candles':age>2*state.timeframe*60000?'No recent candles; check session hours or feed':'Recent candles received';
  const equity=state.cash+state.units*(latest?.[4]??0);
  return {...details,barCount,forwardBars,feed,equity,lastBar:latest?.[0]??null,net:100*(equity/100000-1)};
}
function paperDecision(state,received){
  if(state.bars.length<paperWarmup)return null;
  const c=candidate(state.candidateId);
  const bars=state.bars.map(([time,open,high,low,close,volume])=>({time,open,high,low,close,volume}));
  const last=bars.at(-1);
  if(received-(last.time+state.timeframe*60000)>state.timeframe*60000)return null;
  const flags=c.variants.map(v=>{
    let on=false;
    for(let i=0;i<bars.length;i++){const direction=v.signal(bars,i);if(direction)on=direction>0;}
    return on;
  });
  return {recorded:received,signalClose:last.time+state.timeframe*60000,reference:last.close,long:flags.every(Boolean),flags};
}
function paperUpdate(state,incoming,now){
  if(state.experiment!==experiment)throw Error('This paper test uses an earlier strategy version. Its saved records remain available.');
  const previous=state.bars.at(-1)?.[0]??0;
  const firstNew=incoming.findIndex(bar=>bar[0]>previous);
  const overlaps=firstNew<0?incoming:incoming.slice(0,firstNew);
  if(overlaps.length){
    const stored=new Map(state.bars.map(row=>[row[0],row]));
    if(overlaps.some(row=>JSON.stringify(row)!==JSON.stringify(stored.get(row[0]))))throw Error('An existing candle differs from this submission.');
  }
  if(firstNew<0)return false;
  const novel=incoming.slice(firstNew);
  if(novel[0][0]<state.enrolled||previous && novel[0][0]<previous+state.timeframe*60000)throw Error('New observations must begin after enrollment and after the last stored candle.');
  if(novel.length+state.bars.length>paperBarLimit)throw Error('This 4,000-candle paper study is full. Start a new study to continue.');
  const prior=state.decision;
  if(prior){
    const fill=novel.find(row=>row[0]>=prior.recorded);
    if(fill){
      // Expire signals spanning a feed gap instead of fabricating an execution across it.
      if(fill[0]-prior.signalClose<=2*state.timeframe*60000 && prior.long!==Boolean(state.units)){
        const price=fill[1],side=prior.long?'Buy':'Sell',rate=state.feeBps/10000;
        const units=prior.long?state.cash*state.allocation/(price*(1+rate)):state.units;
        const value=units*price,fee=value*rate;
        if(prior.long){state.entryCost=value+fee;state.cash-=state.entryCost;state.units=units;}
        else{state.cash+=value-fee;state.units=0;}
        state.fills.push({side,signalClose:prior.signalClose,decisionUtc:prior.recorded,time:fill[0],price,quantity:units,fee,netAmount:prior.long?null:value-fee-state.entryCost,signalPrice:prior.reference,componentStates:prior.flags});
      }
      state.decision=null;
    }
  }
  state.bars.push(...novel);
  if(!state.decision)state.decision=paperDecision(state,now);
  return true;
}
async function paperAction(input,env,scope){
  if(typeof scope!=='string'||!scope)throw Error('Missing dataset scope.');
  const db=env.DB,now=Date.now();
  if(input.operation==='paper-list'){
    const trials=(await db.prepare('SELECT id,symbol,candidate AS candidateId,enrollment FROM paper_trials WHERE scope=? ORDER BY enrollment DESC').bind(scope).all()).results;
    const leaders=(await db.prepare('SELECT id FROM checker_scores WHERE experiment=? AND score IS NOT NULL ORDER BY score DESC,id LIMIT 30').bind(experiment).all()).results;
    return {trials,candidates:leaders.map(({id})=>{const c=candidate(id);return {id,name:c.name,timeframe:c.timeframe,parameters:c.parameters};})};
  }
  if(input.operation==='paper-enroll'){
    const symbol=String(input.symbol??'').trim().toUpperCase();
    if(!/^[A-Z0-9][A-Z0-9.:_^&/-]{0,39}$/.test(symbol))throw Error('Enter a stock symbol of up to 40 characters.');
    if(!Number.isInteger(input.candidateId))throw Error('Choose a ranked candidate.');
    const c=candidate(input.candidateId);
    if(!await db.prepare('SELECT 1 FROM checker_scores WHERE experiment=? AND id=? AND score IS NOT NULL').bind(experiment,input.candidateId).first())throw Error('Choose a tested candidate with an eligible score.');
    const bars=input.csv?.trim()?paperParse(input.csv,c.timeframe,now):[];
    const state={id:crypto.randomUUID(),enrolled:now,experiment,candidateId:input.candidateId,name:c.name,parameters:c.parameters,symbol,timeframe:c.timeframe,
      feeBps:5,allocation:.95,seedCount:bars.length,bars,cash:100000,units:0,entryCost:0,fills:[],decision:null};
    state.decision=paperDecision(state,now);
    await db.prepare('INSERT INTO paper_trials(id,scope,enrollment,symbol,candidate,state) VALUES (?,?,?,?,?,?)').bind(state.id,scope,new Date(now).toISOString(),symbol,input.candidateId,JSON.stringify(state)).run();
    return paperSummary(state,now);
  }
  if(!['paper-read','paper-append'].includes(input.operation)||typeof input.id!=='string')throw Error('Invalid paper test request.');
  const saved=await db.prepare('SELECT state,revision FROM paper_trials WHERE scope=? AND id=?').bind(scope,input.id).first();
  if(!saved)throw Error('Paper test unavailable.');
  const state=JSON.parse(saved.state);
  if(input.operation==='paper-append' && paperUpdate(state,paperParse(input.csv,state.timeframe,now),now)){
    const result=await db.prepare('UPDATE paper_trials SET state=?, revision=revision+1 WHERE scope=? AND id=? AND revision=?').bind(JSON.stringify(state),scope,input.id,saved.revision).run();
    if(result.meta.changes!==1)throw Error('New observations arrived concurrently. Retry this submission.');
  }
  return paperSummary(state,now);
}
export { paperAction, paperParse, paperUpdate };
