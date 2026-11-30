import { historicalCatalog } from './historical.js';
import { researchExcluded } from './signals.js';
import { installHistorical } from './historical-view.js';
import { archiveType, ArchiveError, archiveAction, uploadPart } from './archives.js';
import { dataPanel, installData } from './data-view.js';
import { validationAction } from './validation.js';
import { validationPanel, installValidation } from './validation-view.js';
import { paperAction } from './paper.js';
import { paperPanel, installPaper } from './paper-view.js';
import { report, checkerRpc } from './checker.js';
import { checkerPanel, installChecker } from './checker-view.js';
const strategies = {
  crossover: "Moving-average crossover",
  breakout: "Price-channel breakout",
  momentum: "Price momentum"
};

function candles(seed, count = 420) {
  let state = seed >>> 0;
  let close = 100;
  function rand() {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  }
  return Array.from({length: count}, (_, i) => {
    const open = close * (1 + (rand() - .5) * .003);
    close = open * (1 + Math.sin(i / 22) * .0025 + (rand() - .49) * .016);
    return {open, close, high: Math.max(open, close) * (1 + rand() * .004),
      low: Math.min(open, close) * (1 - rand() * .004)};
  });
}

function simulate(bars, strategy, settings) {
  const {capital, costBps, fast, slow} = settings;
  const rate = costBps / 10000;
  let balance = capital, units = 0, entry = 0, peak = capital, drawdown = 0;
  let signal = 0, tradeStart;
  const trades = [], equity = [];
  function exit(price, bar) {
    const proceeds = units * price * (1 - rate);
    const profit = proceeds - entry;
    balance += proceeds;
    trades.push({entered: tradeStart, exited: bar, net: +profit.toFixed(2)});
    units = 0;
  }
  for (let i = slow; i < bars.length; i++) {
    const bar = bars[i];
    if (!signal && units) exit(bar.open, i);
    if (signal && !units && i < bars.length - 1) {
      units = Math.floor(balance * .95 / (bar.open * (1 + rate)));
      entry = units * bar.open * (1 + rate);
      balance -= entry;
      tradeStart = i;
    }
    if (i === bars.length - 1 && units) exit(bar.close, i);
    const marked = balance + units * bar.close;
    equity.push(+marked.toFixed(2));
    peak = Math.max(peak, marked);
    drawdown = Math.max(drawdown, 1 - marked / peak);
    if (strategy === "crossover") {
      const mean = n => bars.slice(i - n + 1, i + 1).reduce((sum, b) => sum + b.close, 0) / n;
      signal = mean(fast) > mean(slow);
    } else if (strategy === "momentum") {
      signal = bar.close > bars[i - slow].close;
    } else {
      const previous = bars.slice(i - slow, i);
      if (bar.close > Math.max(...previous.map(b => b.high))) signal = 1;
      if (bar.close < Math.min(...previous.map(b => b.low))) signal = 0;
    }
  }
  return {strategy, name: strategies[strategy], equity, trades, roi: balance / capital - 1, drawdown,
    winRate: trades.length ? trades.filter(t => t.net > 0).length / trades.length : null};
}

function settings(input, available = Object.keys(strategies)) {
  const {selected, seed, capital, costBps, fast, slow} = input;
  if (!Array.isArray(selected) || !selected.length || selected.length > available.length ||
      new Set(selected).size !== selected.length || selected.some(x => !available.includes(x))) {
    throw new Error("Select one or more available strategies.");
  }
  const bounded = (x, min, max) => Number.isInteger(x) && x >= min && x <= max;
  if (!bounded(seed, 0, 2147483647) || !bounded(capital, 1000, 10000000) ||
      !bounded(costBps, 0, 100) || !bounded(fast, 2, 60) || !bounded(slow, fast + 1, 160)) {
    throw new Error("Check the inputs. The slow lookback must be longer than the fast lookback.");
  }
  return {selected, seed, capital, costBps, fast, slow};
}

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rich · Strategy Lab</title><link rel="stylesheet" href="/style.css"><script defer src="/app.js"></script></head>
<body><header><div><strong>Rich</strong><span>Strategy Lab</span></div><nav aria-label="Rich navigation"><a id="guide-nav" href="#strategies">Strategies</a><a id="data-nav" href="#historical-data">Historical data</a><span class="dataset">Synthetic data</span></nav></header>
<main><section class="intro"><h1>Strategy comparison</h1><p>Run multiple strategies on the same simulated price series and compare their returns, drawdown, and trades.</p></section>
<div class="layout"><section class="panel config"><h2>Backtest setup</h2>
<form id="setup"><fieldset><legend>Strategies</legend>
<label class="check"><input type="checkbox" value="crossover" checked> Moving-average crossover</label>
<label class="check"><input type="checkbox" value="breakout" checked> Price-channel breakout</label>
<label class="check"><input type="checkbox" value="momentum" checked> Price momentum</label></fieldset>
<div class="inputs"><label>Starting capital<input name="capital" type="number" min="1000" max="10000000" value="100000" required></label>
<label>Cost per side (bps)<input name="costBps" type="number" min="0" max="100" value="5" required></label>
<label>Fast lookback<input name="fast" type="number" min="2" max="60" value="8" required></label>
<label>Slow lookback<input name="slow" type="number" min="3" max="160" value="24" required></label>
<label>Dataset seed<input name="seed" type="number" min="0" max="2147483647" value="118" required></label></div>
<button class="primary" type="submit">Run backtest</button><p id="status" role="status"></p></form></section>
<div class="results"><section class="panel"><div class="section-head"><div><h2>Equity comparison</h2><p id="summary">Run a backtest or open a saved result.</p></div><button id="download" disabled>Export JSON</button></div>
<canvas id="chart" width="850" height="265" role="img" aria-label="Equity curves for the selected strategies"></canvas><div id="legend" class="legend"></div></section>
<section class="panel"><h2>Performance</h2><div class="table-wrap"><table><thead><tr><th>Strategy</th><th>Net return</th><th>Max drawdown</th><th>Trades</th><th>Win rate</th></tr></thead><tbody id="rows"></tbody></table></div></section>
<section class="panel"><h2>Saved runs</h2><div id="history"></div></section></div></div>
<footer>Long-only · Next-open fills · 95% allocation · 420 synthetic candles</footer></main><main id="guide" hidden><a href="#dashboard">Back to Strategy Lab</a><h1>Strategies</h1><p>Explore 20 published methods. Each entry follows its cited version. “Unspecified” means the source gives no mandatory rule for that field.</p>
${checkerPanel}${validationPanel}${paperPanel}<div class="tools"><label>Search strategies and indicators<input type="search" id="search" placeholder="e.g. RSI or trailing stop"></label><label>Strategy family<select id="family"><option value="">All families</option><option>Trend following</option><option>Pullbacks and momentum</option><option>Breakouts and gaps</option><option>Market timing and rotation</option></select></label></div><p id="count" role="status">20 strategies</p>
<section><h2>Trend following</h2><details><summary>Turtle System 1</summary><dl><dt>Indicators and data</dt><dd>Daily 20-day highs/lows, 10-day exit channel and volatility measure N.</dd><dt>Technical setup</dt><dd>Look for range expansion beyond a prior extreme. Check the outcome of the last breakout, even one skipped.</dd><dt>Entry</dt><dd>Buy one tick above the preceding 20-day high or short below the 20-day low. Skip a signal following a winning breakout; a 55-day failsafe can still trigger.</dd><dt>Exit</dt><dd>Exit longs on a 10-day low break and shorts on a 10-day high break.</dd><dt>Stop-loss</dt><dd>Standard initial stop is 2N from entry. Stops adjust as units are added.</dd><dt>Profit target</dt><dd>No fixed target. The channel exit lets the trend run.</dd></dl><p><a href="https://www.tradingwithrayner.com/wp-content/uploads/2014/11/OriginalTurtleRules.pdf" target="_blank" rel="noopener noreferrer">Original Turtle Trading Rules (PDF)</a></p></details><details><summary>Turtle System 2</summary><dl><dt>Indicators and data</dt><dd>Daily 55-day and 20-day price channels; smoothed true range N.</dd><dt>Technical setup</dt><dd>Seek a longer breakout without filtering on previous trade outcome.</dd><dt>Entry</dt><dd>Buy above the preceding 55-day high or short below the 55-day low.</dd><dt>Exit</dt><dd>Exit longs on a 20-day low break and shorts on a 20-day high break.</dd><dt>Stop-loss</dt><dd>Standard initial stop is 2N from entry, adjusted as units are added.</dd><dt>Profit target</dt><dd>No fixed target. The opposite channel breakout ends the position.</dd></dl><p><a href="https://www.tradingwithrayner.com/wp-content/uploads/2014/11/OriginalTurtleRules.pdf" target="_blank" rel="noopener noreferrer">Original Turtle Trading Rules (PDF)</a></p></details><details><summary>Dual moving-average crossover</summary><dl><dt>Indicators and data</dt><dd>Fast and slow simple moving averages (SMAs) of closing price; 50-day and 200-day are a familiar example.</dd><dt>Technical setup</dt><dd>Compare the fast average with the slow average. A change of order signals a change in trend.</dd><dt>Entry</dt><dd>A cross from below to above is bullish; a cross back below is bearish.</dd><dt>Exit</dt><dd>A long-only method can use the bearish cross as its exit. The indicator description does not prescribe going short.</dd><dt>Stop-loss</dt><dd>Unspecified.</dd><dt>Profit target</dt><dd>Unspecified.</dd></dl><p><a href="https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-overlays/moving-averages-simple-and-exponential" target="_blank" rel="noopener noreferrer">Read the ChartSchool source</a></p></details><details><summary>MACD signal-line crossover</summary><dl><dt>Indicators and data</dt><dd>MACD is the 12-period EMA minus the 26-period EMA. Its signal line is a 9-period exponential moving average of MACD.</dd><dt>Technical setup</dt><dd>Compare momentum with its smoothed value. A signal-line crossover can occur on either side of zero.</dd><dt>Entry</dt><dd>MACD crossing above its signal line is bullish; crossing below is bearish.</dd><dt>Exit</dt><dd>The opposite cross signals a momentum reversal. The source leaves the holding period open.</dd><dt>Stop-loss</dt><dd>Unspecified.</dd><dt>Profit target</dt><dd>Unspecified.</dd></dl><p><a href="https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-indicators/macd-moving-average-convergence-divergence-oscillator" target="_blank" rel="noopener noreferrer">Read the ChartSchool source</a></p></details><details><summary>Ichimoku cloud crossover</summary><dl><dt>Indicators and data</dt><dd>Conversion line, base line and both cloud spans; standard lookbacks of 9, 26 and 52 periods.</dd><dt>Technical setup</dt><dd>Read price relative to the cloud to establish trend context. Crosses inside the cloud are weaker.</dd><dt>Entry</dt><dd>A conversion-line cross above the base line is stronger above the cloud; a cross below is stronger below it.</dd><dt>Exit</dt><dd>An opposite cross or loss of cloud support changes the evidence. No single exit governs every setup.</dd><dt>Stop-loss</dt><dd>Base line and cloud can act as support or resistance. No mandatory distance.</dd><dt>Profit target</dt><dd>Unspecified.</dd></dl><p><a href="https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-overlays/ichimoku-cloud" target="_blank" rel="noopener noreferrer">Read the ChartSchool source</a></p></details><details><summary>Parabolic Stop and Reverse</summary><dl><dt>Indicators and data</dt><dd>Wilder’s Parabolic SAR uses extreme price and an acceleration factor to update a trailing level.</dd><dt>Technical setup</dt><dd>The stop follows a developing trend; repeated direction changes can cause whipsaws.</dd><dt>Entry</dt><dd>In the stop-and-reverse interpretation, price crossing SAR starts a position in the opposite direction.</dd><dt>Exit</dt><dd>A penetration of the trailing SAR closes the existing position.</dd><dt>Stop-loss</dt><dd>The calculated SAR level.</dd><dt>Profit target</dt><dd>No fixed price target. The moving stop ends the trade.</dd></dl><p><a href="https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-overlays/parabolic-sar" target="_blank" rel="noopener noreferrer">Read the ChartSchool source</a></p></details></section><section><h2>Pullbacks and momentum</h2><details><summary>Connors RSI(2) pullback</summary><dl><dt>Indicators and data</dt><dd>Daily 2-period Relative Strength Index, 200-day trend SMA and 5-day exit SMA.</dd><dt>Technical setup</dt><dd>Look for a short-term oversold or overbought extreme against the prevailing trend.</dd><dt>Entry</dt><dd>Above the 200-day SMA, seek very low RSI(2); below it, very high RSI(2). The article illustrates 5 or lower and 95 or higher, and discusses close versus next-open entry.</dd><dt>Exit</dt><dd>In the S&P 500 example, exit a long when price moves above its 5-day SMA; cover a short below it.</dd><dt>Stop-loss</dt><dd>Connors explicitly avoided a fixed stop in the method studied.</dd><dt>Profit target</dt><dd>The 5-day SMA recovery supplies a moving exit objective. No fixed percentage gain.</dd></dl><p><a href="https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/rsi-2" target="_blank" rel="noopener noreferrer">Read the ChartSchool source</a></p></details><details><summary>Lambert CCI threshold</summary><dl><dt>Indicators and data</dt><dd>Commodity Channel Index (CCI) and the +100 and −100 levels.</dd><dt>Technical setup</dt><dd>An extreme CCI reading signals directional strength in Lambert’s original method.</dd><dt>Entry</dt><dd>Enter long above +100 on an upward crossing. Enter short on a downward crossing of −100.</dd><dt>Exit</dt><dd>Close a long when CCI returns below +100 or a short when it returns above −100.</dd><dt>Stop-loss</dt><dd>No separate price stop in the cited description.</dd><dt>Profit target</dt><dd>Unspecified.</dd></dl><p><a href="https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/cci-correction" target="_blank" rel="noopener noreferrer">Read the ChartSchool source</a></p></details><details><summary>CCI Correction</summary><dl><dt>Indicators and data</dt><dd>Weekly and daily CCI; weekly ±100 levels and the daily zero line.</dd><dt>Technical setup</dt><dd>Look for a daily countertrend move inside a weekly trend.</dd><dt>Entry</dt><dd>A weekly move above +100 establishes bullish bias until a move below −100. Wait for daily CCI below −100, then buy on recovery above zero. Reverse the sequence for a short.</dd><dt>Exit</dt><dd>Weekly reversal changes the bias for new setups. No compulsory exit for an open trade is specified.</dd><dt>Stop-loss</dt><dd>Unspecified.</dd><dt>Profit target</dt><dd>Unspecified.</dd></dl><p><a href="https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/cci-correction" target="_blank" rel="noopener noreferrer">Read the ChartSchool source</a></p></details><details><summary>Moving Momentum</summary><dl><dt>Indicators and data</dt><dd>Daily 20- and 150-day SMAs, stochastic oscillator and MACD histogram.</dd><dt>Technical setup</dt><dd>Separate the trend filter, the pullback alert and the momentum trigger.</dd><dt>Entry</dt><dd>Long: fast SMA above slow, stochastic dips below 20, then histogram turns positive. Short: fast below slow, stochastic above 80, then histogram turns negative.</dd><dt>Exit</dt><dd>The examples manage trades using price structure; no universal exit is given.</dd><dt>Stop-loss</dt><dd>Support for longs and resistance for shorts are illustrated as possible initial stops.</dd><dt>Profit target</dt><dd>Unspecified.</dd></dl><p><a href="https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/moving-momentum" target="_blank" rel="noopener noreferrer">Read the ChartSchool source</a></p></details><details><summary>Stochastic Pop and Drop</summary><dl><dt>Indicators and data</dt><dd>70-day and 14-day stochastic, 14-day Average Directional Index (ADX), volume and price ranges.</dd><dt>Technical setup</dt><dd>Seek renewed strength after a quiet period. A consolidation break or high volume adds confirmation.</dd><dt>Entry</dt><dd>In the daily bullish version, 70-day stochastic above 50 and ADX below 20 precede 14-day stochastic surging above 80. For the bearish version, use the lower side and a plunge below 20.</dd><dt>Exit</dt><dd>For longs, stochastic below 50 can prompt profit-taking or tightening the stop. Trailing SAR is another option.</dd><dt>Stop-loss</dt><dd>The article suggests below consolidation support or the preceding reaction low for longs.</dd><dt>Profit target</dt><dd>Chosen for the individual trade; no mandatory multiple.</dd></dl><p><a href="https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/stochastic-pop-and-drop" target="_blank" rel="noopener noreferrer">Read the ChartSchool source</a></p></details><details><summary>Bollinger Method II</summary><dl><dt>Indicators and data</dt><dd>Bollinger %B describes position within the bands. Money Flow Index (MFI) combines price and volume.</dd><dt>Technical setup</dt><dd>Look for directional strength in both measures.</dd><dt>Entry</dt><dd>Buy when %B moves above 0.80 and MFI above 80. Sell when %B moves below 0.20 and MFI below 20.</dd><dt>Exit</dt><dd>A trailing SAR stop can close the position as price reverses.</dd><dt>Stop-loss</dt><dd>Parabolic SAR is suggested.</dd><dt>Profit target</dt><dd>No fixed target specified.</dd></dl><p><a href="https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/percent-b-money-flow" target="_blank" rel="noopener noreferrer">Read the ChartSchool source</a></p></details></section><section><h2>Breakouts and gaps</h2><details><summary>Bollinger Band Squeeze</summary><dl><dt>Indicators and data</dt><dd>Bollinger Bands and BandWidth relative to its history, commonly six months.</dd><dt>Technical setup</dt><dd>A narrow band range indicates volatility contraction. Direction is unknown until a break occurs.</dd><dt>Entry</dt><dd>Watch for an upper-band or lower-band break. A corresponding break of price resistance or support can confirm the move.</dd><dt>Exit</dt><dd>The setup description leaves liquidation rules open.</dd><dt>Stop-loss</dt><dd>Unspecified.</dd><dt>Profit target</dt><dd>Unspecified.</dd></dl><p><a href="https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/bollinger-band-squeeze" target="_blank" rel="noopener noreferrer">Read the ChartSchool source</a></p></details><details><summary>Crabel NR7 breakout</summary><dl><dt>Indicators and data</dt><dd>Daily high minus low; compare the latest daily range with the previous six.</dd><dt>Technical setup</dt><dd>Find the narrowest range in seven sessions, then watch for expansion during the following session.</dd><dt>Entry</dt><dd>Buy above the narrow day’s high or short below its low on the next session.</dd><dt>Exit</dt><dd>Crabel is described as exiting at the first trading day’s close or the first profitable close.</dd><dt>Stop-loss</dt><dd>A break of the other side invalidates the setup. ATR-based or Parabolic SAR stops are discussed as alternatives.</dd><dt>Profit target</dt><dd>The cited exits depend on time or a profitable close; nearby resistance is an alternative objective.</dd></dl><p><a href="https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/narrow-range-day-nr7" target="_blank" rel="noopener noreferrer">Read the ChartSchool source</a></p></details><details><summary>Full gap-up continuation</summary><dl><dt>Indicators and data</dt><dd>Prior session high, opening price and first-hour high of the regular session. No oscillator required.</dd><dt>Technical setup</dt><dd>The open must exceed the previous high. Let the first hour establish a range.</dd><dt>Entry</dt><dd>The long continuation example uses a buy stop two ticks above the first-hour high, using the source’s tick convention.</dd><dt>Exit</dt><dd>The published gap framework exits via a trailing stop.</dd><dt>Stop-loss</dt><dd>This particular source uses an 8% trailing stop for longs and 4% for shorts.</dd><dt>Profit target</dt><dd>No fixed target specified.</dd></dl><p><a href="https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/gap-trading-strategies" target="_blank" rel="noopener noreferrer">Read the ChartSchool source</a></p></details></section><section><h2>Market timing and rotation</h2><details><summary>Connors–Landry CVR3</summary><dl><dt>Indicators and data</dt><dd>Daily VIX OHLC and 10-day VIX average for signals; S&P 500 exposure for the position.</dd><dt>Technical setup</dt><dd>Look for a stretched VIX candle with an intraday reversal. The signal and the trade use different instruments.</dd><dt>Entry</dt><dd>Long equities when VIX low exceeds its average, its close is at least 10% above the average, and it closes below its open. Reverse all three conditions for the bearish equity signal.</dd><dt>Exit</dt><dd>Use the VIX-based stop or the authors’ alternative time exit after two to four days.</dd><dt>Stop-loss</dt><dd>For long equities, intraday VIX below the previous day’s 10-day VIX average. Reverse for shorts.</dd><dt>Profit target</dt><dd>No fixed S&P 500 target specified.</dd></dl><p><a href="https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/cvr3-vix-market-timing" target="_blank" rel="noopener noreferrer">Read the ChartSchool source</a></p></details><details><summary>50-day breadth pullback</summary><dl><dt>Indicators and data</dt><dd>Percentage of S&P 500 stocks above their own 50-day SMAs, plus 150-day and 5-day EMAs of this breadth series.</dd><dt>Technical setup</dt><dd>The slow EMA sets the regime; the fast EMA shows corrections within it.</dd><dt>Entry</dt><dd>Bullish regime begins above 52.5% on the slow EMA and persists until below 47.5%. Wait for fast EMA below 40%, then above 50%. In the bearish regime use a bounce above 60%, then below 50%.</dd><dt>Exit</dt><dd>Regime reversal changes the market bias. No compulsory exit for a specific position is given.</dd><dt>Stop-loss</dt><dd>Unspecified. Breadth thresholds measure participation.</dd><dt>Profit target</dt><dd>Unspecified.</dd></dl><p><a href="https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/percent-above-50-day-sma" target="_blank" rel="noopener noreferrer">Read the ChartSchool source</a></p></details><details><summary>Faber-style sector rotation</summary><dl><dt>Indicators and data</dt><dd>S&P 500 monthly close and 10-month SMA; three-month sector returns in ChartSchool’s example.</dd><dt>Technical setup</dt><dd>Rank sectors against one another when the market passes the trend filter.</dd><dt>Entry</dt><dd>At month-end, with the index above its 10-month SMA, hold the three highest-ranked sectors in the example. Equal weighting is one illustrated approach.</dd><dt>Exit</dt><dd>Rebalance monthly when a sector leaves the top group. Exit equities when the index closes the month below its 10-month average.</dd><dt>Stop-loss</dt><dd>No individual-sector price stop specified. Rank and market filter govern exposure.</dd><dt>Profit target</dt><dd>No fixed target; rank determines continued inclusion.</dd></dl><p><a href="https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/fabers-sector-rotation-trading-strategy" target="_blank" rel="noopener noreferrer">Read the ChartSchool source</a></p></details><details><summary>Slope Performance Trend</summary><dl><dt>Indicators and data</dt><dd>Monthly sector price, benchmark price, sector-to-benchmark ratio and 12-month regression slopes.</dd><dt>Technical setup</dt><dd>Require a positive absolute trend and relative outperformance.</dd><dt>Entry</dt><dd>Buy when the sector price slope and its relative-price slope are both positive.</dd><dt>Exit</dt><dd>Sell when both slopes turn negative. One negative slope alone does not meet the sell condition.</dd><dt>Stop-loss</dt><dd>Unspecified.</dd><dt>Profit target</dt><dd>Unspecified.</dd></dl><p><a href="https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/slope-performance-trend" target="_blank" rel="noopener noreferrer">Read the ChartSchool source</a></p></details><details><summary>Harding seasonal MACD</summary><dl><dt>Indicators and data</dt><dd>Calendar windows and MACD on the equity market.</dd><dt>Technical setup</dt><dd>Use momentum to refine timing around the seasonal windows.</dd><dt>Entry</dt><dd>Starting October 16, buy if MACD is bullish or wait for bullish confirmation. The source accepts a signal-line crossover or move into positive territory.</dd><dt>Exit</dt><dd>Starting April 20, sell if MACD is bearish or wait for the bearish signal.</dd><dt>Stop-loss</dt><dd>No independent price stop prescribed in the core rules.</dd><dt>Profit target</dt><dd>No fixed price target. The seasonal window and MACD govern exit.</dd></dl><p><a href="https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/six-month-cycle-macd" target="_blank" rel="noopener noreferrer">Read the ChartSchool source</a></p></details></section>
</main>${dataPanel}<main id="strategy-trades" hidden>
<a href="#strategies">Back to Strategies</a>
<h1 id="strategy-trades-title" tabindex="-1">Strategy trades</h1>
<section class="panel" id="strategy-trades-ledger" aria-label="Strategy trade ledger"></section>
</main></body></html>`;

const css = `
[hidden]{display:none!important}header nav{display:flex;align-items:center;gap:14px;flex-wrap:wrap}header nav a,#guide a{color:#a0e8cc}#guide details{padding:12px 16px;margin:8px 0;background:var(--panel);border:1px solid var(--border);border-radius:8px}#guide summary{cursor:pointer;font-weight:650}#guide dt{font-weight:700;margin-top:12px}#guide dd{margin:2px 0}#guide .tools{display:flex;gap:12px;flex-wrap:wrap}#guide select{font:inherit;padding:8px}#guide a:focus-visible,header nav a:focus-visible{outline:2px solid currentColor}

#guide>.panel{margin:1rem 0}#data a{color:var(--accent)}dialog.archive-delete{max-width:min(440px,90vw);background:var(--panel);color:var(--text);border:1px solid var(--border);border-radius:1rem}dialog.archive-delete::backdrop{background:#0009}.archive-delete input{display:block;margin:.4rem 0 1rem;width:100%;font:inherit}.archive-actions{display:flex;gap:.5rem;flex-wrap:wrap;margin-top:.7rem}.stock-drop{display:block;border:1px dashed var(--muted);border-radius:.6rem;padding:1rem}.dragging .stock-drop{border-color:var(--accent);background:#203b34}.archive-search{display:grid;gap:.35rem}.archive-search input{font:inherit;max-width:34rem;width:100%;box-sizing:border-box;padding:.6rem}.archive-row-head,.archive-row-controls{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap}.archive-row-head{justify-content:space-between;margin-bottom:.6rem}.archive-row-head h3{margin:0;overflow-wrap:anywhere}.archive-backtest>summary{display:none}#stock-library article[hidden]{display:none}#stock-library article{border-top:1px solid var(--border);padding:1rem 0}#stock-upload input,#paper input,#paper select,#paper textarea{max-width:100%;display:block;margin:.5rem 0}#stock-upload input[type=file]{width:100%}#upload-meter{width:100%}.table-wrap td details{white-space:normal}header nav a[aria-current=page]{font-weight:700}#paper textarea{width:100%}
:root{color-scheme:dark;--bg:#0d151c;--panel:#15222a;--border:#30434a;--muted:#a7bec3;--text:#f0f8f7;--accent:#9ce0c3;font:16px system-ui,sans-serif}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text)}
header{border-bottom:1px solid var(--border);padding:1.15rem max(1rem,5vw);display:flex;justify-content:space-between;align-items:center;gap:.75rem}
header strong{font-size:1.45rem;margin-right:.75rem}header span,footer,p{color:var(--muted)}.dataset{border:1px solid var(--border);padding:.35rem .65rem;border-radius:2rem;font-size:.875rem}
main{width:min(1320px,92vw);margin:2.5rem auto}h1{font-size:clamp(2rem,5vw,3.8rem);letter-spacing:-.055em;margin:0;line-height:1.1}h2{margin:0 0 .8rem;font-size:1.2rem}p{line-height:1.5;margin:.45rem 0}
.layout{display:grid;grid-template-columns:minmax(240px,320px) minmax(0,1fr);gap:1rem;margin-top:1.6rem}
.panel{padding:1.15rem;border:1px solid var(--border);border-radius:1rem;background:var(--panel)}.config{align-self:start}.results{display:grid;gap:1rem}
fieldset{margin:0 0 1rem;padding:.25rem 0 .75rem;border:0;border-bottom:1px solid var(--border)}legend{color:var(--muted);font-size:.9rem;padding:0}.check{display:flex;align-items:center;gap:.6rem;margin:.75rem 0}input[type=checkbox]{accent-color:var(--accent);width:1.1rem;height:1.1rem}
.inputs{display:grid;grid-template-columns:1fr 1fr;gap:.85rem}label,button{font-size:.9rem}input[type=number]{display:block;width:100%;margin-top:.35rem;background:var(--bg);color:var(--text);border:1px solid var(--border);padding:.55rem;border-radius:.4rem;font:inherit}
button{background:#203139;color:var(--text);border:1px solid var(--border);border-radius:.5rem;padding:.65rem .8rem;cursor:pointer;font-weight:650}button:hover:not(:disabled){border-color:var(--accent)}button:disabled{opacity:.5;cursor:default}.primary{background:var(--accent);color:#102820;width:100%;margin-top:1rem}.section-head{display:flex;justify-content:space-between;align-items:flex-start;gap:.5rem}
canvas{display:block;width:100%;height:auto;margin-top:.75rem;background:var(--bg);border-radius:.5rem}.legend{display:flex;flex-wrap:wrap;gap:.7rem;font-size:.85rem;margin-top:.65rem;color:var(--muted)}.legend span{display:inline-flex;align-items:center;gap:.35rem}.legend i{width:.65rem;height:.65rem;border-radius:50%}
.table-wrap{overflow:auto}table{border-collapse:collapse;width:100%}th,td{padding:.7rem .55rem;text-align:left;border-bottom:1px solid var(--border);white-space:nowrap;font-variant-numeric:tabular-nums}th{color:var(--muted);font-size:.875rem}.history-row{width:100%;display:flex;justify-content:space-between;gap:.5rem;margin:.35rem 0;text-align:left}footer{font-size:.875rem;margin-top:1.2rem}#status:empty{display:none}
@media(max-width:760px){.layout{grid-template-columns:1fr}main{margin-top:1.6rem}.section-head{flex-wrap:wrap}}
`;

const js = `
const byId = id => document.getElementById(id);
const colors = ["#9ce0c3", "#e9ba79", "#aabefc"];
const percent = x => x === null ? "—" : (x * 100).toFixed(2) + "%";
let current;
async function api(path, options) {
  const response = await fetch("/api/runs" + path, options);
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || "Request failed");
  return value;
}
function show(run) {
  current = run;
  byId("summary").textContent = run.results.length + " strategies · Seed " + run.settings.seed + " · " + new Date(run.created).toLocaleString();
  byId("download").disabled = false;
  byId("rows").replaceChildren(...[...run.results].sort((a,b) => b.roi-a.roi).map(result => {
    const row = document.createElement("tr");
    for (const value of [result.name, percent(result.roi), percent(result.drawdown), result.trades.length, percent(result.winRate)]) row.insertCell().textContent = value;
    return row;
  }));
  const canvas = byId("chart"), ctx = canvas.getContext("2d");
  const points = run.results.flatMap(r => r.equity);
  const min = Math.min(...points), max = Math.max(...points);
  const w = canvas.width, h = canvas.height, left = 82, top = 20, bottom = h - 36;
  ctx.clearRect(0,0,w,h);
  ctx.font = "13px system-ui";
  for (let i=0; i<=4; i++) {
    const y = top+(bottom-top)*i/4;
    ctx.fillStyle = "#a7bec3";
    ctx.fillText(Math.round(max-(max-min)*i/4).toLocaleString(), 10, y+4);
    ctx.strokeStyle = "#30434a";
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(left,y); ctx.lineTo(w-18,y); ctx.stroke();
  }
  ctx.fillText("Backtest candle", left, h-10);
  byId("legend").replaceChildren(...run.results.map((result,i) => {
    ctx.strokeStyle = colors[i]; ctx.lineWidth = 2;
    ctx.beginPath();
    result.equity.forEach((eq,j) => {
      const x = left + (w-left-18)*j/(result.equity.length-1);
      const y = max === min ? (top+bottom)/2 : bottom-(bottom-top)*(eq-min)/(max-min);
      if (j) ctx.lineTo(x,y); else ctx.moveTo(x,y);
    });
    ctx.stroke();
    const label = document.createElement("span"), dot = document.createElement("i");
    dot.style.backgroundColor = colors[i];
    label.append(dot,result.name);
    return label;
  }));
}
async function history(openLast) {
  const runs = await api("");
  byId("history").textContent = runs.length ? "" : "No runs saved yet.";
  for (const run of runs) {
    const button = document.createElement("button");
    button.className = "history-row";
    button.textContent = new Date(run.created).toLocaleString() + " · Seed " + run.seed + " · " + run.count + " strategies";
    button.onclick = async () => {
      try { show(await api("/" + run.id)); }
      catch (error) { byId("status").textContent = error.message; }
    };
    byId("history").append(button);
  }
  if (openLast && runs.length) show(await api("/" + runs[0].id));
}
byId("setup").onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget, submit = form.querySelector("button");
  submit.disabled = true;
  byId("status").textContent = "Running backtest…";
  try {
    const inputs = Object.fromEntries([...new FormData(form)].map(([key,value]) => [key,Number(value)]));
    inputs.selected = [...form.querySelectorAll("input:checked")].map(input => input.value);
    show(await api("", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(inputs)}));
    byId("status").textContent = "Backtest saved.";
    await history(false);
  } catch (error) { byId("status").textContent = error.message; }
  finally { submit.disabled = false; }
};
byId("download").onclick = () => {
  if (current) window.location.assign("/api/runs/" + current.id + "/export");
};

const search=document.querySelector('#search'),family=document.querySelector('#family');
function filter(){
 let total=0;
 for(const group of document.querySelectorAll('#guide section')){
   const match=!family.value||group.querySelector('h2').textContent===family.value;
   let count=0;
   for(const item of group.querySelectorAll('details')){
     item.hidden=!match||!item.textContent.toLowerCase().includes(search.value.trim().toLowerCase());
     if(!item.hidden)count++;
   }
   group.hidden=count===0;total+=count;
 }
 document.querySelector('#count').textContent=total?total+' of 20 strategies':'No strategies match these filters.';
}
search.addEventListener('input',filter);family.addEventListener('change',filter);

function showSection(){
 const showing=location.hash==="#strategies";
 const trades=location.hash.startsWith("#strategy-trades/");
 byId("strategy-trades").hidden=!trades;
 const data=["#historical-data","#data"].includes(location.hash); document.querySelector("#data").hidden=!data; document.querySelector("#data-nav").setAttribute("aria-current",data?"page":"false"); document.querySelector("main").hidden=showing||data||trades;
 document.querySelector("#guide").hidden=!showing;
 document.querySelector("#guide-nav").setAttribute("aria-current",showing?"page":"false");
 if(trades){
   byId("strategy-trades-title").focus({preventScroll:true});
   window.scrollTo(0,0);
 }
}
window.addEventListener("hashchange",showSection);
showSection();
(${installChecker.toString()})();
(${installValidation.toString()})();
(${installPaper.toString()})();
(${installHistorical.toString()})(${JSON.stringify(historicalCatalog)},${JSON.stringify(researchExcluded)});
(${installData.toString()})();
history(true).catch(error => { byId("status").textContent = error.message; });
`;

const json = (value, status = 200) => Response.json(value, {status, headers: {"Cache-Control": "no-store"}});
export { candles, settings, simulate };
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/mcp" || url.pathname === "/internal/checker") return checkerRpc(request,env.DB);
    const guestPath = url.pathname.startsWith("/guest/");
    if (guestPath && (!env.RICH_GUEST_KEY || request.headers.get("X-Rich-Guest-Key") !== env.RICH_GUEST_KEY)) {
      return json({error: "Not found."}, 404);
    }
    const pathname = guestPath ? url.pathname.slice("/guest".length) : url.pathname;
    const table = guestPath ? "guest_runs" : "runs";
    if (request.method === "GET" && ["/", "/style.css", "/app.js"].includes(pathname)) {
      const [body, type] = pathname === "/" ? [guestPath ? html.replaceAll('="/', '="/rich/') : html, "text/html"] : pathname === "/style.css" ?
        [css, "text/css"] : [guestPath ? js.replaceAll('"/api/runs', '"/rich/api/runs') : js, "text/javascript"];
      return new Response(body, {headers: {"Content-Type": type + "; charset=utf-8",
        "Content-Security-Policy": "default-src 'self'; object-src 'none'; base-uri 'none'",
        "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store"}});
    }
    if (!env.DB) return json({error: "Run storage is unavailable."}, 503);
    try {
      if (guestPath) {
        await env.DB.exec("CREATE TABLE IF NOT EXISTS guest_runs (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, payload TEXT NOT NULL)");
      }
      if (pathname === "/api/runs" && request.method === "POST") {
        if (request.headers.get("Origin") && request.headers.get("Origin") !== url.origin)
          return json({error: "Invalid request origin."}, 403);
        const type=request.headers.get("Content-Type")||"", scope=guestPath?"pandamami":"owner";
        if(type.startsWith(archiveType))return await uploadPart(request,env,scope);
        if(type.startsWith("application/x-www-form-urlencoded")){
          const data=new URLSearchParams(await request.text());
          if(data.get("operation")!=="data-download")return json({error:"Unknown download."},400);
          return await archiveAction({operation:"data-download",id:data.get("id")},env,scope);
        }
        if (!type.startsWith("application/json"))
          return json({error: "Expected JSON."}, 415);
        let config;
        try { const input=await request.json(); if(typeof input?.operation==="string"){
          if(input.operation.startsWith("data-"))return await archiveAction(input,env,scope,{simulate,settings});
          if(input.operation.startsWith("validation-"))return json(await validationAction(input,env));
          if(input.operation.startsWith("paper-"))return json(await paperAction(input,env,scope));
        } if(input?.operation==="checker-status") return json(await report(env.DB)); config = settings(input); }
        catch (error) { return json({error: error instanceof TypeError ? "Invalid inputs." : error.message}, 400); }
        const bars = candles(config.seed);
        const run = {id: crypto.randomUUID(), created: new Date().toISOString(), dataset: "synthetic-v1",
          settings: config, results: config.selected.map(strategy => simulate(bars, strategy, config))};
        await env.DB.prepare(`INSERT INTO ${table} (id, created_at, payload) VALUES (?, ?, ?)`)
          .bind(run.id, run.created, JSON.stringify(run)).run();
        return json(run, 201);
      }
      if (pathname === "/api/runs" && request.method === "GET") {
        const {results} = await env.DB.prepare(`SELECT id, created_at AS created, json_extract(payload, '$.settings.seed') AS seed, json_array_length(payload, '$.results') AS count FROM ${table} ORDER BY created_at DESC LIMIT 30`).all();
        return json(results);
      }
      const match = pathname.match(/^\/api\/runs\/([a-f0-9-]{36})(\/export)?$/);
      if (match && request.method === "GET") {
        const row = await env.DB.prepare(`SELECT payload FROM ${table} WHERE id = ?`).bind(match[1]).first();
        if (!row) return json({error: "Run not found."}, 404);
        if (match[2]) return new Response(row.payload, {headers: {"Content-Type": "application/json",
          "Content-Disposition": 'attachment; filename="rich-' + match[1] + '.json"', "Cache-Control": "no-store"}});
        return json(JSON.parse(row.payload));
      }
      return json({error: "Not found."}, 404);
    } catch (error) {
      if(error instanceof ArchiveError)return json({error:error.message},400);
      console.error(error);
      return json({error: "Unable to read or save this run."}, 500);
    }
  }
};
