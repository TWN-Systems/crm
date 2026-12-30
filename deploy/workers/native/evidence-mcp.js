import { read, route } from "../storage.js";
const schema = {
  type:"object", properties:{
    sourceAccount:{type:"string"},livemode:{type:"boolean",const:false},objectId:{type:"string"},
    kind:{type:"string",enum:["invoice","payment_intent","balance_transaction"]},
    amountField:{type:"string",enum:["amount_paid","amount_received","amount"]},
    amountMinor:{type:"string"},currency:{type:"string"},status:{type:"string"},
    created:{type:"integer",description:"Stripe object creation time, Unix seconds"},
    observed:{type:"integer",description:"Agent observation time, Unix milliseconds"}
  }, required:["sourceAccount","livemode","objectId","kind","amountField","amountMinor","currency","status","created","observed"],additionalProperties:false
};
const tools=[
  {name:"list_evidence_requests",description:"List your owner-assigned exact Stripe object evidence requests",inputSchema:{type:"object",properties:{},additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}},
  {name:"submit_evidence_draft",description:"Submit one immutable, unverified Stripe observation for an assigned request. No payment or forecast write.",inputSchema:{type:"object",properties:{requestId:{type:"string",format:"uuid"},observation:schema},required:["requestId","observation"],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:false}}
];
export async function serveEvidenceMcp(req,env,actor) {
  const origin=new URL(req.url).origin;
  if(req.method!=="POST")return new Response(null,{status:405});
  if(req.headers.has("origin")&&req.headers.get("origin")!==origin)return new Response(null,{status:403});
  if(req.headers.get("content-type")?.split(";")[0]!=="application/json")return new Response(null,{status:415});
  let call;
  try {call=JSON.parse(await(await read(req,16384)).text());} catch{return new Response(null,{status:400});}
  if(call?.jsonrpc!=="2.0"||typeof call.method!=="string")return new Response(null,{status:400});
  if(call.id===undefined)return new Response(null,{status:202});
  const reply=(result,error)=>Response.json({jsonrpc:"2.0",id:call.id,result,error});
  if(call.method==="initialize")return reply({protocolVersion:["2025-03-26","2025-06-18","2025-11-25"].includes(call.params?.protocolVersion)?call.params.protocolVersion:"2025-06-18",capabilities:{tools:{}},serverInfo:{name:"crm-"+env.CRM_BRAND+"-evidence",version:"1.0.0"}});
  if(call.method==="ping")return reply({});
  if(call.method==="tools/list")return reply({tools});
  if(call.method!=="tools/call")return reply(undefined,{code:-32601,message:"Method not found"});
  const name=call.params?.name,args=call.params?.arguments??{};
  if(!args||typeof args!=="object"||Array.isArray(args))return reply(undefined,{code:-32602,message:"Invalid arguments"});
  let input;
  if(name==="list_evidence_requests"&&Object.keys(args).length===0)input={op:"list"};
  if(name==="submit_evidence_draft"&&Object.keys(args).length===2&&Object.hasOwn(args,"requestId")&&Object.hasOwn(args,"observation"))input={op:"submit",requestId:args.requestId,observation:args.observation};
  if(!input)return reply(undefined,{code:-32602,message:"Invalid tool or arguments"});
  const result=await route(new Request(origin+"/api/"+env.CRM_BRAND+"/evidence",{method:"POST",headers:{origin,"content-type":"application/json","x-crm-action":"write"},body:JSON.stringify(input)}),env,actor,"agent");
  const value=result.ok?await result.json():{error:"Evidence request unavailable or invalid",status:result.status};
  return reply({content:[{type:"text",text:JSON.stringify(value)}],isError:!result.ok});
}
