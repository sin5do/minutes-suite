'use strict';
// Minutes Connect. AWS Lambda Node.js 24. No third-party relay or telemetry.
const crypto = require('node:crypto');
const env = process.env;
const now = () => Math.floor(Date.now()/1000);
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const noPing = {parse:[]};
const row = (...components) => ({type:1,components});
const button = (custom_id,label,style=2) => ({type:2,custom_id,label,style});
const notice = content => ({type:4,data:{content,flags:64,allowed_mentions:noPing}});
const replace = (content,embeds=[],components=[]) => ({type:7,data:{content,embeds,components,allowed_mentions:noPing}});
const urlRE = /^https:\/\/discord\.com\/api\/(?:v10\/)?webhooks\/(\d{15,22})\/[\w.-]{40,200}$/;
const idRE = /^\d{15,22}$/;
const guard = ok => { if (!ok) throw Error('invalid'); };
const http = async (url, options={}) => {
  const r=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(7000)});
  guard(r.ok);
  return r.status===204 ? {} : r.json();
};
function verify(event) {
  const h=Object.fromEntries(Object.entries(event.headers||{}).map(([k,v])=>[k.toLowerCase(),v]));
  const ts=h['x-signature-timestamp'], signature=h['x-signature-ed25519'];
  guard(event.requestContext.http.method==='POST' && /^\d{10}$/.test(ts) && Math.abs(now()-Number(ts))<180);
  guard(/^[0-9a-f]{128}$/i.test(signature) && event.body.length<500000);
  const body=Buffer.from(event.body,event.isBase64Encoded?'base64':'utf8');
  const key=crypto.createPublicKey({format:'der',type:'spki',key:Buffer.from('302a300506032b6570032100'+env.PUB,'hex')});
  guard(crypto.verify(null,Buffer.concat([Buffer.from(ts),body]),key,Buffer.from(signature,'hex')));
  return JSON.parse(body.toString('utf8'));
}
function owner(i) {
  return i.application_id===env.APP && i.guild_id===env.GUILD &&
    i.member?.user?.id===env.OWNER && i.authorizing_integration_owners?.['1']===env.OWNER &&
    i.channel_id===env.THREAD && [10,11].includes(i.channel?.type);
}
const credential = /discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/|hooks\.slack\.com\/services\/|xox[baprs]-[\w-]{10,}|sk-(?:ant-|proj-)?[\w-]{20,}|(?:gh[pousr]_|github_pat_)[\w-]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----|[\w-]{23,30}\.[\w-]{6}\.[\w-]{25,}|Bearer\s+\S{12,}/i;
function validText(t) {
  return typeof t==='string' && t.trim() && t.length<=1800 &&
    !credential.test(t.normalize('NFKC').replace(/\p{Cf}/gu,'')) &&
    !/discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/|[\u202a-\u202e\u2066-\u2069]|\x60\x60\x60/i.test(t);
}
function targets(cfg) {
  const list=cfg.targets;
  guard(Array.isArray(list) && list.length>0 && list.length<=8 && list.filter(t=>t.kind==="x").length<=1);
  const names=new Set();
  for(const t of list) {
    guard(typeof t.name==='string' && /^[\p{L}\p{N} _#@.ー-]{1,32}$/u.test(t.name) && !names.has(t.name));
    names.add(t.name);
    if(t.kind==='discord') guard(urlRE.test(t.url) && idRE.test(t.channel));
    else if(t.kind==='slack') guard(/^xoxp-/.test(t.token) && /^[CG][A-Z0-9]{7,20}$/.test(t.channel) && /^[UW][A-Z0-9]{7,20}$/.test(t.user));
    else if(t.kind==='x') guard(/^[a-zA-Z0-9_]{1,15}$/.test(t.user) && /^https:\/\/[a-z0-9]+\.lambda-url\.[a-z0-9-]+\.on\.aws\/x$/.test(t.redirect) && [t.clientId,t.clientSecret].every(v=>typeof v==='string' && v.length>5));
    else guard(false);
  }
  return list;
}
const label = t=>t.kind==='x'?'X @'+t.user+' ｜ '+t.name:(t.kind==='discord'?'Discord':'Slack')+' ｜ '+t.name+' ｜ '+t.channel;
async function xSecret(value) {
  guard(env.XSECRET);
  const sdk=require('@aws-sdk/client-secrets-manager');
  const client=new sdk.SecretsManagerClient({maxAttempts:1});
  const SecretId=env.XSECRET;
  if(value) return client.send(new sdk.PutSecretValueCommand({SecretId,SecretString:JSON.stringify(value)}));
  return JSON.parse((await client.send(new sdk.GetSecretValueCommand({SecretId}))).SecretString);
}
async function exchange(t,fields,request=http){
  const grant=await request('https://api.x.com/2/oauth2/token',{
    method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',
    Authorization:'Basic '+Buffer.from(t.clientId+':'+t.clientSecret).toString('base64')},
    body:new URLSearchParams(fields).toString()});
  guard(grant.access_token && grant.expires_in);
  return {client:t.clientId,token:grant.access_token,refresh:grant.refresh_token||fields.refresh_token,expires:now()+Number(grant.expires_in)};
}
async function checkX(t,a,request){
  guard(a.client===t.clientId && a.token);
  const me=await request('https://api.x.com/2/users/me',{headers:{Authorization:'Bearer '+a.token}});
  guard(me.data?.username?.toLowerCase()===t.user.toLowerCase() && (!a.id||a.id===me.data.id));
  return me.data.id;
}
async function beginX(io=aws){
  guard(env.XSECRET);
  const {cfg,version}=await io.config();
  const t=targets(cfg).find(v=>v.kind==='x');
  guard(t);
  const verifier=crypto.randomBytes(48).toString('base64url'), state=crypto.randomBytes(24).toString('hex');
  await io.put('x-'+state,{version,verifier,exp:now()+600});
  return {authorize:'https://x.com/i/oauth2/authorize?'+new URLSearchParams({response_type:'code',
    client_id:t.clientId,redirect_uri:t.redirect,scope:'tweet.read users.read tweet.write offline.access',state,
    code_challenge:crypto.createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'}).toString()};
}
async function finishX(event,io=aws,request=http,save=xSecret){
  const {state,code}=event.queryStringParameters||{};
  guard(env.XSECRET && /^[a-f0-9]{48}$/.test(state) && code);
  const st=await io.take('x-'+state);
  guard(st && st.exp>now());
  const {cfg,version}=await io.config();
  const t=targets(cfg).find(v=>v.kind==='x');
  guard(st.version===version && t && new URL(t.redirect).host===event.requestContext.domainName);
  const a=await exchange(t,{grant_type:'authorization_code',code,redirect_uri:t.redirect,code_verifier:st.verifier},request);
  a.id=await checkX(t,a,request);
  guard(a.refresh && a.id);
  await save(a);
}
async function publish(t,text,request=http,secret=xSecret) {
  const post=(url,obj,auth)=>request(url,{method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:auth}:{})},body:JSON.stringify(obj)});
  if(t.kind==='discord') {
    const hook=await request(t.url);
    guard(hook.type===1 && hook.channel_id===t.channel && hook.guild_id && hook.guild_id!==env.GUILD);
    guard((await post(t.url+'?wait=true',{content:text,allowed_mentions:noPing,flags:4})).id);
  } else if(t.kind==='slack') {
    const auth='Bearer '+t.token;
    const me=await post('https://slack.com/api/auth.test',{},auth);
    guard(me.ok && me.user_id===t.user && !me.bot_id);
    const safe=text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
    const result=await post('https://slack.com/api/chat.postMessage',{channel:t.channel,text:safe,mrkdwn:false,parse:'none',unfurl_links:false,unfurl_media:false},auth);
    guard(result.ok && result.ts);
  } else {
    let a=await secret();
    guard(a.client===t.clientId && a.refresh && a.id);
    if(a.expires<now()+120){
      a={...await exchange(t,{grant_type:'refresh_token',refresh_token:a.refresh},request),id:a.id};
      await secret(a);
    }
    await checkX(t,a,request);
    guard((await post('https://api.x.com/2/tweets',{text},'Bearer '+a.token)).data?.id);
  }
}
const aws={
  async config() {
    const {SecretsManagerClient,GetSecretValueCommand}=require('@aws-sdk/client-secrets-manager');
    const secret=await new SecretsManagerClient({maxAttempts:1}).send(new GetSecretValueCommand({SecretId:env.SECRET}));
    return {cfg:JSON.parse(secret.SecretString),version:secret.VersionId};
  },
  async put(key,state) {
    const {DynamoDBClient,PutItemCommand}=require('@aws-sdk/client-dynamodb');
    await new DynamoDBClient({maxAttempts:1}).send(new PutItemCommand({TableName:env.TABLE,
      Item:{id:{S:key},ttl:{N:String(state.exp)},data:{S:JSON.stringify(state)}},ConditionExpression:'attribute_not_exists(id)'}));
  },
  async take(key) {
    const {DynamoDBClient,DeleteItemCommand}=require('@aws-sdk/client-dynamodb');
    const res=await new DynamoDBClient({maxAttempts:1}).send(new DeleteItemCommand({TableName:env.TABLE,
      Key:{id:{S:key}},ReturnValues:'ALL_OLD'}));
    return res.Attributes?JSON.parse(res.Attributes.data.S):null;
  },
  async queue(payload) {
    const {LambdaClient,InvokeCommand}=require('@aws-sdk/client-lambda');
    const result=await new LambdaClient({maxAttempts:1}).send(new InvokeCommand({
      FunctionName:env.AWS_LAMBDA_FUNCTION_NAME,InvocationType:'Event',Payload:Buffer.from(JSON.stringify(payload))}));
    guard(result.StatusCode===202);
  },
  publish,
  async report(token,content) {
    await http('https://discord.com/api/v10/webhooks/'+env.APP+'/'+encodeURIComponent(token)+'/messages/@original',
      {method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({content,components:[],embeds:[],allowed_mentions:noPing})});
  }
};
const preview=text=>[{title:'送信する本文',description:'\x60\x60\x60\n'+text+'\n\x60\x60\x60'}];
async function draft(io,state) {
  const key=crypto.randomBytes(16).toString('hex');
  await io.put(key,state);
  return key;
}
async function interact(i,io=aws) {
  if(i.type===1) return {type:1};
  if(!owner(i)) return notice('設定した本人のtimes公開スレッドだけで使えます。');
  if(i.type===2) {
    const m=i.data.resolved?.messages?.[i.data.target_id];
    if(i.data.type!==3 || i.data.name!=='外部に共有' || !m || m.author.id!==env.OWNER ||
       m.author.bot || m.webhook_id || m.channel_id!==i.channel_id || ![0,19].includes(m.type) || !validText(m.content))
      return notice('自分の本文付き投稿を選択してください。1,800文字まで。認証情報や連続するバッククォート3個は使えません。');
    const text=m.content.replace(/<(?:@!?|@&|#)\d+>/g,'［内部メンション］');
    const k=await draft(io,{step:'edit',channel:i.channel_id,exp:now()+300});
    return {type:9,data:{title:'外部共有 ｜ 本文のみ',custom_id:'edit:'+k,components:[row(
      {type:4,style:2,label:'社名・氏名・社内URLを確認してください',custom_id:'text',required:true,max_length:1800,value:text})]}};
  }
  const [action,key]=i.data.custom_id.split(':');
  guard(/^[a-f0-9]{32}$/.test(key));
  const st=await io.take(key);
  if(!st || st.exp<=now() || st.channel!==i.channel_id) return notice('期限切れまたは操作済みです。原文からやり直してください。');
  if(action==='cancel') return replace('キャンセルしました。送信はありません。');
  guard(st.step===action);
  const {cfg,version}=await io.config();
  const list=targets(cfg);
  if(action==='edit' && i.type===5) {
    const text=i.data.components[0].components[0].value.trim();
    if(!validText(text)) return notice('本文が空、長すぎる、または共有できない形式です。');
    const k=await draft(io,{step:'select',channel:st.channel,hash:digest(text),version,exp:now()+180});
    return {type:4,data:{flags:64,content:'外部に出す本文です。宛先を選択後、最終確認があります。',embeds:preview(text),
      allowed_mentions:noPing,components:[row({type:3,custom_id:'select:'+k,placeholder:'宛先を選択（複数可）',
        min_values:1,max_values:list.length,options:list.map((t,j)=>({label:label(t),value:String(j)}))}),row(button('cancel:'+k,'キャンセル'))]}};
  }
  guard(i.type===3 && (i.message.flags&64) && st.version===version);
  const text=i.message.embeds[0].description.slice(4,-4);
  guard(validText(text) && st.hash===digest(text));
  if(action==='select') {
    const ids=[...new Set(i.data.values)];
    guard(ids.length && ids.every(n=>/^[0-7]$/.test(n) && list[n]));
    const names=ids.map(n=>label(list[n]));
    const k=await draft(io,{...st,step:'send',ids,exp:now()+180});
    return replace('**外部へ送信します**\n'+names.join('\n')+'\n送信後の取り消し・編集同期はありません。',preview(text),
      [row(button('cancel:'+k,'キャンセル'),button('send:'+k,ids.length+'件へ送信',4))]);
  }
  guard(action==='send');
  const job=await draft(io,{...st,step:'worker',exp:now()+120});
  await io.queue({job,text,token:i.token});
  return replace('送信を受け付けました。結果が出るまで再送しないでください。');
}
async function worker(event,io=aws) {
  const st=await io.take(event.job);
  if(!st || st.step!=='worker') return;
  let result='設定変更または期限切れのため中止しました。';
  try {
    const {cfg,version}=await io.config();
    guard(version===st.version && st.exp>now() && digest(event.text)===st.hash);
    const list=targets(cfg);
    result=(await Promise.all(st.ids.map(async n=>{
      const t=list[n];
      try {await io.publish(t,event.text);return '✅ '+label(t);}
      catch {return '⚠️ '+label(t)+' ｜ 送信未確認。再送前に宛先を確認してください。';}
    }))).join('\n');
  } catch {}
  await io.report(event.token,result);
}
async function register() {
  const {cfg}=await aws.config();
  targets(cfg);
  guard(cfg.botToken && !cfg.botToken.includes(' '));
  const response=await http('https://discord.com/api/v10/applications/'+env.APP+'/commands',{
    method:'POST',headers:{Authorization:'Bot '+cfg.botToken,'Content-Type':'application/json'},
    body:JSON.stringify({type:3,name:'外部に共有',integration_types:[1],contexts:[0]})});
  return {registered:response.name,removeBotToken:true};
}
exports.handler=async event=>{
  if(event.requestContext) {
    if(event.requestContext.http.method==='GET' && event.rawPath==='/x'){
      const headers={'cache-control':'no-store','referrer-policy':'no-referrer','content-type':'text/plain; charset=utf-8'};
      try{await finishX(event);return {statusCode:200,headers,body:'Xの連携が完了しました。この画面は閉じてください。'};}
      catch{return {statusCode:400,headers,body:'連携できません。設定を確認し、AWSで認証リンクを作り直してください。'};}
    }
    let i;
    try {i=verify(event);} catch {return {statusCode:401,body:'Unauthorized'};}
    let result;
    try {result=await interact(i);}
    catch {result=notice('処理を確認できません。設定・期限・送信先を確認してください。');}
    return {statusCode:200,headers:{'content-type':'application/json'},body:JSON.stringify(result)};
  }
  try {
    if(event.setup==='x') return await beginX();
    if(event.setup==='register') return await register();
    if(event.job) {await new Promise(r=>setTimeout(r,1800)); await worker(event);}
    return {ok:true};
  } catch {return {ok:false,help:'Check secret, app ID, user install and permissions.'};}
};
exports.test={interact,verify,worker,publish,targets,beginX,finishX};
