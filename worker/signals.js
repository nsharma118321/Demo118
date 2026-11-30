/* All decisions use information available at the closing bar. The runner applies
   its own next-open execution and compares bar-period adaptations of daily rules. */
const researchStrategies = (() => {
  function average(values, period) {
    let sum = 0, available = 0;
    return values.map((value, i) => {
      if (Number.isFinite(value)) { sum += value; available++; }
      if (i >= period && Number.isFinite(values[i - period])) { sum -= values[i - period]; available--; }
      return available === period ? sum / period : NaN;
    });
  }
  function exponential(values, period, alpha = 2 / (period + 1)) {
    let count = 0, total = 0, previous = NaN;
    return values.map(value => {
      if (!Number.isFinite(value)) return NaN;
      if (++count <= period) {
        total += value;
        if (count === period) previous = total / period;
      } else previous += alpha * (value - previous);
      return previous;
    });
  }
  function cross(a, b, i) {
    if (!i) return 0;
    if (a[i] > b[i] && a[i - 1] <= b[i - 1]) return 1;
    if (a[i] < b[i] && a[i - 1] >= b[i - 1]) return -1;
    return 0;
  }
  function bounds(bars, i, period) {
    if (i < period - 1) return [NaN, NaN];
    let low = Infinity, high = -Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      low = Math.min(low, bars[j].low);
      high = Math.max(high, bars[j].high);
    }
    return [low, high];
  }
  function midpoint(bars, i, period) {
    const [low, high] = bounds(bars, i, period);
    return (low + high) / 2;
  }
  function histogram(close, fast, slow, signal) {
    const a = exponential(close, fast), b = exponential(close, slow);
    const macd = a.map((v, i) => v - b[i]), line = exponential(macd, signal);
    return macd.map((v, i) => v - line[i]);
  }
  function sarDirections(bars, step, limit, observe) {
    const out = Array(bars.length).fill(0);
    if (bars.length < 2) return out;
    let rising = bars[1].close >= bars[0].close;
    let sar = rising ? Math.min(bars[0].low, bars[1].low) : Math.max(bars[0].high, bars[1].high);
    let extreme = rising ? Math.max(bars[0].high, bars[1].high) : Math.min(bars[0].low, bars[1].low);
    let acceleration = step;
    for (let i = 2; i < bars.length; i++) {
      const bar = bars[i];
      sar += acceleration * (extreme - sar);
      sar = rising ? Math.min(sar, bars[i-1].low, bars[i-2].low) : Math.max(sar, bars[i-1].high, bars[i-2].high);
      if (rising ? bar.low <= sar : bar.high >= sar) {
        rising = !rising;
        sar = extreme;
        acceleration = step;
        extreme = rising ? bar.high : bar.low;
        out[i] = rising ? 1 : -1;
      } else if (rising ? bar.high > extreme : bar.low < extreme) {
        extreme = rising ? bar.high : bar.low;
        acceleration = Math.min(limit, acceleration + step);
      }
      observe?.(i,{sar,trend:rising?1:-1});
    }
    return out;
  }
  function bands(close) {
    const mean = average(close, 20), squares = average(close.map(v => v * v), 20);
    return mean.map((m, i) => {
      const width = 4 * Math.sqrt(Math.max(0, squares[i] - m * m));
      return {pct: width > 0 ? .5 + (close[i] - m) / width : NaN, width: width / m, mean: m};
    });
  }
  function variant(label, evaluate) {
    const cache = new WeakMap();
    return { label, readings(bars,indices) {
      const values=new Map();
      evaluate(bars,bars.map(b=>b.close),(i,value)=>{if(indices.has(i))values.set(i,value);});
      return values;
    }, signal(bars, i) {
      if (!cache.has(bars)) cache.set(bars, evaluate(bars, bars.map(b => b.close)));
      return cache.get(bars)[i] || 0;
    }};
  }
  return [
    {id:'sma', name:'Dual moving-average crossover', variants:[[8,24],[20,50],[50,200]].map(([fast,slow]) =>
      variant('SMA '+fast+'/'+slow+' crossover', (bars, close, observe) => {
        const a=average(close,fast), b=average(close,slow);
        return close.map((_,i)=>{observe?.(i,{fastSMA:a[i],slowSMA:b[i]});return cross(a,b,i);});
      }))},
    {id:'macd', name:'MACD signal-line crossover', variants:[[12,26,9],[6,13,5]].map(([f,s,n]) =>
      variant('MACD '+[f,s,n].join('/')+(f===6?' (lab variant)':''), (bars, close, observe) => {
        const h=histogram(close,f,s,n);
        return h.map((v,i)=>{observe?.(i,{macdHistogram:v});return v>0 && h[i-1]<=0 ? 1 : v<0 && h[i-1]>=0 ? -1 : 0;});
      }))},
    {id:'ichimoku', name:'Ichimoku cloud crossover', variants:[variant('9/26/52; bullish cross above displaced cloud; exit on bearish cross', (bars,close,observe)=>{
      const a=bars.map((_,i)=>midpoint(bars,i,9)), b=bars.map((_,i)=>midpoint(bars,i,26));
      return bars.map((bar,i)=>{
        const change=cross(a,b,i);
        const j=i-26;
        observe?.(i,{conversion:a[i],base:b[i],cloudA:(a[j]+b[j])/2,cloudB:midpoint(bars,j,52)});
        if (change!==1) return change;
        return j>=51 && bar.close>Math.max((a[j]+b[j])/2,midpoint(bars,j,52)) ? 1 : 0;
      });
    })]},
    {id:'sar', name:'Parabolic Stop and Reverse', variants:[.02,.01].map(step=>
      variant('SAR '+step+'/0.20; next-open reversal (no intrabar stop fill)', (bars,close,observe)=>sarDirections(bars,step,.20,observe)))},
    {id:'rsi2', name:'Connors RSI(2) pullback', variants:[5,10].map(threshold=>
      variant('RSI(2) <= '+threshold+', SMA200 filter, SMA5 exit', (bars,close,observe)=>{
        const long=average(close,200), short=average(close,5);
        const changes=close.map((v,i)=>i ? v-close[i-1] : NaN);
        const gains=exponential(changes.map(x=>Math.max(x,0)),2,.5), losses=exponential(changes.map(x=>Math.max(-x,0)),2,.5);
        return close.map((v,i)=>{
          const total=gains[i]+losses[i], rsi=total>0 ? 100*gains[i]/total : 50;
          observe?.(i,{rsi2:rsi,sma5:short[i],sma200:long[i]});
          return v>short[i] ? -1 : v>long[i] && rsi<=threshold ? 1 : 0;
        });
      }))},
    {id:'cci', name:'Lambert CCI threshold', variants:[20,14].map(n=>
      variant('CCI('+n+') crosses +100', (bars,close,observe)=>{
        const tp=bars.map(b=>(b.high+b.low+b.close)/3), mean=average(tp,n);
        const cci=tp.map((price,i)=>{
          if(i<n-1) return NaN;
          let dev=0;
          for(let j=i-n+1;j<=i;j++) dev+=Math.abs(tp[j]-mean[i]);
          return dev ? (price-mean[i])/(.015*dev/n) : 0;
        });
        return cci.map((v,i)=>{observe?.(i,{cci:v});return v>100 && cci[i-1]<=100 ? 1 : v<100 && cci[i-1]>=100 ? -1 : 0;});
      }))},
    {id:'moving-momentum', name:'Moving Momentum', variants:[variant('SMA20/150, slow stochastic (14,3), MACD12/26/9; lab exit on bearish trend', (bars,close,observe)=>{
      const fast=average(close,20), slow=average(close,150), h=histogram(close,12,26,9);
      const raw=bars.map((bar,i)=>{const [l,u]=bounds(bars,i,14); return u>l ? 100*(bar.close-l)/(u-l) : NaN;});
      const k=average(raw,3);
      let armed=false;
      return close.map((_,i)=>{
        observe?.(i,{fastSMA:fast[i],slowSMA:slow[i],stochastic:k[i],macdHistogram:h[i]});
        if(!(fast[i]>slow[i])) {armed=false;return fast[i]<slow[i] ? -1 : 0;}
        if(armed && h[i]>0 && h[i-1]<=0) {armed=false;return 1;}
        if(k[i]<20) armed=true;
        return 0;
      });
    })]},
    {id:'bollinger-ii', name:'Bollinger Method II', variants:[variant('Bands(20,2), MFI(10), SAR(.02,.20) next-open exit; requires volume', (bars,close,observe)=>{
      const bb=bands(close), sar=sarDirections(bars,.02,.20);
      const price=bars.map(b=>(b.high+b.low+b.close)/3);
      const money=price.map((p,i)=>p*bars[i].volume);
      const inflow=average(money.map((m,i)=>i && Number.isFinite(m) ? (price[i]>price[i-1] ? m : 0) : NaN),10);
      const outflow=average(money.map((m,i)=>i && Number.isFinite(m) ? (price[i]<price[i-1] ? m : 0) : NaN),10);
      let previous=false;
      return close.map((_,i)=>{
        const total=inflow[i]+outflow[i], mfi=total>0 ? 100*inflow[i]/total : NaN;
        observe?.(i,{percentB:bb[i].pct,mfi,sarReversal:sar[i]});
        const bullish=bb[i].pct>.80 && mfi>80;
        const enter=bullish && !previous;
        previous=bullish;
        return sar[i]===-1 || (bb[i].pct<.20 && mfi<20) ? -1 : enter ? 1 : 0;
      });
    })]},
    {id:'squeeze', name:'Bollinger Band Squeeze', variants:[variant('Bands(20,2); minimum width in 126 bars, next 10 bars to break; lab exit below middle band', (bars,close,observe)=>{
      const bb=bands(close);
      let validUntil=-1;
      return close.map((v,i)=>{
        observe?.(i,{bandwidth:bb[i].width,middleBand:bb[i].mean,percentB:bb[i].pct});
        let signal=v<bb[i].mean ? -1 : 0;
        if(i<=validUntil && bb[i].pct>1 && bb[i-1]?.pct<=1) {signal=1;validUntil=-1;}
        if(i>=144) {
          let minimum=bb[i].width;
          for(let j=i-125;j<i;j++) minimum=Math.min(minimum,bb[j].width);
          if(bb[i].width<=minimum) validUntil=i+10;
        }
        return signal;
      });
    })]},
    {id:'channel', name:'Price-channel breakout', variants:[10,20,55].map(n=>
      variant('Prior '+n+'-bar channel; close-confirmed breakout and breakdown', (bars,close,observe)=>bars.map((b,i)=>{
        const [l,h]=bounds(bars,i-1,n);
        observe?.(i,{priorHigh:h,priorLow:l});
        return b.close>h ? 1 : b.close<l ? -1 : 0;
      })))},
    {id:'momentum', name:'Price momentum', variants:[10,20,60].map(n=>
      variant(n+'-bar rate of change above/below zero', (bars,close,observe)=>close.map((v,i)=>{
        observe?.(i,{rateOfChangePct:100*(v/close[i-n]-1)});return v>close[i-n] ? 1 : v<close[i-n] ? -1 : 0;})))}
  ];
})();
const researchExcluded = [
  {name:'Turtle System 1',reason:'Requires hypothetical skipped trades, failsafe entries, unit pyramiding and intrabar volatility stops.'},
  {name:'Turtle System 2',reason:'Requires stop entries, pyramiding and 2N intrabar stops. The price-channel experiment covers only the breakout concept.'},
  {name:'CCI Correction',reason:'Requires aligned daily and completed weekly bars and a stated exit interpretation.'},
  {name:'Stochastic Pop and Drop',reason:'Pending a validated ADX/stochastic implementation and consolidation-stop interpretation.'},
  {name:'Crabel NR7 breakout',reason:'Requires within-session stop entries and same-session closing fills.'},
  {name:'Full gap-up continuation',reason:'Requires exchange sessions, first-hour ranges, tick size and trailing stop orders.'},
  {name:'Connors–Landry CVR3',reason:'Requires aligned daily VIX and equity index histories.'},
  {name:'50-day breadth pullback',reason:'Requires constituent-level breadth history.'},
  {name:'Faber-style sector rotation',reason:'Requires a monthly sector universe, benchmark and portfolio ranking.'},
  {name:'Slope Performance Trend',reason:'Requires monthly sector and benchmark series.'},
  {name:'Harding seasonal MACD',reason:'Requires multiple calendar years with meaningful seasonal windows.'}
];
export { researchStrategies, researchExcluded };
