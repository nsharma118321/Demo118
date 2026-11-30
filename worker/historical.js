import { researchStrategies } from './signals.js';
import { positions, scorePath } from './search.js';

const historicalRules = new Map(researchStrategies.flatMap(rule => rule.variants.map((variant,index) => [
  'research:'+rule.id+':'+index,
  {name:rule.name, variant, needsVolume:rule.id==='bollinger-ii'}
])));
const historicalCatalog = Array.from(historicalRules, ([id,rule]) => ({
  id, name:rule.name, parameters:rule.variant.label
}));

// Price files may contain several symbols. Each starts with its own simulation capital.
function historicalBacktest(path, text, config, simulate, worksheetRows) {
  const maxRows = 150000;
  if (!worksheetRows && (typeof text !== 'string' || text.length > 24 * 1024 * 1024))
    throw Error('Use a price file under 24 MiB or split it by symbol or date.');
  const base = path.split('/').pop().replace(/\.[^.]+$/, '');
  const extension = path.split('.').pop().toLowerCase();
  const groups = new Map();
  let count = 0;
  let lackedVolume = false;
  function fail(row, message) { throw Error(path + ', row ' + row + ': ' + message); }
  function columns(keys) {
    const known = new Map(keys.map(key => [String(key).trim().toLowerCase().replace(/[^a-z0-9]/g,''),key]));
    const find = (...names) => names.map(n=>known.get(n)).find(k=>k!==undefined);
    const fields = {
      stamp:find('timestamp','datetime','utctimestamp','timeperiodstart','ts','t'),
      date:find('date','tradingdate','tradedate','tradingsession','traddt','businessdate','bizdt'),
      time:find('time','tradetime','barstarttime'),
      symbol:find('symbol','ticker','tradingsymbol','tckrsymb','stock','stockcode','instrument','instrumentkey','securityid','fininstrmid'),
      open:find('open','openprice','opnpric','o'),high:find('high','highprice','hghpric','h'),
      low:find('low','lowprice','lwpric','l'),close:find('close','closeprice','closingprice','clspric','c'),
      volume:find('volume','vol','v','tottrdqty','ttltradgvol','totaltradedquantity','tradedvolume')
    };
    if ([fields.open,fields.high,fields.low,fields.close].some(k=>k==null) || (fields.stamp??fields.date??fields.time)==null)
      throw Error(path + ': expected timestamp or date plus open, high, low and close columns. Symbol and volume are optional.');
    return fields;
  }
  function price(value) {
    if (typeof value==='number') return value;
    if (typeof value!=='string' || !value.trim()) return NaN;
    const raw=value.trim();
    if(raw.includes(',')&&!/^[+-]?(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d+)?$/.test(raw))return NaN;
    const number=raw.replaceAll(',','');
    return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(number)?Number(number):NaN;
  }
  function timeValue(input, row) {
    let raw=String(input??'').trim();
    if (/^\d{10}$|^\d{13}$/.test(raw)) return {time:Number(raw)*(raw.length===10?1000:1),zoned:true};
    if (/^\d{8}$/.test(raw))raw=raw.slice(0,4)+'-'+raw.slice(4,6)+'-'+raw.slice(6,8);
    const dmy=/^(\d{1,2})[-/]([A-Za-z]{3}|\d{1,2})[-/](\d{4})(.*)$/.exec(raw);
    if(dmy){
      const month=/^\d/.test(dmy[2])?Number(dmy[2]):1+['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(dmy[2].toLowerCase());
      raw=dmy[3]+'-'+String(month).padStart(2,'0')+'-'+dmy[1].padStart(2,'0')+dmy[4];
    }
    const m=/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(raw);
    if(!m)fail(row,'unrecognized timestamp "'+raw.slice(0,60)+'". Use ISO dates or Unix seconds/milliseconds.');
    const year=Number(m[1]),month=Number(m[2]),day=Number(m[3]),hour=Number(m[4]||0),minute=Number(m[5]||0),second=Number(m[6]||0);
    let time=Date.UTC(year,month-1,day,hour,minute,second,Number((m[7]||'').padEnd(3,'0').slice(0,3)));
    if(year<1000||month<1||month>12||day<1||new Date(time).getUTCDate()!==day||hour>23||minute>59||second>59)fail(row,'invalid calendar date or time.');
    const zone=m[8];
    if(zone && zone.toUpperCase()!=='Z'){
      const compact=zone.replace(':',''),h=Number(compact.slice(1,3)),min=Number(compact.slice(3));
      if(h>23||min>59)fail(row,'invalid timezone offset.');
      time-=(compact[0]==='-'?-1:1)*(h*60+min)*60000;
    }
    return {time,zoned:Boolean(zone)};
  }
  function ingest(data, fields, row) {
    if(++count>maxRows)throw Error(path+': split files larger than '+maxRows.toLocaleString('en-US')+' price rows.');
    const symbol=fields.symbol==null?base:String(data[fields.symbol]??'').trim();
    if(!symbol||symbol.length>128)fail(row,'missing or invalid symbol.');
    const stamp=fields.stamp!=null?data[fields.stamp]:fields.date!=null?String(data[fields.date]??'').trim()+(fields.time!=null?' '+String(data[fields.time]??'').trim():''):data[fields.time];
    const {time,zoned}=timeValue(stamp,row);
    const open=price(data[fields.open]),high=price(data[fields.high]),low=price(data[fields.low]),close=price(data[fields.close]);
    if(![open,high,low,close].every(x=>Number.isFinite(x)&&x>0)||high<Math.max(open,close,low)||low>Math.min(open,close))
      fail(row,'invalid OHLC values for '+symbol+'. High and low must contain the open and close.');
    const volume=fields.volume!=null?price(data[fields.volume]):0;
    if(!Number.isFinite(volume)||volume<0)fail(row,'volume must be nonnegative.');
    if(fields.volume==null)lackedVolume=true;
    if(!groups.has(symbol)){
      if(groups.size>=1024)throw Error(path+': split files containing over 1,024 symbols.');
      groups.set(symbol,{bars:[],zoned,hasVolume:false});
    }
    const group=groups.get(symbol);
    if(group.zoned!==zoned)fail(row,'mixed timezone-aware and timezone-free timestamps for '+symbol+'.');
    group.hasVolume ||= volume>0;
    group.bars.push({time,open,high,low,close,volume});
  }
  function delimited() {
    const line=text.slice(0,Math.min(16384,text.indexOf('\n')<0?text.length:text.indexOf('\n')));
    const separator=[',','\t',';','|'].sort((a,b)=>line.split(b).length-line.split(a).length)[0];
    let values=[],value='',quoted=false,fields=null,width=0,record=0;
    function emit(){
      values.push(value.trim());value='';
      if(values.some(Boolean)){
        record++;
        if(fields==null){fields=columns(values);width=values.length;
          for(const k of Object.keys(fields))if(fields[k]!=null)fields[k]=values.indexOf(fields[k]);
        }else{
          if(values.length!==width)fail(record,'column count differs from the header.');
          ingest(values,fields,record);
        }
      }
      values=[];
    }
    for(let i=0;i<text.length;i++){
      const c=text[i];
      if(c==='"'){if(quoted&&text[i+1]==='"'){value+='"';i++;}else quoted=!quoted;}
      else if(!quoted&&c===separator){values.push(value.trim());value='';}
      else if(!quoted&&(c==='\n'||c==='\r')){if(c==='\r'&&text[i+1]==='\n')i++;emit();}
      else value+=c;
    }
    if(quoted)fail(record+1,'unfinished quoted field.');
    emit();
  }
  if (worksheetRows || ['json','ndjson','jsonl'].includes(extension)) {
    let records;
    try{
      if(worksheetRows) records=worksheetRows;
      else if(extension==='json'){
        const parsed=JSON.parse(text.replace(/^\uFEFF/,''));
        records=parsed?.data?.candles??parsed?.candles??parsed?.results??parsed?.bars??parsed?.data??parsed;
      }else records=text.trim().split(/\r?\n/).filter(x=>x.trim()).map(line=>JSON.parse(line));
    }catch{throw Error(path+': invalid JSON price file.');}
    if(!Array.isArray(records))throw Error(path+': expected an array of OHLC rows or a candles array.');
    if(records.length>maxRows)throw Error(path+': too many price rows. Split the file by symbol or date.');
    if(records.length){
      const arrayRows=Array.isArray(records[0]);
      const header=arrayRows&&(worksheetRows||records[0].some(v=>typeof v==='string'&&/^open$/i.test(v.trim())));
      const names=arrayRows?(header?records[0]:['timestamp','open','high','low','close',...(records[0].length>5?['volume']:[])]):Object.keys(records[0]??{});
      const fields=columns(names);
      if(arrayRows)for(const k of Object.keys(fields))if(fields[k]!=null)fields[k]=names.indexOf(fields[k]);
      for(let i=header?1:0;i<records.length;i++){
        const data=records[i];if(!data||typeof data!=='object'||Array.isArray(data)!==arrayRows)fail(i+1,'inconsistent JSON row.');
        ingest(data,fields,i+1);
      }
    }
  }else if(['csv','txt','tsv'].includes(extension))delimited();
  else throw Error(path+': supported price files are CSV, TSV, delimited TXT, JSON and JSON Lines.');
  if(!count)throw Error(path+': no price rows found.');
  const warnings=[];
  if(lackedVolume)warnings.push('At least one series has no volume column. Rules requiring volume are skipped for those series.');
  if([...groups.values()].some(g=>!g.zoned))warnings.push('Timezone-free dates and times are shown in their original market clock. Numeric day-first dates use DD/MM/YYYY.');
  const series=[];
  for(const [symbol,{bars,zoned,hasVolume}] of groups){
    bars.sort((a,b)=>a.time-b.time);
    const deltas=new Map();
    for(let i=1;i<bars.length;i++){
      const delta=bars[i].time-bars[i-1].time;
      if(!delta)throw Error(path+': duplicate timestamp for '+symbol+' at '+new Date(bars[i].time).toISOString().replace(/Z$/,zoned?'Z':'')+'.');
      deltas.set(delta,(deltas.get(delta)||0)+1);
    }
    let step=null,best=0;
    for(const [d,freq] of deltas)if(freq>best||(freq===best&&d<step)){step=d;best=freq;}
    let gaps=0;for(const [d,freq] of deltas)if(d>step)gaps+=freq;
    const display=t=>new Date(t).toISOString().replace(/Z$/,zoned?'Z':'');
    const record={symbol,bars:bars.length,from:display(bars[0].time),to:display(bars.at(-1).time),intervalMinutes:step==null?null:step/60000,gaps,results:[]};
    const market = {bars, positions:new Map()};
    for(const strategy of config.selected){
      const rule=historicalRules.get(strategy);
      if(rule){
        const settings=rule.variant.label;
        if(rule.needsVolume&&!hasVolume){
          record.results.push({strategy,name:rule.name,parameters:settings,skipped:'Requires positive volume data.'});
          continue;
        }
        const score=scorePath(bars,[positions(market,rule.variant)],1,{fee:config.costBps/10000,capital:config.capital,wholeUnits:true});
        record.results.push({strategy,name:rule.name,parameters:settings,roi:score.net/100,
          drawdown:score.dd/100,trades:score.trades,winRate:score.trades?score.wins/score.trades:null});
      }else if(bars.length<config.slow+3){
        record.warning='The three configurable strategies need at least '+(config.slow+3)+' candles for these lookbacks.';
      }else{
        const {name,roi,drawdown,trades,winRate}=simulate(bars,strategy,config);
        record.results.push({strategy,name,roi,drawdown,trades:trades.length,winRate});
      }
    }
    series.push(record);
  }
  return {path,rows:count,series,warnings};
}
export { historicalBacktest, historicalCatalog };

