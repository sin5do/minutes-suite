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
const formats = new Map([
  ['image/jpeg','jpg'], ['image/png','png'], ['image/gif','gif'], ['image/webp','webp']
]);
const imageLimit = 8 * 1024 * 1024;
function validImage(a) {
  if(!a || !formats.has(a.type) || !Number.isSafeInteger(a.size) || a.size<=0 ||
      a.size>imageLimit || !idRE.test(a.id) || typeof a.url!=='string' || a.url.length>2048) return false;
  try {
    const u=new URL(a.url);
    return u.origin==='https://cdn.discordapp.com' && !u.username && !u.password && !u.hash &&
      u.pathname.startsWith('/attachments/'+env.THREAD+'/'+a.id+'/') &&
      /^\/attachments\/\d+\/\d+\/[^/]+$/.test(u.pathname);
  } catch { return false; }
}
function imageChoices(m) {
  return (m.attachments||[]).slice(0,10).map((a,n)=>({
    id:a.id,type:a.content_type,size:a.size,url:a.url,num:n+1
  })).filter(validImage);
}
function checkImages(images) {
  guard(Array.isArray(images) && images.length<=4 && images.every(validImage) &&
    images.reduce((sum,a)=>sum+a.size,0)<=imageLimit);
}
function signatureOK(bytes,type) {
  switch(type){
    case 'image/png': return bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a';
    case 'image/jpeg': return bytes.subarray(0,3).toString('hex')==='ffd8ff';
    case 'image/gif': return /^GIF8[79]a$/.test(bytes.subarray(0,6).toString('ascii'));
    case 'image/webp': return bytes.subarray(0,4).toString()==='RIFF' && bytes.subarray(8,12).toString()==='WEBP';
    default: return false;
  }
}
async function downloadImage(a,request=fetch) {
  guard(validImage(a));
  const r=await request(a.url,{redirect:'error',signal:AbortSignal.timeout(7500)});
  guard(r.ok && r.headers.get('content-type')?.split(';')[0]===a.type);
  const chunks=[];
  let size=0;
  for await(const chunk of r.body){
    size+=chunk.length;
    guard(size<=a.size);
    chunks.push(chunk);
  }
  const bytes=Buffer.concat(chunks);
  guard(size===a.size && signatureOK(bytes,a.type));
  return {bytes,type:a.type,name:'image-'+a.num+'.'+formats.get(a.type)};
}
function slackText(text) {
  // Only create link markup for visible, literal HTTP(S) URLs.
  const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const parts=text.split(/(https?:\/\/[^\s<>"|`、。！？「」『』（）]+)/gi);
  return parts.map((s,i)=>{
    if(i%2===0) return escape(s);
    let link=s.replace(/[.,!?;:]+$/,'');
    while(link.endsWith(')') && link.split(')').length>link.split('(').length) link=link.slice(0,-1);
    try {
      const u=new URL(link);
      guard(!u.username && !u.password && !link.includes('\\'));
      return '<'+escape(link)+'>'+escape(s.slice(link.length));
    } catch {return escape(s);}
  }).join('');
}
async function slackFiles(t,files,safe,post,upload,request) {
  const auth='Bearer '+t.token;
  const entries=await Promise.all(files.map(async file=>{
    const ticket=await request('https://slack.com/api/files.getUploadURLExternal',{
      method:'POST',headers:{Authorization:auth,'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({filename:file.name,length:String(file.bytes.length)}).toString()});
    if(ticket.error==='missing_scope') throw Error('files:write');
    guard(ticket.ok && /^F[A-Z0-9]+$/.test(ticket.file_id));
    const url=new URL(ticket.upload_url);
    guard(url.origin==='https://files.slack.com' && url.pathname.startsWith('/upload/') &&
      !url.username && !url.password);
    const response=await upload(url.href,{method:'POST',body:file.bytes,redirect:'error',
      headers:{'Content-Type':'application/octet-stream'},signal:AbortSignal.timeout(10000)});
    guard(response.ok);
    return {id:ticket.file_id,title:file.name};
  }));
  const result=await post('https://slack.com/api/files.completeUploadExternal',
    {files:entries,channel_id:t.channel,...(safe?{initial_comment:safe}:{})},auth);
  guard(result.ok);
}

async function publish(t,text,request=http,secret=xSecret,files=[],upload=fetch) {
  guard(!files.length || ['slack','discord'].includes(t.kind));
  const post=(url,obj,auth)=>request(url,{method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:auth}:{})},body:JSON.stringify(obj)});
  if(t.kind==='discord') {
    const hook=await request(t.url);
    guard(hook.type===1 && hook.channel_id===t.channel && hook.guild_id && hook.guild_id!==env.GUILD);
    const data={content:text,allowed_mentions:noPing,flags:4};
    if(files.length){
      const form=new FormData();
      form.append('payload_json',JSON.stringify({...data,attachments:files.map((f,id)=>({id,filename:f.name}))}));
      files.forEach((f,id)=>form.append('files['+id+']',new Blob([f.bytes],{type:f.type}),f.name));
      guard((await request(t.url+'?wait=true',{method:'POST',body:form})).id);
    } else guard((await post(t.url+'?wait=true',data)).id);
  } else if(t.kind==='slack') {
    const auth='Bearer '+t.token;
    const me=await post('https://slack.com/api/auth.test',{},auth);
    guard(me.ok && me.user_id===t.user && !me.bot_id);
    const safe=slackText(text);
    if(files.length) return slackFiles(t,files,safe,post,upload,request);
    const result=await post('https://slack.com/api/chat.postMessage',{channel:t.channel,text:safe,
      mrkdwn:true,link_names:false,unfurl_links:false,unfurl_media:false},auth);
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
  download:downloadImage,
  publish:(t,text,files)=>publish(t,text,http,xSecret,files),
  async report(token,content) {
    await http('https://discord.com/api/v10/webhooks/'+env.APP+'/'+encodeURIComponent(token)+'/messages/@original',
      {method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({content,components:[],embeds:[],allowed_mentions:noPing})});
  }
};
const preview=(text,images=[])=>[
  {title:text?'送信する本文':'本文なし',description:'```\n'+text+'\n```',
    ...(images.length===10?{image:{url:images[9].url},footer:{text:'画像 '+images[9].num}}:{})},
  ...images.slice(0,9).map(a=>({title:'画像 '+a.num,image:{url:a.url}}))
];
async function destinations(io,st,text,list,images,first) {
  checkImages(images);
  guard(text || images.length);
  const options=list.flatMap((t,j)=>images.length && t.kind==='x'?[]:[{label:label(t),value:String(j)}]);
  if(!options.length) return replace('画像を送れる宛先がありません。');
  const k=await draft(io,{...st,step:'select',images,exp:now()+180});
  const res=replace((images.length?'画像'+images.length+'枚（Xは対象外）':'本文のみ')+' ｜ 宛先を選択後、最終確認があります。',
    preview(text,images),[row({type:3,custom_id:'select:'+k,placeholder:'宛先を選択（複数可）',
      min_values:1,max_values:options.length,options}),row(button('cancel:'+k,'キャンセル'))]);
  return first?{type:4,data:{...res.data,flags:64}}:res;
}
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
    const images=m?imageChoices(m):[];
    if(i.data.type!==3 || i.data.name!=='外部に共有' || !m || m.author.id!==env.OWNER ||
       m.author.bot || m.webhook_id || m.channel_id!==i.channel_id || ![0,19].includes(m.type) || !(validText(m.content) || (!m.content && images.length)))
      return notice('本人の本文または対応画像が必要です。1,800文字まで。認証情報や連続するバッククォート3個は使えません。');
    const text=(m.content||"").replace(/<(?:@!?|@&|#)\d+>/g,'［内部メンション］');
    const k=await draft(io,{step:'edit',images,channel:i.channel_id,exp:now()+300});
    return {type:9,data:{title:images.length?'外部共有 ｜ 次に画像を選択':'外部共有 ｜ 本文のみ',custom_id:'edit:'+k,components:[row(
      {type:4,style:2,label:'社名・氏名・社内URLを確認してください',custom_id:'text',required:!images.length,max_length:1800,...(text?{value:text}:{})})]}};
  }
  const [action,key]=i.data.custom_id.split(':');
  guard(/^[a-f0-9]{32}$/.test(key));
  const st=await io.take(key);
  if(!st || st.exp<=now() || st.channel!==i.channel_id) return notice('期限切れまたは操作済みです。原文からやり直してください。');
  if(action==='cancel') return replace('キャンセルしました。送信はありません。');
  guard(st.step===action || (st.step==='images' && action==='plain'));
  const {cfg,version}=await io.config();
  const list=targets(cfg);
  if(action==='edit' && i.type===5) {
    const text=(i.data.components[0].components[0].value??'').trim();
    const choices=st.images||[];
    if(!validText(text) && !(text==='' && choices.length))
      return notice('本文が空、長すぎる、または共有できない形式です。');
    const state={channel:st.channel,hash:digest(text),version};
    if(!choices.length) return destinations(io,state,text,list,[],true);
    const k=await draft(io,{...state,step:'images',images:choices,exp:now()+180});
    return {type:4,data:{flags:64,content:'共有する画像を選択（最大4枚・合計8 MiB）。位置情報などのメタデータも送られます。対応画像のみ表示します。',
      embeds:preview(text,choices),allowed_mentions:noPing,components:[
        row({type:3,custom_id:'images:'+k,placeholder:'画像を選ぶ（複数可）',min_values:1,max_values:Math.min(4,choices.length),
          options:choices.map((a,j)=>({label:'画像 '+a.num+' ・ '+formats.get(a.type)+' ・ '+Math.ceil(a.size/1024)+' KiB',value:String(j)}))}),
        row(...(text?[button('plain:'+k,'本文のみ')]:[]),button('cancel:'+k,'キャンセル'))]}};
  }
  guard(i.type===3 && (i.message.flags&64) && st.version===version);
  const text=i.message.embeds[0].description.slice(4,-4);
  guard((validText(text) || (text==='' && st.images?.length)) && st.hash===digest(text));
  if(action==='plain'||action==='images'){
    if(action==='plain') return destinations(io,st,text,list,[],false);
    const ids=[...new Set(i.data.values)];
    guard(ids.length && ids.every(n=>/^[0-9]$/.test(n) && st.images[n]));
    const images=ids.map(n=>st.images[n]);
    if(images.reduce((n,a)=>n+a.size,0)>imageLimit) return replace('画像の合計が8 MiBを超えています。元の投稿から枚数を減らしてやり直してください。');
    return destinations(io,st,text,list,images,false);
  }
  if(action==='select') {
    const ids=[...new Set(i.data.values)];
    guard(ids.length && ids.every(n=>/^[0-7]$/.test(n) && list[n]));
    guard(!st.images?.length || ids.every(n=>list[n].kind!=='x'));
    const names=ids.map(n=>label(list[n]));
    const k=await draft(io,{...st,step:'send',ids,exp:now()+180});
    return replace('**外部へ送信します**\n'+names.join('\n')+'\n送信後の取り消し・編集同期はありません。'+(st.images?.length?' 画像'+st.images.length+'枚を含みます。':' 本文のみ。'),preview(text,st.images),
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
    const images=st.images||[];
    checkImages(images);
    guard((event.text || images.length) && (!images.length || st.ids.every(n=>list[n].kind!=='x')));
    result='画像を取得できなかったため送信を中止しました。';
    const files=await Promise.all(images.map(a=>io.download(a)));
    result=(await Promise.all(st.ids.map(async n=>{
      const t=list[n];
      try {await io.publish(t,event.text,files);return '✅ '+label(t);}
      catch (err) {
        if(err.message==='files:write') return '⚠️ '+label(t)+' ｜ Slackのfiles:write権限を追加し、再認証してください。';
        return '⚠️ '+label(t)+' ｜ 送信未確認。再送前に宛先を確認してください。';}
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
exports.test={slackText,imageChoices,downloadImage,interact,verify,worker,publish,targets,beginX,finishX};
