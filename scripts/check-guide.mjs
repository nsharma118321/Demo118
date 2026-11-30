import assert from 'node:assert/strict';
import app from '../worker/index.js';
const get=(path,key)=>app.fetch(new Request('https://rich.test'+path,{headers:key?{'X-Rich-Guest-Key':key}:{}}),{RICH_GUEST_KEY:'test'});
assert.equal((await get('/guest/')).status,404);
for(const path of ['/','/guest/']){
 const html=await (await get(path,'test')).text();
 assert.match(html,/href="#strategies">Strategies<\/a><a id="data-nav" href="#historical-data">Historical data<\/a><span class="dataset">Synthetic data/);
 assert.equal(html.split('<dt>Indicators and data</dt>').length-1,20);
 assert.equal(html.split('<dt>Profit target</dt>').length-1,20);
 new Function(await (await get(path+'app.js','test')).text());
}
console.log('Both dashboard headers, guide content, scripts and guest gate passed.');

