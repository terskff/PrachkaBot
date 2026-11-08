// Wrangler's HTTP proxy may fail the next request if an API returns before
// consuming its incoming body (e.g. expired Telegram auth). Buffer once, bounded.
export async function bufferApiRequest(request:Request):Promise<Request|Response>{
 const reader=request.body?.getReader();if(!reader)return request;
 const chunks:Uint8Array[]=[];let size=0;
 try{
  while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>16384){await reader.cancel();return new Response('Too large',{status:413});}chunks.push(value);}
  const data=new Uint8Array(size);let offset=0;for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.byteLength;}
  return new Request(request,{body:data.buffer});
 }catch{return new Response('Invalid request body',{status:400});}
 finally{reader.releaseLock();}
}
