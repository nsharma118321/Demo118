import { experiment, total, candidate, evaluate, researchExcluded } from './search.js';
async function checkpoint(db){
  const last=await db.prepare('SELECT id,updated FROM checker_scores WHERE experiment=? ORDER BY id DESC LIMIT 1').bind(experiment).first();
  return {completed:(last?.id??-1)+1,total,lastProgressUtc:last?.updated??null};
}
async function advance(db){
  const before=await checkpoint(db);
  const end=Math.min(total,before.completed+32),rows=[];
  for(let id=before.completed;id<end;id++){
    const r=evaluate(id);
    rows.push(db.prepare('INSERT INTO checker_scores(experiment,id,net,dd,worst,trades,wins,score) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(experiment,id) DO NOTHING').bind(experiment,id,r.net,r.dd,r.worst,r.trades,r.wins,r.score));
  }
  if(rows.length)await db.batch(rows);
  return checkpoint(db);
}
async function report(db){
  const state=await checkpoint(db);
  const top=await db.prepare('SELECT id,net,dd,worst,trades,wins,score FROM checker_scores WHERE experiment=? AND score IS NOT NULL ORDER BY score DESC,id LIMIT 30').bind(experiment).all();
  const found=await db.prepare('SELECT name,url,rules FROM strategy_discoveries ORDER BY created DESC,name LIMIT 50').all();
  return {...state,experiment,excluded:researchExcluded,discoveries:found.results,leaders:top.results.map(row=>{
    const {name,timeframe,parameters}=candidate(row.id);
    return {...row,name,timeframe,parameters};
  })};
}
async function recordDiscovery(db,args){
  const fields=['name','url','rules'];
  if(fields.some(k=>typeof args?.[k]!=='string'||!args[k].trim()))throw Error('Provide a strategy name, source URL and published rules.');
  const name=args.name.trim(),rules=args.rules.trim(),url=new URL(args.url);
  if(name.length>160||rules.length>3200||rules.length<50||url.protocol!=='https:'||url.username||url.password||url.href.length>1600)throw Error('Invalid strategy or source.');
  url.hash='';
  const result=await db.prepare('INSERT INTO strategy_discoveries(name,url,rules) VALUES (?,?,?) ON CONFLICT DO NOTHING').bind(name,url.href,rules).run();
  return {added:result.meta.changes===1,name};
}
const toolList=[
  {name:'checker_status',description:'Read synthetic research progress, top ranked candidates, coverage and strategy discoveries.'},
  {name:'advance_checker',description:'Run the next bounded batch and atomically save its scores. Safe to retry.'},
  {name:'record_strategy',description:'Save a sourced strategy research note for review. Include published rules, data requirements and omissions.'}
].map(t=>({...t,inputSchema:t.name==='record_strategy'?{type:'object',properties:{name:{type:'string'},url:{type:'string'},rules:{type:'string'}},required:['name','url','rules'],additionalProperties:false}:{type:'object',properties:{},additionalProperties:false}}));
async function checkerRpc(req,db){
  if(req.method!=='POST')return new Response(null,{status:405});
  if(req.headers.get('Origin')&&req.headers.get('Origin')!==new URL(req.url).origin)return new Response(null,{status:403});
  let rpc;
  try{rpc=await req.json();}catch{return Response.json({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid JSON'}});}
  const reply=o=>Response.json({jsonrpc:'2.0',id:rpc?.id??null,...o},{headers:{'Cache-Control':'no-store'}});
  if(rpc?.method==='server/discover')return reply({result:{supportedVersions:['2026-07-28'],capabilities:{tools:{}}}});
  if(rpc?.method==='initialize')return reply({result:{protocolVersion:rpc.params?.protocolVersion,serverInfo:{name:'Rich strategy checker',version:'1'},capabilities:{tools:{}}}});
  if(rpc?.method==='notifications/initialized')return new Response(null,{status:202});
  if(rpc?.method==='tools/list')return reply({result:{tools:toolList}});
  if(rpc?.method!=='tools/call')return reply({error:{code:-32601,message:'Unknown method'}});
  try{
    const name=rpc.params?.name;
    if(!toolList.some(t=>t.name===name))throw Error('Unknown tool');
    const data=name==='advance_checker'?await advance(db):name==='checker_status'?await report(db):await recordDiscovery(db,rpc.params.arguments);
    if(name==='checker_status'){
      const health=await db.prepare("SELECT COUNT(*) AS studies, COUNT(CASE WHEN json_array_length(state,'$.bars')=json_extract(state,'$.seedCount') THEN 1 END) AS awaiting, COUNT(CASE WHEN json_array_length(state,'$.bars')>json_extract(state,'$.seedCount') AND json_extract(state,'$.bars[#-1][0]')+180000*json_extract(state,'$.timeframe')<? THEN 1 END) AS stale FROM paper_trials").bind(Date.now()).first();
      data.paperFeedHealth=health;
    }
    return reply({result:{content:[{type:'text',text:JSON.stringify(data)}]}});
  }catch(e){console.error('Rich checker:',e.message);return reply({result:{isError:true,content:[{type:'text',text:'Checker request failed: '+e.message}]}});}
}
export { report, checkerRpc };
