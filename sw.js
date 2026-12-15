// Only the landing page is stored. Video ranges are streamed in memory.
const root = new URL('./', self.registration.scope).href;
const cacheName = 'portfolio-home-v1-' + self.registration.scope;
async function refresh() {
  const response = await fetch(root, {cache:'no-cache'});
  if (response.status === 200 && !response.redirected &&
      response.headers.get('Content-Type')?.includes('text/html')) {
    const copy = response.clone();
    try {
      if ((await copy.text()).includes('name="portfolio-build"')) {
        const cache = await caches.open(cacheName);
        await cache.put(root, response.clone());
      }
    } catch { /* Storage can be unavailable in private browsing. */ }
  }
  return response;
}
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
const mediaPath=new URL('media/',root).pathname;
const firstSize=64*1024;
const blockSize=256*1024;
async function readBlock(url,start,end,signal){
  const aborter=new AbortController();
  const stop=()=>aborter.abort();
  if(signal.aborted)throw new Error('Closed');
  signal.addEventListener('abort',stop,{once:true});
  const timer=setTimeout(stop,20000);
  try{
    const result=await fetch(url,{headers:{Range:'bytes='+start+'-'+end},signal:aborter.signal});
    const match=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(result.headers.get('Content-Range'));
    if(result.status!==206||!match||Number(match[1])!==start||Number(match[2])!==Math.min(end,Number(match[3])-1)){
      stop();
      throw new Error('Unexpected range');
    }
    const data=new Uint8Array(await result.arrayBuffer());
    if(data.length!==Number(match[2])-start+1)throw new Error('Incomplete video range');
    return {data,size:Number(match[3])};
  }finally{
    clearTimeout(timer);
    signal.removeEventListener('abort',stop);
  }
}

async function streamClip(request,range){
  const start=range?Number(range[1]):0;
  const limit=range?.[2]?Number(range[2]):Infinity;
  const controller=new AbortController();
  const close=()=>controller.abort();
  request.signal.addEventListener('abort',close,{once:true});
  const pending=[];
  function schedule(from,to){
    // Attach a rejection handler immediately, even when an earlier block is still in flight.
    pending.push(readBlock(request.url,from,to,controller.signal)
      .catch(err=>controller.signal.aborted?Promise.reject(err):readBlock(request.url,from,to,controller.signal))
      .catch(error=>({error})));
  }
  let next=start+firstSize;
  function scheduleNext(end){
    const size=next-start<2*firstSize?firstSize:next-start<4*firstSize?firstSize*2:blockSize;
    schedule(next,Math.min(end,next+size-1));
    next+=size;
  }
  let first;
  const initial=readBlock(request.url,start,next-1,controller.signal);
  if(!start&&next<=limit)scheduleNext(limit);
  try{first=await initial}catch{
    close();
    return fetch(request);
  }
  const end=Math.min(limit,first.size-1);
  const headers={'Content-Type':'video/mp4','Accept-Ranges':'bytes','Content-Length':String(end-start+1)};
  if(range)headers['Content-Range']='bytes '+start+'-'+end+'/'+first.size;
  let written=first.data.length;
  const stream=new ReadableStream({
    start(out){
      out.enqueue(first.data);
      if(start+written>end){close();out.close();return}
      while(next<=end&&pending.length<4)scheduleNext(end);
    },
    async pull(out){
      const block=await pending.shift();
      if(!block||block.error||block.size!==first.size){
        close();
        out.error(new Error('Video connection interrupted'));
        return;
      }
      written+=block.data.length;
      out.enqueue(block.data);
      if(start+written>end){close();out.close();return}
      if(next<=end)scheduleNext(end);
    },
    cancel:close
  });
  return new Response(stream,{status:range?206:200,headers});
}

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if(request.method!=='GET'||url.origin!==self.location.origin)return;
  if(request.destination==='video'&&!url.searchParams.has('direct')&&url.pathname.startsWith(mediaPath)&&
    /^(videos|mobile)\/[a-f0-9-]+\.mp4$/.test(url.pathname.slice(mediaPath.length))&&
    typeof ReadableStream!=='undefined'&&typeof AbortController!=='undefined'){
    const raw=request.headers.get('range');
    const range=raw&&/^bytes=(\d+)-(\d*)$/.exec(raw);
    if(raw&&(!range||(range[2]&&Number(range[2])-Number(range[1])<firstSize)))return;
    event.respondWith(streamClip(request,range));
    return;
  }
  if (request.mode !== 'navigate' || url.origin + url.pathname !== root ||
      url.search || request.cache === 'reload') return;
  const latest = refresh();
  event.waitUntil(latest.catch(()=>{}));
  event.respondWith(caches.match(root,{cacheName}).catch(()=>null).then(hit=>hit || latest));
});
