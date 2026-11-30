import assert from 'node:assert/strict';
import app from '../worker/index.js';
const get=(path,key)=>app.fetch(new Request('https://rich.test'+path,{headers:key?{'X-Rich-Guest-Key':key}:{}}),{RICH_GUEST_KEY:'test'});
assert.equal((await get('/guest/')).status,404);
for(const path of ['/','/guest/']){
 const html=await (await get(path,'test')).text();
 assert.match(html,/href="#strategies">Strategies<\/a><a id="data-nav" href="#historical-data">Historical data<\/a><span class="dataset">Synthetic data/);
 assert.equal(html.split('<dt>Indicators and data</dt>').length-1,20);
 assert.equal(html.split('<dt>Profit target</dt>').length-1,20);
 assert.match(html,/id="strategy-trades-title"/);
 assert.match(html,/id="strategy-trades-ledger"/);
 const script=await (await get(path+'app.js','test')).text();
 assert.match(script,/audit\.href='#strategy-trades\/'\+r\.id;/);
 assert.match(script,/post\('validation-audit',\{candidateId:id\}\)/);
 assert.doesNotMatch(script,/audit\.target/);
 new Function(script);
}
console.log('Both dashboard headers, guide content, scripts and guest gate passed.');

