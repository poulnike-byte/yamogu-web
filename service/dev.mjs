import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FamilyStore } from './store.mjs';
import { startChannel } from './http.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
function assets(channel){const files=new Map(),add=(url,file,type)=>files.set(url,{path:path.join(root,file),type});
 add('/'+channel+'/','apps/'+channel+'/index.html','text/html; charset=utf-8');add('/styles.css','apps/shared/styles.css','text/css; charset=utf-8');add('/client.js','apps/shared/client.js','text/javascript; charset=utf-8');add('/accessibility.js','apps/shared/accessibility.js','text/javascript; charset=utf-8');add('/family-domain.js','js/family-domain.js','text/javascript; charset=utf-8');add('/manifest.webmanifest','apps/'+channel+'/manifest.webmanifest','application/manifest+json');add('/sw.js','apps/'+channel+'/sw.js','text/javascript; charset=utf-8');add('/app-icon.png','apps/shared/assets/'+channel+'-mark.png','image/png');add('/assets/valley.webp','img/valley_plain.webp','image/webp');
 for(const size of [192,512])add('/icon-'+size+'.png','apps/shared/assets/'+channel+'-icon-'+size+'.png','image/png');
 for(const [name,file]of [['home','ref_nav_home'],['star','ref_nav_star'],['progress','ref_nav_bars'],['tasks','ref_check_done'],['devices','ref_nav_menu']])add('/assets/'+name+'.png','img/'+file+'.png','image/png');return files;
}
export async function startApps({file=path.join(root,'.local-family-data','family.sqlite'),parentPort=0,childPort=0}={}){
 const store=new FamilyStore(file);let parent,child;
 try{parent=await startChannel({store,channel:'parent',port:parentPort,files:assets('parent')});child=await startChannel({store,channel:'child',port:childPort,files:assets('child')});return{store,parent,child,close:async()=>{await parent.close();await child.close();store.close()}}}
 catch(error){await parent?.close();await child?.close();store.close();throw error}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 const apps=await startApps({parentPort:18781,childPort:18782});console.log('ЯмогУ! Родителям: '+apps.parent.origin+'/parent/');console.log('ЯмогУ! Ребёнок: '+apps.child.origin+'/child/');console.log('Локальная разработка. Используйте вымышленные профили.');
 let closing=false;const close=async()=>{if(closing)return;closing=true;await apps.close();process.exit(0)};process.on('SIGINT',close);process.on('SIGTERM',close);
}
