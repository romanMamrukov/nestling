// Nestling optional family-sync relay. Deploy as a Cloudflare Worker with D1 binding DB.
// No plaintext sleep records, family names, passphrases or room access tokens are stored.
const MAX_BODY_BYTES=900_000;
function json(data,status=200,headers={}) {return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store",...headers}})}
function cors(origin,allowed){return origin===allowed?{"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"GET,PUT,OPTIONS","Access-Control-Allow-Headers":"Authorization,Content-Type,If-Match","Vary":"Origin"}:{}}
function isToken(s){return /^[a-f0-9]{64}$/.test(s)}
function hex(b){return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("")}
export default {async fetch(request,env){
 const origin=request.headers.get("Origin"),allowed=env.ALLOWED_ORIGIN;
 const headers=cors(origin,allowed);
 if(request.method==="OPTIONS")return origin===allowed?new Response(null,{status:204,headers}):new Response(null,{status:403});
 if(!allowed||origin!==allowed)return json({error:"forbidden_origin"},403,headers);
 const url=new URL(request.url);
 if(url.pathname!=="/sync"||!["GET","PUT"].includes(request.method))return json({error:"not_found"},404,headers);
 const auth=request.headers.get("Authorization")||"";
 const token=auth.startsWith("Bearer ")?auth.slice(7):"";
 if(!isToken(token))return json({error:"unauthorized"},401,headers);
 const hash=hex(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token)));
 try{
  if(request.method==="GET"){
   const found=await env.DB.prepare("SELECT revision,ciphertext FROM family_snapshot WHERE room_hash=?").bind(hash).first();
   return found?json({revision:found.revision,sealed:JSON.parse(found.ciphertext)},200,headers):json({revision:0,sealed:null},200,headers)
  }
  const ifMatch=request.headers.get("If-Match");
  if(ifMatch===null||!/^(0|[1-9][0-9]*)$/.test(ifMatch))return json({error:"invalid_revision"},400,headers);
  const claimed=Number(ifMatch);
  if(!Number.isSafeInteger(claimed))return json({error:"invalid_revision"},400,headers);
  const bytes=Number(request.headers.get("Content-Length"));
  if(bytes>MAX_BODY_BYTES)return json({error:"payload_too_large"},413,headers);
  const body=await request.text();if(body.length>MAX_BODY_BYTES)return json({error:"payload_too_large"},413,headers);
  let payload;try{payload=JSON.parse(body)}catch{return json({error:"invalid_json"},400,headers)}
  if(payload?.version!==1||typeof payload?.iv!=="string"||!/^[-_A-Za-z0-9]{16}$/.test(payload.iv)||typeof payload?.data!=="string"||!/^[A-Za-z0-9_-]+$/.test(payload.data))return json({error:"invalid_ciphertext"},400,headers);
  const sealed=JSON.stringify(payload);
  let result;
  if(claimed===0){
   result=await env.DB.prepare("INSERT INTO family_snapshot(room_hash,revision,ciphertext) VALUES(?,1,?) ON CONFLICT(room_hash) DO NOTHING").bind(hash,sealed).run();
  } else {
   result=await env.DB.prepare("UPDATE family_snapshot SET revision=revision+1,ciphertext=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE room_hash=? AND revision=?").bind(sealed,hash,claimed).run();
  }
  if(result.meta.changes!==1)return json({error:"conflict"},409,headers);
  return json({revision:claimed+1},200,headers)
 }catch{return json({error:"relay_unavailable"},503,headers)}
 }};
