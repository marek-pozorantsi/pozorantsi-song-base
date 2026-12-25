/**
 * POZORANTSI — private Google Apps Script worker.
 * Copy this file into a standalone Apps Script project owned by an administrator.
 * No web app deployment, passwords, API keys, or billing required.
 */
const PROJECT_ID = 'pozorantsi-song-base';
const BASE = 'https://firestore.googleapis.com/v1/projects/' + PROJECT_ID + '/databases/(default)/documents';
const DOC_PREFIX = 'projects/' + PROJECT_ID + '/databases/(default)/documents/';
const DEFAULT_APP_URL = 'https://marek-pozorantsi.github.io/pozorantsi-song-base/';
function appUrl(){
  const url=String(PropertiesService.getScriptProperties().getProperty('POZORANTSI_APP_URL')||DEFAULT_APP_URL).trim();
  if(!/^https:\/\/[^\s?#]+$/.test(url))throw new Error('Ustaw poprawny adres aplikacji HTTPS bez parametrów.');
  return url;
}
const ENABLED_SINCE = 'POZORANTSI_MAIL_ENABLED_SINCE';
const HANDLER = 'processWaitlistMail';
const MAX_JOBS = 20;
const MAX_SEND_PER_RUN = 30;

function apiFetch(path, method, body) {
  const options = {method: method || 'get', headers: {Authorization:'Bearer '+ScriptApp.getOAuthToken()}, muteHttpExceptions:true};
  if(body!==undefined){options.contentType='application/json';options.payload=JSON.stringify(body)}
  const response=UrlFetchApp.fetch(BASE+path,options),code=response.getResponseCode();
  if(code<200||code>=300)throw new Error('Firestore HTTP '+code+'. Sprawdź dostęp IAM, projekt i manifest OAuth.');
  const raw=response.getContentText();return raw?JSON.parse(raw):{};
}
function decode(v){
  if(!v||'nullValue' in v)return null;
  if('stringValue' in v)return v.stringValue;
  if('booleanValue' in v)return v.booleanValue;
  if('timestampValue' in v)return v.timestampValue;
  if('integerValue' in v)return Number(v.integerValue);
  if('doubleValue' in v)return v.doubleValue;
  if('arrayValue' in v)return (v.arrayValue.values||[]).map(decode);
  if('mapValue' in v)return decodeFields(v.mapValue.fields);
  return null;
}
function decodeFields(fields){
  return Object.fromEntries(Object.entries(fields||{}).map(([k,v])=>[k,decode(v)]));
}
function encode(v){
  if(v===null)return{nullValue:null};
  if(typeof v==='boolean')return{booleanValue:v};
  if(typeof v==='number')return{integerValue:String(v)};
  if(Array.isArray(v))return{arrayValue:{values:v.map(encode)}};
  if(typeof v==='object')return{mapValue:{fields:encodeFields(v)}};
  return{stringValue:String(v)};
}
function encodeFields(obj){return Object.fromEntries(Object.entries(obj).map(([k,v])=>[k,encode(v)]))}
function docId(doc){return doc.name.slice(doc.name.lastIndexOf('/')+1)}
function validDocId(id){return /^[A-Za-z0-9_-]{1,128}$/.test(id)}
function listDocs(collection){
  let docs=[],token='';
  do{
    const result=apiFetch('/'+collection+'?pageSize=100'+(token?'&pageToken='+encodeURIComponent(token):''));
    docs=docs.concat(result.documents||[]);token=result.nextPageToken||'';
  }while(token);
  return docs;
}
function pendingJobs(){
  const result=apiFetch(':runQuery','post',{structuredQuery:{
    from:[{collectionId:'waitlistMailQueue'}],
    where:{fieldFilter:{field:{fieldPath:'state'},op:'EQUAL',value:{stringValue:'pending'}}},
    limit:MAX_JOBS
  }});
  return result.filter(r=>r.document).map(r=>r.document);
}
function getEligibleRecipients(){
  const profiles=new Map(listDocs('profiles').map(d=>[docId(d),decodeFields(d.fields)]));
  const result=[];
  for(const doc of listDocs('notificationRecipients')){
    const uid=docId(doc),p=profiles.get(uid),cfg=decodeFields(doc.fields),email=String(cfg.email||'').trim();
    if(!p||!validDocId(uid)||p.active!==true||!['admin','member','vocalist'].includes(p.role)||cfg.enabled!==true)continue;
    if(p.expiresAt&&(!Number.isFinite(Date.parse(p.expiresAt))||Date.parse(p.expiresAt)<=Date.now()))continue;
    if(!validEmail(email))continue;
    result.push({uid,email});
  }
  return result.sort((a,b)=>a.uid.localeCompare(b.uid));
}
function validEmail(v){return typeof v==='string'&&v.length<=254&&/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(v);}
function uniqueRecipients(recipients){
  const seen=new Set(),result=[];
  for(const r of recipients){
    const key=r.email.toLowerCase();if(seen.has(key))continue;seen.add(key);
    result.push({uid:r.uid,email:r.email,state:'pending'});
  }
  return result;
}
// Compare-and-set: never overwrite progress made by another worker.
function patchJob(doc,changes){
  const id=docId(doc);if(!validDocId(id))throw new Error('Niepoprawne ID kolejki.');
  const fields=encodeFields(changes);
  const mask=Object.keys(fields).map(k=>'updateMask.fieldPaths='+encodeURIComponent(k)).join('&');
  return apiFetch('/waitlistMailQueue/'+encodeURIComponent(id)+'?'+mask+'&currentDocument.updateTime='+encodeURIComponent(doc.updateTime),'patch',{name:DOC_PREFIX+'waitlistMailQueue/'+id,fields});
}
function isValidJob(d){
  return d.state==='pending'&&validDocId(d.authorUid||'')&&
    typeof d.authorName==='string'&&d.authorName.trim().length>0&&d.authorName.length<=160&&
    typeof d.artist==='string'&&d.artist.trim().length>0&&d.artist.length<=300&&
    typeof d.title==='string'&&d.title.trim().length>0&&d.title.length<=300&&
    /^[A-Za-z0-9_-]{11}$/.test(d.ytId||'')&&Number.isFinite(Date.parse(d.createdAt));
}
function plain(v){return String(v||'').replace(/[\r\n\u0000-\u001f\u007f]+/g,' ').trim()}
function formatMail(id,data){
  if(!validDocId(id)||!isValidJob(data))throw new Error('Nieprawidłowa propozycja.');
  const author=plain(data.authorName),song=plain(data.artist)+' – '+plain(data.title);
  return {
    subject:'POZORANTSI – nowy utwór w Poczekalni',
    body:author+' dodał(a) do Poczekalni utwór:\n\n'+song+'\n\nPosłuchaj na YouTube:\nhttps://www.youtube.com/watch?v='+data.ytId+'\n\nOtwórz utwór w Pozorantsi:\n'+appUrl()+'?song='+encodeURIComponent(id)+'\n\nAutomatyczne powiadomienie aplikacji POZORANTSI.',
    name:'POZORANTSI'
  };
}
function processWaitlistMail(){
  const props=PropertiesService.getScriptProperties(),since=props.getProperty(ENABLED_SINCE);
  if(!since||!Number.isFinite(Date.parse(since)))return;
  const lock=LockService.getScriptLock();if(!lock.tryLock(1000))return;
  try{
    const jobs=pendingJobs();if(!jobs.length)return;
    const recipients=getEligibleRecipients();
    const eligible=new Map(recipients.map(r=>[r.uid,r.email]));
    let sentThisRun=0;
    for(const original of jobs){
      let doc=original,data=decodeFields(doc.fields);
      try{
        if(!isValidJob(data)){
          patchJob(doc,{state:'review',reason:'invalid_job'});continue;
        }
        if(Date.parse(data.createdAt)<Date.parse(since)){
          patchJob(doc,{state:'skipped',reason:'before_activation'});continue;
        }
        let targets=Array.isArray(data.deliveries)?data.deliveries:null;
        if(!targets){
          targets=uniqueRecipients(recipients);
          doc=patchJob(doc,{deliveries:targets});
        }
        // If a run stopped after claiming an email, its outcome is ambiguous.
        // Never automatically send that specific email a second time.
        let changed=false;
        for(const target of targets)if(target.state==='sending'){target.state='uncertain';changed=true}
        if(changed)doc=patchJob(doc,{deliveries:targets});
        const mail=formatMail(docId(doc),data);
        for(const target of targets){
          if(target.state!=='pending')continue;
          if(!validEmail(target.email)||eligible.get(target.uid)!==target.email){
            target.state='skipped';doc=patchJob(doc,{deliveries:targets});continue;
          }
          if(sentThisRun>=MAX_SEND_PER_RUN||MailApp.getRemainingDailyQuota()<1)break;
          // Persist the claim before sending. If saving the claim fails, do not send.
          target.state='sending';
          doc=patchJob(doc,{deliveries:targets});
          try{
            MailApp.sendEmail({to:target.email,subject:mail.subject,body:mail.body,name:mail.name});
            target.state='sent';
          }catch(e){
            // MailApp does not expose an idempotency key or a reliable delivery receipt.
            target.state='uncertain';
            console.warn('Niepewny wynik wysyłki dla propozycji '+docId(doc));
          }
          sentThisRun++;
          doc=patchJob(doc,{deliveries:targets});
        }
        if(!targets.some(t=>t.state==='pending'||t.state==='sending')){
          patchJob(doc,{state:targets.some(t=>t.state==='uncertain')?'review':'done',processedAt:new Date().toISOString()});
        }
        if(sentThisRun>=MAX_SEND_PER_RUN||MailApp.getRemainingDailyQuota()<1)break;
      }catch(e){
        // No personal addresses or credentials are logged.
        console.error('Kolejka '+docId(original)+': '+String(e.message||e));
      }
    }
  }finally{lock.releaseLock()}
}
/** First run manually; checks access but does not send anything. */
function testConnection(){
  appUrl();
  const docs=pendingJobs(),recipients=getEligibleRecipients();
  console.log('Połączenie działa. Próbka kolejki: '+docs.length+'; aktywni odbiorcy: '+recipients.length+'; pozostały limit poczty: '+MailApp.getRemainingDailyQuota());
}
/** Sends one harmless test to the owner of the Apps Script account only. */
function sendTestEmail(){
  const email=Session.getEffectiveUser().getEmail();
  if(!validEmail(email))throw new Error('Nie udało się ustalić własnego adresu Google.');
  MailApp.sendEmail({to:email,subject:'POZORANTSI – test powiadomień',body:'Test wysyłania powiadomień z Google Apps Script. Nie dodano żadnego utworu i nie wysłano wiadomości do zespołu.',name:'POZORANTSI'});
}
/** Activate only once after the updated web app and Firestore rules are published. */
function enableNotifications(){
  testConnection();
  const lock=LockService.getScriptLock();lock.waitLock(10000);
  try{
    const props=PropertiesService.getScriptProperties();
    if(!props.getProperty(ENABLED_SINCE))props.setProperty(ENABLED_SINCE,new Date().toISOString());
    const existing=ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()===HANDLER);
    if(!existing.length)ScriptApp.newTrigger(HANDLER).timeBased().everyMinutes(1).create();
    else existing.slice(1).forEach(t=>ScriptApp.deleteTrigger(t));
    console.log('Powiadomienia aktywne. Nowe propozycje będą sprawdzane co minutę.');
  }finally{lock.releaseLock()}
}
/** Stops polling; resuming later retains queued events since the initial activation. */
function disableNotifications(){
  const lock=LockService.getScriptLock();lock.waitLock(10000);
  try{ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()===HANDLER).forEach(t=>ScriptApp.deleteTrigger(t))}
  finally{lock.releaseLock()}
}
/** Read-only list of jobs needing manual review. No addresses in the execution log. */
function reviewNotifications(){
  const docs=apiFetch(':runQuery','post',{structuredQuery:{from:[{collectionId:'waitlistMailQueue'}],where:{fieldFilter:{field:{fieldPath:'state'},op:'EQUAL',value:{stringValue:'review'}}},limit:100}}).filter(r=>r.document);
  for(const r of docs){const d=decodeFields(r.document.fields);console.log(docId(r.document)+': '+plain(d.artist)+' – '+plain(d.title)+'; niepewne: '+(d.deliveries||[]).filter(t=>t.state==='uncertain').length)}
  console.log('Do sprawdzenia: '+docs.length);
}
