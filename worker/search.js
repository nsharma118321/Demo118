import { researchStrategies, researchExcluded } from './signals.js';

// Version the experiment before changing any inputs, ordering or scoring.
const experiment = 'synthetic-consensus-v1';
const minutes = [3,5,15,30];
const scenarios = [118,811,3079];
const groups = [];
for (let mask=1; mask<2**researchStrategies.length; mask++) {
  const members=researchStrategies.filter((_,i)=>mask & (1<<i));
  groups.push({members,size:minutes.length*members.reduce((n,s)=>n*s.variants.length,1)});
}
groups.sort((a,b)=>a.members.length-b.members.length);
let total=0;
for(const g of groups){g.start=total; total+=g.size;}
function candidate(id){
  if(!Number.isSafeInteger(id)||id<0||id>=total)throw Error('Candidate outside search space');
  let lo=0, hi=groups.length;
  while(lo+1<hi){const mid=(lo+hi)>>1;if(groups[mid].start<=id)lo=mid;else hi=mid;}
  const g=groups[lo], timeframe=minutes[id%minutes.length];
  let n=Math.floor((id-g.start)/minutes.length);
  const variants=g.members.map(s=>{const v=s.variants[n%s.variants.length];n=Math.floor(n/s.variants.length);return v;});
  return {name:g.members.map(x=>x.name).join(' + '),parameters:variants.map(v=>v.label),variants,timeframe};
}
const paths=new Map();
function market(seed,frame){
  const key=seed+'-'+frame;
  if(paths.has(key))return paths.get(key);
  let state=seed, price=100, bar;
  function rand(){state=(Math.imul(1664525,state)+1013904223)>>>0;return state/4294967296;}
  const bars=[];
  for(let t=0;t<12000;t++){
    const open=price, regime=Math.floor(t/600)%4;
    price=open*Math.exp((rand()-.5)*(.004+regime*.001)+(regime===0?.00009:regime===2?-.00009:0));
    const high=Math.max(open,price)*(1+rand()*.0008),low=Math.min(open,price)*(1-rand()*.0008);
    if(t%frame===0){bar={time:t,open,high,low,close:price,volume:0};bars.push(bar);}
    bar.high=Math.max(bar.high,high);bar.low=Math.min(bar.low,low);bar.close=price;bar.volume+=Math.floor(100+rand()*900);
  }
  const market={bars,positions:new Map()};paths.set(key,market);return market;
}
function positions(m,v){
  if(!m.positions.has(v)){
    let on=false;
    m.positions.set(v,Uint8Array.from(m.bars,(_,i)=>{const s=v.signal(m.bars,i);if(s)on=s>0;return Number(on);}));
  }
  return m.positions.get(v);
}
function scorePath(bars,states,start,{fee=.0005,capital=1,wholeUnits=false}={}){
  let cash=capital,units=0,entry=0,peak=capital,drawdown=0,wins=0,trades=0;
  function exit(price){const value=units*price*(1-fee);cash+=value;wins+=Number(value>entry);trades++;units=0;}
  for(let i=start;i<bars.length;i++){
    const {open,close}=bars[i], long=states.every(s=>s[i-1]);
    if(units&&!long)exit(open);
    else if(!units&&long){
      const budget=.95*cash, unitCost=open*(1+fee);
      units=wholeUnits?Math.floor(budget/unitCost):budget/unitCost;
      entry=wholeUnits?units*unitCost:budget;
      cash-=entry;
    }
    if(i===bars.length-1 && units)exit(close);
    const equity=cash+units*close;peak=Math.max(peak,equity);drawdown=Math.max(drawdown,1-equity/peak);
  }
  return {net:100*(cash/capital-1),dd:100*drawdown,trades,wins};
}
function evaluate(id){
  const c=candidate(id);
  const samples=scenarios.map(seed=>{
    const m=market(seed,c.timeframe);
    return scorePath(m.bars,c.variants.map(v=>positions(m,v)),6600/c.timeframe);
  });
  const net=samples.reduce((s,x)=>s+x.net,0)/samples.length;
  const dd=Math.max(...samples.map(x=>x.dd)), worst=Math.min(...samples.map(x=>x.net));
  const trades=samples.reduce((s,x)=>s+x.trades,0),wins=samples.reduce((s,x)=>s+x.wins,0);
  const score=samples.every(x=>x.trades>=2)?worst-dd:null;
  return {id,net,dd,worst,trades,wins,score};
}
export { experiment, total, candidate, evaluate, scorePath, researchExcluded, market, positions };
