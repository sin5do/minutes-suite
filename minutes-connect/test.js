'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const crypto=require('node:crypto');
const {handler,test:{interact,worker,publish,targets,beginX,finishX}}=require('./index');
const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
Object.assign(process.env,{APP:'1',GUILD:'2',OWNER:'3',THREAD:'4',PUB:publicKey.export({type:'spki',format:'der'}).toString('hex').slice(-64)});
const msg={content:'新しいTips',channel_id:'4',type:0,author:{id:'3'}};
const i={application_id:'1',guild_id:'2',channel_id:'4',channel:{type:11},member:{user:{id:'3'}},authorizing_integration_owners:{1:'3'},
  type:2,data:{type:3,name:'外部に共有',target_id:'5',resolved:{messages:{5:msg}}}};
const list=[
  {kind:'discord',name:'Tips',channel:'123456789012345678',url:'https://discord.com/api/webhooks/123456789012345678/'+'m'.repeat(60)},
  {kind:'slack',name:'Team',channel:'C12345678',user:'U12345678',token:'xoxp-example'},
  {kind:'x',name:'Public',user:'tester',clientId:'example1',clientSecret:'example2',redirect:'https://demo.lambda-url.ap-northeast-1.on.aws/x'}
];
function mock(){
  const db=new Map();
  return {db,jobs:[],sent:[],version:'v1',result:'',
    async put(k,v){db.set(k,v);},async take(k){const v=db.get(k);db.delete(k);return v;},
    async config(){return {cfg:{targets:list},version:this.version};},
    async queue(v){this.jobs.push(v);},async publish(t,text){this.sent.push([t.kind,text]);},async report(tok,s){this.result=s;}};
}
function signed(obj,t=String(Math.floor(Date.now()/1000))){
  const body=JSON.stringify(obj);
  return {requestContext:{http:{method:'POST'}},headers:{'x-signature-timestamp':t,'x-signature-ed25519':crypto.sign(null,Buffer.from(t+body),privateKey).toString('hex')},body};
}
async function preview(io){
  const modal=await interact(i,io);
  assert.equal(modal.type,9);
  const edit={...i,type:5,data:modal.data};
  edit.data.components[0].components[0].value='編集後の本文';
  const r=await interact(edit,io);
  assert.equal(r.data.flags,64);
  const select={...i,type:3,message:r.data,data:{custom_id:r.data.components[0].components[0].custom_id,values:['0','2']}};
  const result=await interact(select,io);
  assert.equal(io.jobs.length,0);
  assert.ok(!JSON.stringify([...io.db.values()]).includes('編集後の本文'));
  return {...i,type:3,message:{...result.data,flags:64},token:'ephemeral',data:{custom_id:result.data.components[0].components[1].custom_id}};
}
test('Signed ping, tampering, stale signatures, unsigned setup',async()=>{
  const e=signed({type:1});
  assert.equal(JSON.parse((await handler(e)).body).type,1);
  assert.equal((await handler({...e,body:'{}'})).statusCode,401);
  assert.equal((await handler(signed({type:1},'1000000000'))).statusCode,401);
  assert.equal((await handler({...e,headers:{},setup:'register'})).statusCode,401);
});
test('Reject a different owner, source, author, app, private thread or webhook',async()=>{
  for(const diff of [{member:{user:{id:'0'}}},{authorizing_integration_owners:{1:'9'}},{channel_id:'0'},{guild_id:'0'},{application_id:'0'},{channel:{type:12}}])
    assert.equal((await interact({...i,...diff},mock())).type,4);
  for(const diff of [{author:{id:'9'}},{webhook_id:'1'},{content:list[0].url}])
    assert.equal((await interact({...i,data:{...i.data,resolved:{messages:{5:{...msg,...diff}}}}},mock())).type,4);
});
test('Only selected destinations once, including concurrent clicks and queue redelivery',async()=>{
  const io=mock(),b=await preview(io);
  await Promise.all([interact(b,io),interact(b,io)]);
  assert.equal(io.jobs.length,1);
  await Promise.all([worker(io.jobs[0],io),worker(io.jobs[0],io)]);
  assert.deepEqual(io.sent,[['discord','編集後の本文'],['x','編集後の本文']]);
});
test('Cancel, expired, changed targets and changed payload fail closed',async()=>{
  for(const why of ['cancel','expired','changed','tamper']){
    const io=mock(), b=await preview(io);
    if(why==='cancel') b.data.custom_id=b.data.custom_id.replace('send:','cancel:');
    if(why==='expired') [...io.db.values()][0].exp=0;
    if(why==='changed') io.version='new';
    if(why==='tamper') b.message.embeds[0].description='tampered';
    if(['changed','tamper'].includes(why)) await assert.rejects(interact(b,io));
    else await interact(b,io);
    assert.equal(io.jobs.length,0);
  }
});
test('Three provider requests, redirected webhook and malicious URL',async()=>{
  const sent=[];
  const fake=async(url,options)=>{
    if(url===list[0].url) return {channel_id:list[0].channel,guild_id:'8',type:1};
    if(url.endsWith('auth.test')) return {ok:true,user_id:list[1].user};
    if(url.endsWith('/me')) return {data:{username:'tester',id:'10'}};
    sent.push(JSON.parse(options.body));return {id:'9',data:{id:'9'},ok:true,ts:'1'};
  };
  for(const t of targets({targets:list})) await publish(t,'@everyone <@U12345678>',fake,async()=>({client:'example1',refresh:'test',id:'10',expires:9999999999,token:'mock'}));
  assert.equal(sent.length,3);
  assert.deepEqual(sent[0].allowed_mentions.parse,[]);
  assert.ok(sent[1].text.includes('&lt;'));
  await assert.rejects(publish({...list[0],channel:'999'},'test',fake));
  assert.throws(()=>targets({targets:[{...list[0],url:'https://example.org/'}]}));
});
test('OAuth PKCE state is single-use and the account must match',async()=>{
  process.env.XSECRET='mock';
  const io=mock();
  const event=async()=>({queryStringParameters:{state:new URL((await beginX(io)).authorize).searchParams.get('state'),code:'example'},
    requestContext:{domainName:new URL(list[2].redirect).host}});
  const e=await event();
  let user='tester', saved;
  const fake=async url=>url.endsWith('/me')?{data:{username:user,id:'10'}}:{access_token:'access',refresh_token:'r',expires_in:7200};
  await finishX(e,io,fake,a=>saved=a);
  assert.equal(saved.id,'10');
  await assert.rejects(finishX(e,io,fake,()=>{}));
  user='other';
  await assert.rejects(finishX(await event(),io,fake,()=>{}));
});

test('Reject likely secrets at initial selection and after editing',async()=>{
  for(const content of ['sk-'+'a'.repeat(32),'xoxp-'+'b'.repeat(24),
      'https://hooks.slack.com/services/'+'a'.repeat(22),'Bearer '+'x'.repeat(20),
      'github_pat_'+'x'.repeat(26),'sk-\u200b'+'z'.repeat(28)]){
    const io=mock();
    const command={...i,data:{...i.data,resolved:{messages:{5:{...msg,content}}}}};
    assert.equal((await interact(command,io)).type,4);
    const edit=await interact(i,io);
    edit.data.components[0].components[0].value=content;
    const rejected=await interact({...i,type:5,data:edit.data},io);
    assert.equal(rejected.data.components,undefined);
    assert.equal(io.jobs.length,0);
    assert.equal(io.db.size,0);
  }
});

const {slackText,imageChoices,downloadImage}=require('./index').test;
const bytes=Buffer.from('89504e470d0a1a0a','hex');
function attachment(n){
  const id='8'.repeat(16)+n;
  return {id,url:'https://cdn.discordapp.com/attachments/4/'+id+'/secret.png?ex=example',content_type:'image/png',size:bytes.length};
}
async function choose(io,body='説明',n=2) {
  const images=Array.from({length:n},(_,j)=>attachment(j));
  const modal=await interact({...i,data:{...i.data,resolved:{messages:{5:{...msg,content:body,attachments:images}}}}},io);
  assert.equal(modal.type,9);
  modal.data.components[0].components[0].value=body;
  const sel=await interact({...i,type:5,data:modal.data},io);
  assert.equal(sel.data.flags,64);
  assert.ok(sel.data.embeds.length<=10);
  return sel.data;
}
function click(message,custom_id,values=[]){
  return {...i,type:3,message:{...message,flags:64},data:{custom_id,values}};
}
const menuId=m=>m.components[0].components[0].custom_id;
test('Slack formats clickable URLs without enabling special mentions',async()=>{
  assert.equal(slackText('資料 https://example.org/a?x=1&y=2。'), '資料 <https://example.org/a?x=1&amp;y=2>。');
  assert.equal(slackText('[記事](https://example.org/a)'), '[記事](<https://example.org/a>)');
  assert.equal(slackText('<!channel> <@U123>'), '&lt;!channel&gt; &lt;@U123&gt;');
  await publish(list[1],'https://example.org',async (url,o)=>{
    if(url.endsWith('auth.test')) return {ok:true,user_id:list[1].user};
    const b=JSON.parse(o.body);
    assert.equal(b.text,'<https://example.org>');
    assert.equal(b.parse,undefined);
    assert.equal(b.unfurl_links,false);
    return {ok:true,ts:'ok'};
  });
});
test('Image-only transfer requires explicit selection and confirmation',async()=>{
  const io=mock(), m=await choose(io,'',10);
  const chosen=await interact(click(m,menuId(m),['1','3']),io);
  assert.equal(chosen.data.components[0].components[0].options.length,2);
  const confirm=await interact(click(chosen.data,menuId(chosen.data),['0','1']),io);
  assert.equal(confirm.data.embeds.length,3);
  assert.equal(io.jobs.length,0);
  const send=click(confirm.data,confirm.data.components[0].components[1].custom_id);
  await interact(send,io);
  assert.equal(io.jobs.length,1);
  io.download=async a=>a.num;
  io.publish=async(t,text,files)=>{assert.equal(text,'');assert.deepEqual(files,[2,4]);io.sent.push(t.kind);};
  await worker(io.jobs[0],io);
  assert.deepEqual(io.sent,['discord','slack']);
});
test('Skip or cancel images, reject X and prevent partial sends on CDN failure',async()=>{
  for(const kind of ['plain','cancel','x','failed']){
    const io=mock(),m=await choose(io);
    if(kind==='cancel'||kind==='plain'){
      const r=await interact(click(m,m.components[1].components[kind==='cancel'?1:0].custom_id),io);
      assert.equal(io.jobs.length,0);
      if(kind==='plain')assert.equal(r.data.embeds.length,1);
      else assert.equal(io.db.size,0);
      continue;
    }
    const chosen=await interact(click(m,menuId(m),['0']),io);
    if(kind==='x'){
      await assert.rejects(interact(click(chosen.data,menuId(chosen.data),['2']),io));
      continue;
    }
    const c=await interact(click(chosen.data,menuId(chosen.data),['0']),io);
    await interact(click(c.data,c.data.components[0].components[1].custom_id),io);
    io.download=async()=>{throw Error('expired');};
    await worker(io.jobs[0],io);
    assert.equal(io.sent.length,0);
    assert.match(io.result,/中止/);
  }
});
test('Only Discord CDN images of matching type, thread, ID, size and signature',async()=>{
  const item=attachment(0);
  for(const diff of [{url:item.url.replace('cdn.discordapp.com','example.org')},
    {url:item.url.replace('/4/','/5/')},{content_type:'image/svg+xml'},{size:9000000}]){
    assert.equal(imageChoices({attachments:[{...item,...diff}]}).length,0);
  }
  const a=imageChoices({attachments:[item]})[0];
  const response=data=>new Response(data,{headers:{'content-type':'image/png'}});
  const file=await downloadImage(a,async(url,opt)=>{assert.equal(opt.redirect,'error');return response(bytes);});
  assert.equal(file.name,'image-1.png');
  await assert.rejects(downloadImage(a,async()=>response(Buffer.alloc(8))));
  await assert.rejects(downloadImage(a,async()=>response(Buffer.alloc(9))));
});
test('Discord multipart and Slack native file upload do not share source URLs',async()=>{
  const file={bytes,type:'image/png',name:'image-1.png'};
  await publish(list[0],'test',async(url,opts)=>{
    if(!opts)return {channel_id:list[0].channel,guild_id:'8',type:1};
    assert.equal(opts.body.get('files[0]').name,file.name);
    assert.equal(JSON.parse(opts.body.get('payload_json')).content,'test');
    return {id:'id'};
  },null,[file]);
  let completed=false;
  await publish(list[1],'https://example.org',async(url,opts)=>{
    if(url.endsWith('auth.test'))return {ok:true,user_id:list[1].user};
    if(url.endsWith('getUploadURLExternal')){
      assert.equal(new URLSearchParams(opts.body).get('length'),'8');
      return {ok:true,file_id:'FABC',upload_url:'https://files.slack.com/upload/v1/example'};
    }
    const data=JSON.parse(opts.body);
    assert.equal(data.channel_id,list[1].channel);
    assert.equal(data.initial_comment,'<https://example.org>');
    assert.equal(data.files[0].id,'FABC');
    completed=true;
    return {ok:true};
  },null,[file],async(url,opts)=>{
    assert.equal(opts.headers.Authorization,undefined);
    assert.equal(opts.redirect,'error');
    assert.deepEqual(opts.body,bytes);
    return {ok:true};
  });
  assert.ok(completed);
});
