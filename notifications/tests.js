// Run from the repository root: node notifications/tests.js
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8');
for(const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi))if(m[1].trim())new vm.Script(m[1]);
new vm.Script(fs.readFileSync('sw.js','utf8'));
const gs=fs.readFileSync('notifications/Code.gs','utf8');
const ctx=vm.createContext({console:{log(){},warn(){},error(){}},Date,Map,Set});
vm.runInContext(gs,ctx);
ctx.PropertiesService={getScriptProperties:()=>({getProperty:()=>null})};
const copy=x=>JSON.parse(JSON.stringify(x));
const now=new Date().toISOString();
const old=new Date(Date.now()-86400000).toISOString();
const baseJob={state:'pending',authorUid:'uid1',authorName:'Łukasz',artist:'Wykonawca',title:'Utwór',ytId:'123456789ab',createdAt:now};
const makeDoc=(col,id,data)=>({name:'projects/test/databases/(default)/documents/'+col+'/'+id,updateTime:'time-0',fields:ctx.encodeFields(data)});
assert.equal(ctx.validEmail('x@example.com'),true);
assert.equal(ctx.validEmail('x@example.com,b@example.com'),false);
assert.equal(ctx.validEmail('x\n@example.com'),false);
assert.equal(ctx.isValidJob(baseJob),true);
assert.equal(ctx.isValidJob({...baseJob,ytId:'bad'}),false);
const mail=ctx.formatMail('song1',baseJob);
assert.match(mail.body,/Łukasz/);
assert.match(mail.body,/youtube\.com\/watch\?v=123456789ab/);
assert.match(mail.body,/\?song=song1/);
assert.equal(ctx.uniqueRecipients([{uid:'one',email:'A@example.com'},{uid:'two',email:'a@example.com'}]).length,1);
// Eligible recipients, including admin, excluding guest, inactive, expired, disabled or malformed recipient.
ctx.listDocs=(col)=>col==='profiles'?[
  makeDoc(col,'u1',{role:'admin',active:true}),makeDoc(col,'u2',{role:'member',active:true}),
  makeDoc(col,'guest',{role:'guest',active:true}),makeDoc(col,'blocked',{role:'member',active:false}),
  makeDoc(col,'expired',{role:'vocalist',active:true,expiresAt:old}),makeDoc(col,'off',{role:'member',active:true}),
  makeDoc(col,'bad',{role:'member',active:true})
]:[
  ...['u1','u2','guest','blocked','expired'].map(uid=>makeDoc(col,uid,{email:uid+'@example.com',enabled:true})),
  makeDoc(col,'off',{email:'off@example.com',enabled:false}),makeDoc(col,'bad',{email:'bad@example.com,other@example.com',enabled:true})
];
assert.deepEqual(copy(ctx.getEligibleRecipients()).map(x=>x.uid),['u1','u2']);
const recipients=copy(ctx.getEligibleRecipients());
let jobs=new Map(),sent=[],quota=100,failSend=false,failAfterSend=false;
let since=new Date(Date.now()-60000).toISOString();
function add(id,data){jobs.set(id,makeDoc('waitlistMailQueue',id,data))}
ctx.PropertiesService={getScriptProperties:()=>({getProperty:key=>key==='POZORANTSI_MAIL_ENABLED_SINCE'?since:null})};
ctx.LockService={getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})};
ctx.MailApp={getRemainingDailyQuota:()=>quota,sendEmail(m){if(failSend)throw Error('uncertain');sent.push(m.to);quota--;}};
ctx.pendingJobs=()=>[...jobs.values()].filter(d=>ctx.decodeFields(d.fields).state==='pending').map(copy);
ctx.getEligibleRecipients=()=>copy(recipients);
ctx.patchJob=(doc,changes)=>{
  let old=jobs.get(ctx.docId(doc));
  assert.equal(old.updateTime,doc.updateTime);
  if(failAfterSend&&changes.deliveries?.some(x=>x.state==='sent')){failAfterSend=false;throw Error('interrupted')}
  const out={...old,fields:{...old.fields,...ctx.encodeFields(changes)},updateTime:'time-'+(Number(old.updateTime.split('-')[1])+1)};
  jobs.set(ctx.docId(doc),out);return copy(out)
};
const state=id=>ctx.decodeFields(jobs.get(id).fields);
add('old',{...baseJob,createdAt:old});
add('fresh',baseJob);
ctx.processWaitlistMail();
assert.equal(state('old').state,'skipped');
assert.equal(state('fresh').state,'done');
assert.equal(sent.length,2);
ctx.processWaitlistMail();assert.equal(sent.length,2);
add('quota',baseJob);quota=0;ctx.processWaitlistMail();assert.equal(state('quota').state,'pending');
quota=100;ctx.processWaitlistMail();assert.equal(state('quota').state,'done');assert.equal(sent.length,4);
add('failure',baseJob);failSend=true;ctx.processWaitlistMail();failSend=false;
assert.equal(state('failure').state,'review');assert.equal(sent.length,4);
add('interrupted',baseJob);failAfterSend=true;ctx.processWaitlistMail();
assert.equal(state('interrupted').deliveries[0].state,'sending');assert.equal(sent.length,5);
ctx.processWaitlistMail();assert.equal(state('interrupted').state,'review');assert.equal(sent.length,6);
assert.equal(state('interrupted').deliveries[0].state,'uncertain');
add('changed',{...baseJob,deliveries:[{uid:'u1',email:'wrong@example.com',state:'pending'}]});
ctx.processWaitlistMail();assert.equal(state('changed').deliveries[0].state,'skipped');assert.equal(sent.length,6);
// Frontend: only newly added waitlist songs enqueue an email, not editing or main repertoire.
const saveSrc=html.slice(html.indexOf('async function saveSong(){'),html.indexOf('async function requestDeleteSong('));
assert.ok(saveSrc.includes("batch.set(db.collection('waitlistMailQueue').doc(ref.id)"));
assert.ok(!html.slice(html.indexOf('async function importData('),html.indexOf('function isMobileView()')).includes('waitlistMailQueue'));
const rules=fs.readFileSync('firestore.rules','utf8');
assert.ok(rules.includes('!exists(songPath)'));assert.ok(rules.includes('getAfter(songPath)'));
assert.ok(rules.includes('match /notificationRecipients/{userId}'));
console.log('OK: syntax, recipient filtering, duplicate address, pre-activation, quota, repeat, interruptions, changed address, and queue integration.');

async function testSaveSong(){
  const writes=[],alerts=[];
  let closed=0,failCommit=false;
  const inputs={};
  for(const name of ['ytUrl','artistInput','titleInput','bpmInput','keyInput','bandKeyInput','vocalInput','vocalAltInput','saxophoneInput','rolandInput','korgInput','languageInput','statusInput','notesInput'])inputs[name]={value:''};
  Object.assign(inputs.ytUrl,{value:'https://www.youtube.com/watch?v=123456789ab'});
  inputs.artistInput.value='Wykonawca';inputs.titleInput.value='Utwór';inputs.statusInput.value='🟡 W przygotowaniu';
  const client=vm.createContext({...inputs,songs:[],userName:'Marek',authUser:{uid:'uid-test'},editingId:null,isAdmin:true,UNSPECIFIED_VOCAL:'Brak',vocalNames:[],selectedId:null,
    songModal:{dataset:{waitlist:'1'}},window:{languageInput:inputs.languageInput},document:{getElementById:()=>({})},
    firebase:{firestore:{FieldValue:{serverTimestamp:()=> 'SERVER_TIME'}}},youtubeId:()=> '123456789ab',today:()=> '2026-12-25',
    canEditSongs:()=>true,canUseWaitlist:()=>true,requireAdminMain:()=>true,confirm:()=>true,alert:m=>alerts.push(m),console:{error(){}},closeModal:()=>closed++,
    db:{collection(col){return {doc(id='auto-id'){return {id,col,update:async data=>writes.push({op:'update',col,id,data:copy(data)})}},add:async data=>{writes.push({op:'add',col,data:copy(data)});return{id:'new-main'}}}},
      batch(){const ops=[];return {set(ref,data){ops.push({op:'set',col:ref.col,id:ref.id,data:copy(data)})},commit:async()=>{if(failCommit)throw Error('test failure');writes.push(...ops)}}}}
  });
  vm.runInContext(saveSrc,client);
  await client.saveSong();
  assert.equal(writes.length,2);assert.equal(writes[0].col,'songs');assert.equal(writes[1].col,'waitlistMailQueue');assert.equal(writes[0].id,writes[1].id);assert.equal(writes[1].data.authorUid,'uid-test');assert.equal(writes[1].data.title,'Utwór');assert.equal(closed,1);
  const old=copy(writes[0].data);
  client.songs=[{...old,id:'auto-id'}];client.editingId='auto-id';client.songModal.dataset={editingWaitlist:'1',waitlist:''};inputs.titleInput.value='Poprawiony';
  await client.saveSong();
  assert.equal(writes.length,3);assert.equal(writes[2].op,'update');
  client.editingId=null;client.songModal.dataset={waitlist:''};client.songs=[];await client.saveSong();
  assert.equal(writes.length,4);assert.equal(writes[3].op,'add');
  failCommit=true;client.songModal.dataset={waitlist:'1'};await client.saveSong();
  assert.equal(writes.length,4);assert.equal(closed,3);assert.equal(alerts.length,1);
  console.log('OK: new proposal atomic batch, edit, main repertoire, failed commit.');
}
testSaveSong().catch(e=>{console.error(e);process.exitCode=1});
