import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomInt, randomUUID, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import Domain from '../js/family-domain.js';

const APP_ID=0x594d4731,MINUTE=60000,DAY=86400000;
const derive=promisify(scrypt),KDF={N:32768,r:8,p:3,maxmem:64*1024*1024};
const token=()=>randomBytes(32).toString('base64url');
export const digest=value=>createHash('sha256').update(value).digest('hex');
export class ApiError extends Error{constructor(status,code){super(code);this.status=status;this.code=code}}
const deny=(status,code)=>{throw new ApiError(status,code)};
const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const only=(value,keys)=>record(value)&&Object.keys(value).every(key=>keys.includes(key));
const string=(value,min,max)=>typeof value==='string'&&value.trim().length>=min&&value.length<=max;
const id=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_:.-]{0,127}$/.test(value);
const blank=(name,age)=>({name,age,tasks:[],coins:0,xp:0,wishes:[],purchases:[],templates:[],goals:[],skills:[],log:[],rets:[],skippedOccurrences:[],deco:{bought:[],worn:{}}});
function calendarDay(now,timeZone){const parts=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now));return ['year','month','day'].map(type=>parts.find(p=>p.type===type).value).join('-')}
let hashing=0;
async function hashPassword(password,salt){if(hashing>=2)deny(429,'AUTH_BUSY');hashing++;try{return(await derive(password,salt,32,KDF)).toString('hex')}finally{hashing--}}

export class FamilyStore{
  constructor(file,{now=()=>Date.now(),beforeReceipt=null}={}){
    this.now=now;this.beforeReceipt=beforeReceipt;this.file=path.resolve(file);
    fs.mkdirSync(path.dirname(this.file),{recursive:true});this.db=new DatabaseSync(this.file);
    this.db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1500;');
    const application=this.db.prepare('PRAGMA application_id').get().application_id,version=this.db.prepare('PRAGMA user_version').get().user_version;
    const objects=this.db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").get().n;
    if(application!==APP_ID&&(application!==0||objects!==0)){this.close();throw new Error('DATABASE_IDENTITY_MISMATCH')}
    if(application===APP_ID&&version!==1){this.close();throw new Error('DATABASE_VERSION_UNSUPPORTED')}
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
    this.db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS families(id TEXT PRIMARY KEY,data TEXT NOT NULL,time_zone TEXT NOT NULL,created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY,login TEXT UNIQUE NOT NULL,salt TEXT NOT NULL,password_hash TEXT NOT NULL,family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,actor_id TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('parent','child')),kid_id TEXT,csrf TEXT NOT NULL,label TEXT NOT NULL,created INTEGER NOT NULL,last_active INTEGER NOT NULL,expires INTEGER NOT NULL,revoked INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS receipts(family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,id TEXT NOT NULL,actor_id TEXT NOT NULL,fingerprint TEXT NOT NULL,revision INTEGER NOT NULL,value TEXT NOT NULL,PRIMARY KEY(family_id,id));
      CREATE TABLE IF NOT EXISTS pairings(id TEXT PRIMARY KEY,code_hash TEXT UNIQUE NOT NULL,family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,kid_id TEXT NOT NULL,status TEXT NOT NULL,pending_hash TEXT UNIQUE,label TEXT,created INTEGER NOT NULL,expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS limits(key TEXT PRIMARY KEY,started INTEGER NOT NULL,count INTEGER NOT NULL);
      PRAGMA application_id=${APP_ID}; PRAGMA user_version=1; COMMIT;`);
  }
  close(){this.db?.close();this.db=null}
  transaction(fn,write=true){this.db.exec(write?'BEGIN IMMEDIATE':'BEGIN');try{const result=fn();this.db.exec('COMMIT');return result}catch(error){try{this.db.exec('ROLLBACK')}catch{}throw error}}
  rate(key,max,window){const now=this.now();this.transaction(()=>{
    this.db.prepare('DELETE FROM limits WHERE started < ?').run(now-DAY);
    const row=this.db.prepare('SELECT * FROM limits WHERE key=?').get(key);
    if(row&&now-row.started<window){if(row.count>=max)deny(429,'RATE_LIMITED');this.db.prepare('UPDATE limits SET count=count+1 WHERE key=?').run(key)}
    else this.db.prepare('INSERT INTO limits(key,started,count) VALUES(?,?,1) ON CONFLICT(key) DO UPDATE SET started=excluded.started,count=1').run(key,now);
  })}
  session(raw,role){
    if(typeof raw!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(raw))deny(401,'SESSION_REQUIRED');
    const row=this.db.prepare('SELECT * FROM sessions WHERE token_hash=?').get(digest(raw)),now=this.now();
    if(!row||row.revoked||row.role!==role||row.expires<=now||now-row.last_active>(role==='parent'?30*MINUTE:7*DAY))deny(401,'SESSION_EXPIRED');return row;
  }
  csrf(raw,role,value){const session=this.session(raw,role);if(typeof value!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(value)||!timingSafeEqual(Buffer.from(value),Buffer.from(session.csrf)))deny(403,'CSRF_REJECTED');return session}
  newSession(familyId,actorId,role,kidId,label){
    const raw=token(),csrf=token(),now=this.now();this.db.prepare('INSERT INTO sessions(token_hash,family_id,actor_id,role,kid_id,csrf,label,created,last_active,expires) VALUES(?,?,?,?,?,?,?,?,?,?)').run(digest(raw),familyId,actorId,role,kidId,csrf,label,now,now,now+(role==='parent'?8*60*MINUTE:30*DAY));return{token:raw,csrf,role};
  }
  async register(input,peer){
    this.rate('register:'+digest(peer),5,60*MINUTE);
    if(!only(input,['login','password','children','timeZone'])||!string(input.login,3,32)||!/^[a-zA-Z0-9_.-]+$/.test(input.login)||!string(input.password,12,128)||!Array.isArray(input.children)||input.children.length<1||input.children.length>4)deny(400,'INVALID_REGISTRATION');
    for(const child of input.children)if(!only(child,['name','age'])||!string(child.name,1,30)||!Number.isInteger(child.age)||child.age<6||child.age>12)deny(400,'INVALID_CHILD');
    const timeZone=input.timeZone||'Europe/Moscow';try{calendarDay(this.now(),timeZone)}catch{deny(400,'INVALID_TIME_ZONE')}
    const login=input.login.toLowerCase(),salt=randomBytes(16).toString('hex'),passwordHash=await hashPassword(input.password,salt);
    return this.transaction(()=>{
      if(this.db.prepare('SELECT 1 FROM accounts WHERE login=?').get(login))deny(409,'LOGIN_UNAVAILABLE');
      const familyId=randomUUID(),accountId=randomUUID(),kids=Object.fromEntries(input.children.map(child=>[randomUUID(),blank(child.name.trim(),child.age)]));
      const data={schemaVersion:1,id:familyId,revision:0,kids};
      this.db.prepare('INSERT INTO families(id,data,time_zone,created) VALUES(?,?,?,?)').run(familyId,JSON.stringify(data),timeZone,this.now());
      this.db.prepare('INSERT INTO accounts(id,login,salt,password_hash,family_id) VALUES(?,?,?,?,?)').run(accountId,login,salt,passwordHash,familyId);
      return this.newSession(familyId,accountId,'parent',null,'Родитель');
    });
  }
  async login(input,peer){
    this.rate('login-ip:'+digest(peer),12,MINUTE);
    if(!only(input,['login','password'])||!string(input.login,3,32)||!string(input.password,1,128))deny(400,'INVALID_LOGIN');
    const login=input.login.toLowerCase();this.rate('login-account:'+digest(login),6,10*MINUTE);
    const account=this.db.prepare('SELECT * FROM accounts WHERE login=?').get(login);
    const actual=await hashPassword(input.password,account?.salt||'00000000000000000000000000000000');
    if(!account||!timingSafeEqual(Buffer.from(actual,'hex'),Buffer.from(account.password_hash,'hex')))deny(401,'INVALID_CREDENTIALS');
    return this.transaction(()=>this.newSession(account.family_id,account.id,'parent',null,'Родитель'));
  }
  logout(raw,role){return this.transaction(()=>{const s=this.session(raw,role);this.db.prepare('UPDATE sessions SET revoked=1 WHERE token_hash=?').run(s.token_hash);return{ok:true}})}
  view(raw,role){return this.transaction(()=>{
    const session=this.session(raw,role),row=this.db.prepare('SELECT * FROM families WHERE id=?').get(session.family_id);if(!row)deny(401,'SESSION_EXPIRED');
    const family=JSON.parse(row.data),day=calendarDay(this.now(),row.time_zone),created=[];
    for(const [kidId,kid]of Object.entries(family.kids)){
      const result=Domain.reduceKid(kid,'task.materialize',{},day);
      if(result.ok&&result.changed){const previous=new Set(kid.tasks.map(t=>t.id));created.push(...result.kid.tasks.filter(t=>!previous.has(t.id)).map(t=>t.id));family.kids[kidId]=result.kid}
    }
    let calendarBlocked=false;
    if(created.length){
      const count=this.db.prepare('SELECT count(*) AS n FROM receipts WHERE family_id=?').get(family.id).n;
      if(count>=20000){Object.assign(family,JSON.parse(row.data));calendarBlocked=true}
      else{
        family.revision++;const fingerprint=JSON.stringify({day,created:created.sort()}),receiptId='calendar:'+digest(fingerprint);
        this.db.prepare('UPDATE families SET data=? WHERE id=?').run(JSON.stringify(family),family.id);this.beforeReceipt?.();
        this.db.prepare('INSERT INTO receipts(family_id,id,actor_id,fingerprint,revision,value) VALUES(?,?,?,?,?,?)').run(family.id,receiptId,'system-calendar',fingerprint,family.revision,JSON.stringify(created.length));
      }
    }
    const allowed=role==='parent'?Object.keys(family.kids):[session.kid_id];
    const kids=Object.fromEntries(allowed.map(kidId=>{const k=family.kids[kidId];if(!k)deny(401,'SESSION_EXPIRED');const visible=role==='parent'?k:Object.fromEntries(['name','age','tasks','coins','xp','wishes','purchases','goals','skills','log','deco','summit','goal'].filter(key=>Object.hasOwn(k,key)).map(key=>[key,k[key]]));return[kidId,{...visible,wishes:role==='parent'?k.wishes:k.wishes.filter(w=>!w.hidden)}]}));
    const result={role,revision:family.revision,kids,day,calendarBlocked,csrf:session.csrf,kidId:session.kid_id};
    if(role==='parent'){
      result.devices=this.db.prepare("SELECT actor_id AS id,kid_id AS kidId,label,min(created) AS created,max(last_active) AS lastActive FROM sessions WHERE family_id=? AND role='child' AND revoked=0 AND expires>? GROUP BY actor_id,kid_id,label").all(family.id,this.now());
      result.pairings=this.db.prepare("SELECT id,kid_id AS kidId,status,label,expires FROM pairings WHERE family_id=? AND status IN ('issued','requested','approved') AND expires>?").all(family.id,this.now());
    }
    return result;
  })}
  command(raw,role,command){return this.transaction(()=>{
    const session=this.session(raw,role),row=this.db.prepare('SELECT * FROM families WHERE id=?').get(session.family_id);if(!row)deny(401,'SESSION_EXPIRED');
    if(!record(command)||typeof command.id!=='string')deny(400,'INVALID_COMMAND');
    const family=JSON.parse(row.data),receipt=this.db.prepare('SELECT * FROM receipts WHERE family_id=? AND id=?').get(family.id,command.id);
    const count=this.db.prepare('SELECT count(*) AS n FROM receipts WHERE family_id=?').get(family.id).n;if(!receipt&&count>=20000)deny(409,'LEDGER_CAPACITY');
    family.receipts=receipt?[{id:receipt.id,actorId:receipt.actor_id,fingerprint:receipt.fingerprint,revision:receipt.revision,value:JSON.parse(receipt.value)}]:[];
    const actor={id:session.actor_id,familyId:session.family_id,role:session.role,kidId:session.kid_id};
    const result=Domain.execute(family,actor,command,calendarDay(this.now(),row.time_zone));
    if(!result.ok)deny(result.code==='FORBIDDEN'?403:['REVISION_CONFLICT','COMMAND_ID_REUSED','LEDGER_CAPACITY','INVALID_TRANSITION','ALREADY_OPEN'].includes(result.code)?409:400,result.code);
    if(!result.replayed){
      const {receipts,...data}=result.state,accepted=receipts.at(-1);
      this.db.prepare('UPDATE families SET data=? WHERE id=?').run(JSON.stringify(data),family.id);
      this.beforeReceipt?.(); // только инъекция теста конструктора, не HTTP-параметр/переменная окружения
      this.db.prepare('INSERT INTO receipts(family_id,id,actor_id,fingerprint,revision,value) VALUES(?,?,?,?,?,?)').run(family.id,accepted.id,accepted.actorId,accepted.fingerprint,accepted.revision,JSON.stringify(accepted.value));
    }
    this.db.prepare('UPDATE sessions SET last_active=? WHERE token_hash=?').run(this.now(),session.token_hash);
    return{ok:true,revision:result.revision,appliedRevision:result.appliedRevision,replayed:result.replayed,value:result.value};
  })}
  createPairing(raw,input){return this.transaction(()=>{
    const s=this.session(raw,'parent');if(!only(input,['kidId'])||!id(input.kidId))deny(400,'INVALID_PAIRING');
    const family=JSON.parse(this.db.prepare('SELECT data FROM families WHERE id=?').get(s.family_id).data);if(!Object.hasOwn(family.kids,input.kidId))deny(403,'FORBIDDEN');
    const active=this.db.prepare("SELECT count(*) AS n FROM pairings WHERE family_id=? AND status IN ('issued','requested','approved') AND expires>?").get(s.family_id,this.now()).n;if(active>=5)deny(429,'PAIRING_LIMIT');
    const code=String(randomInt(0,10000000000)).padStart(10,'0'),pairId=randomUUID(),expires=this.now()+5*MINUTE;
    this.db.prepare('INSERT INTO pairings(id,code_hash,family_id,kid_id,status,created,expires) VALUES(?,?,?,?,?,?,?)').run(pairId,digest(code),s.family_id,input.kidId,'issued',this.now(),expires);
    return{id:pairId,code,expires};
  })}
  requestPairing(input,peer){
    this.rate('pair:'+digest(peer),5,MINUTE);
    if(!only(input,['code','label'])||typeof input.code!=='string'||!/^\d{10}$/.test(input.code)||!string(input.label,1,40))deny(400,'INVALID_PAIR_CODE');
    return this.transaction(()=>{
      const pair=this.db.prepare('SELECT * FROM pairings WHERE code_hash=?').get(digest(input.code));if(!pair||pair.status!=='issued'||pair.expires<=this.now())deny(400,'INVALID_PAIR_CODE');
      const pending=token();this.db.prepare("UPDATE pairings SET status='requested',pending_hash=?,label=? WHERE id=?").run(digest(pending),input.label.trim(),pair.id);return{pending,expires:pair.expires};
    });
  }
  decidePairing(raw,input){return this.transaction(()=>{
    const s=this.session(raw,'parent');if(!only(input,['id','approve'])||!id(input.id)||typeof input.approve!=='boolean')deny(400,'INVALID_PAIRING');
    const pair=this.db.prepare('SELECT * FROM pairings WHERE id=? AND family_id=?').get(input.id,s.family_id);if(!pair||pair.status!=='requested'||pair.expires<=this.now())deny(409,'PAIRING_UNAVAILABLE');
    this.db.prepare('UPDATE pairings SET status=? WHERE id=?').run(input.approve?'approved':'denied',pair.id);return{ok:true};
  })}
  pending(raw){if(typeof raw!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(raw))deny(401,'PAIRING_REQUIRED');const pair=this.db.prepare('SELECT * FROM pairings WHERE pending_hash=?').get(digest(raw));if(!pair||pair.expires<=this.now()||['consumed','denied'].includes(pair.status))deny(401,'PAIRING_UNAVAILABLE');return pair}
  pairingStatus(raw){const pair=this.pending(raw);return{status:pair.status,expires:pair.expires}}
  finishPairing(raw){return this.transaction(()=>{const pair=this.pending(raw);if(pair.status!=='approved')deny(409,'PARENT_APPROVAL_REQUIRED');const session=this.newSession(pair.family_id,pair.id,'child',pair.kid_id,pair.label);this.db.prepare("UPDATE pairings SET status='consumed',pending_hash=NULL WHERE id=?").run(pair.id);return session})}
  async deleteFamily(raw,input){
    const initial=this.session(raw,'parent');
    if(!only(input,['password','confirmation','expectedRevision'])||!string(input.password,1,128)||input.confirmation!=='УДАЛИТЬ'||!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0)deny(400,'INVALID_DELETION');
    this.rate('delete-account:'+digest(initial.actor_id),5,15*MINUTE);
    const account=this.db.prepare('SELECT * FROM accounts WHERE id=? AND family_id=?').get(initial.actor_id,initial.family_id);
    if(!account)deny(401,'SESSION_EXPIRED');
    const actual=await hashPassword(input.password,account.salt);
    if(!timingSafeEqual(Buffer.from(actual,'hex'),Buffer.from(account.password_hash,'hex')))deny(401,'INVALID_CREDENTIALS');
    return this.transaction(()=>{
      // Повторная авторизация после асинхронного scrypt и блокировка ревизии в той же транзакции.
      const current=this.session(raw,'parent'),row=this.db.prepare('SELECT data FROM families WHERE id=?').get(current.family_id);
      if(!row||current.family_id!==account.family_id)deny(401,'SESSION_EXPIRED');
      if(JSON.parse(row.data).revision!==input.expectedRevision)deny(409,'REVISION_CONFLICT');
      this.db.prepare('DELETE FROM families WHERE id=?').run(current.family_id);
      return{ok:true,deleted:true};
    });
  }
  revokeDevice(raw,input){return this.transaction(()=>{
    const s=this.session(raw,'parent');if(!only(input,['id'])||!id(input.id))deny(400,'INVALID_DEVICE');
    const result=this.db.prepare("UPDATE sessions SET revoked=1 WHERE family_id=? AND actor_id=? AND role='child' AND revoked=0").run(s.family_id,input.id);if(!result.changes)deny(404,'DEVICE_NOT_FOUND');return{ok:true};
  })}
}
