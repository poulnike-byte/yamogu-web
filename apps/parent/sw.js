const PREFIX='yamogu-parent-',CACHE=PREFIX+'v6';
const FILES=['/parent/','/styles.css','/client.js','/accessibility.js','/family-domain.js','/manifest.webmanifest','/app-icon.png','/icon-192.png','/icon-512.png','/assets/valley.webp','/assets/home.png','/assets/star.png','/assets/progress.png','/assets/tasks.png','/assets/devices.png'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(FILES)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith(PREFIX)&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{const url=new URL(event.request.url);if(event.request.method!=='GET'||url.origin!==self.location.origin||!FILES.includes(url.pathname))return;
 event.respondWith((async()=>{const cache=await caches.open(CACHE);try{const response=await fetch(event.request);if(response.ok){try{await cache.put(event.request,response.clone())}catch{}return response}return await cache.match(event.request)||response}catch{return await cache.match(event.request)||new Response('Нет связи',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}})}})());
});
