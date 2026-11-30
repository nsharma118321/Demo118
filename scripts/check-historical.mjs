import assert from 'node:assert/strict';
import {historicalBacktest} from '../worker/historical.js';
import {simulate,settings} from '../worker/index.js';
const config=settings({seed:0,capital:100000,costBps:5,fast:3,slow:8,selected:['crossover','breakout','momentum']});
const records=Array.from({length:60},(_,i)=>{const v=100+Math.sin(i/3)*8;return {timestamp:1700000000+i*60,open:v,high:v+1,low:v-1,close:v+.25,volume:1000};});
const lines=['symbol,timestamp,open,high,low,close,volume',...records.flatMap(r=>['AAA','BBB'].map(symbol=>[symbol,...Object.values(r)].join(',')))];
const x=historicalBacktest('stocks.csv',lines.join('\n'),config,simulate);
assert.equal(x.rows,120);assert.equal(x.series.length,2);assert.equal(x.series[0].intervalMinutes,1);
for(const r of x.series[0].results){const ref=simulate(records,r.strategy,config);assert.equal(r.roi,ref.roi);assert.equal(r.trades,ref.trades.length);}
assert.throws(()=>historicalBacktest('x.csv',[...lines,lines[1]].join('\n'),config,simulate),/duplicate/i);
assert.equal(historicalBacktest('x.json',JSON.stringify(records),config,simulate).series[0].bars,60);
console.log('Multi-symbol CSV, JSON, date order, duplicate detection and strategy parity passed.');
