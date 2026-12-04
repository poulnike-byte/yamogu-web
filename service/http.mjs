import http from 'node:http';
import fs from 'node:fs/promises';
import { ApiError } from './store.mjs';
const MAX_BODY=32768;
const cookieName=channel=>'yamogu_'+channel;
function cookie(req,name){const values=(req.headers.cookie||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(name+'='));return values.length===1?values[0].slice(name.length+1):null}
function setCookie(res,name,value,age){const line=name+'='+value+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+age;const previous=res.getHeader('Set-Cookie')||[];res.setHeader('Set-Cookie',[...previous,line])}
function json(res,status,body){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(body))}
function body(req){
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']||''))throw new ApiError(415,'JSON_REQUIRED');
  return new Promise((resolve,reject)=>{
    const chunks=[];let size=0,done=false;
    const fail=error=>{if(done)return;done=true;reject(error)};
    req.on('data',chunk=>{if(done)return;size+=chunk.length;if(size>MAX_BODY){fail(new ApiError(413,'BODY_TOO_LARGE'));return}chunks.push(chunk)});
    req.on('error',()=>fail(new ApiError(400,'REQUEST_INTERRUPTED')));
    req.on('end',()=>{if(done)return;done=true;try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))}catch{reject(new ApiError(400,'INVALID_JSON'))}});
  });
}
function authenticateResponse(res,session){setCookie(res,cookieName(session.role),session.token,session.role==='parent'?28800:2592000);return{role:session.role,csrf:session.csrf}}

// Оба канала используют одну БД, но сервер знает свой канал независимо от URL и тела.
// Разрешён только loopback. Публичный HTTPS deployment требует отдельной конфигурации.
export async function startChannel({store,channel,port=0,files=new Map()}){
  if(!['parent','child'].includes(channel))throw new Error('INVALID_CHANNEL');
  const server=http.createServer(async(req,res)=>{
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try{
      const host='127.0.0.1:'+server.address().port,origin='http://'+host;
      if(req.headers.host!==host)throw new ApiError(421,'HOST_REJECTED');
      if(req.headers.origin&&req.headers.origin!==origin)throw new ApiError(403,'ORIGIN_REJECTED');
      const url=new URL(req.url,origin),route=url.pathname;
      if(route==='/api/health'&&req.method==='GET')return json(res,200,{name:'yamogu-family-service',channel,mode:'local-development'});
      if(!route.startsWith('/api/')){
        if(!['GET','HEAD'].includes(req.method))throw new ApiError(405,'METHOD_NOT_ALLOWED');
        if(route==='/'&&files.has('/'+channel+'/')){res.writeHead(302,{Location:'/'+channel+'/','Cache-Control':'no-store'});return res.end()}
        const asset=files.get(route);if(!asset)throw new ApiError(404,'NOT_FOUND');
        const data=await fs.readFile(asset.path);res.writeHead(200,{'Content-Type':asset.type,'Cache-Control':'no-cache'});return res.end(req.method==='HEAD'?undefined:data);
      }
      if(req.headers['x-yamogu-client']!=='1')throw new ApiError(403,'CLIENT_HEADER_REQUIRED');
      const raw=cookie(req,cookieName(channel)),pending=cookie(req,'yamogu_pending');
      if(req.method==='GET'){
        if(route==='/api/session')return json(res,200,store.view(raw,channel));
        if(route==='/api/pairing'&&channel==='child')return json(res,200,store.pairingStatus(pending));
        throw new ApiError(404,'NOT_FOUND');
      }
      if(req.method!=='POST')throw new ApiError(405,'METHOD_NOT_ALLOWED');
      if(req.headers.origin!==origin)throw new ApiError(403,'ORIGIN_REQUIRED');
      const peer=req.socket.remoteAddress||'unknown';store.rate('api-post:'+channel+':'+peer,60,60000);
      const input=await body(req);
      if(channel==='parent'&&route==='/api/register')return json(res,201,authenticateResponse(res,await store.register(input,peer)));
      if(channel==='parent'&&route==='/api/login')return json(res,200,authenticateResponse(res,await store.login(input,peer)));
      if(channel==='child'&&route==='/api/pair/request'){
        const result=store.requestPairing(input,peer);setCookie(res,'yamogu_pending',result.pending,300);return json(res,202,{status:'requested',expires:result.expires});
      }
      if(channel==='child'&&route==='/api/pair/finish'){
        const session=store.finishPairing(pending);setCookie(res,'yamogu_pending','',0);return json(res,200,authenticateResponse(res,session));
      }
      store.csrf(raw,channel,req.headers['x-csrf-token']);
      if(route==='/api/logout'){const result=store.logout(raw,channel);setCookie(res,cookieName(channel),'',0);return json(res,200,result)}
      if(route==='/api/commands')return json(res,200,store.command(raw,channel,input));
      if(channel==='parent'){
        if(route==='/api/pairings/create')return json(res,201,store.createPairing(raw,input));
        if(route==='/api/pairings/decide')return json(res,200,store.decidePairing(raw,input));
        if(route==='/api/family/delete'){const result=await store.deleteFamily(raw,input);setCookie(res,cookieName(channel),'',0);return json(res,200,result)}
        if(route==='/api/devices/revoke')return json(res,200,store.revokeDevice(raw,input));
      }
      throw new ApiError(404,'NOT_FOUND');
    }catch(error){
      if(res.headersSent){res.end();return}
      if(error instanceof ApiError)return json(res,error.status,{error:error.code});
      if(error.code==='ERR_SQLITE_ERROR'&&/locked|busy/i.test(error.message))return json(res,503,{error:'DATABASE_BUSY'});
      // Сообщение ошибки/stack могут содержать путь или значение запроса. В ответ и журнал их не передаём.
      return json(res,500,{error:'SERVICE_ERROR'});
    }
  });
  server.requestTimeout=10000;server.headersTimeout=5000;server.keepAliveTimeout=5000;server.maxHeadersCount=40;
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve)});
  return{server,origin:'http://127.0.0.1:'+server.address().port,close:()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()})};
}
