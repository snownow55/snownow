import { randomBytes } from 'node:crypto';
import {pathToFileURL} from 'node:url';
export async function checkNativeApi(base,fetcher=fetch){
 if(base!=="https://snowviking.jp")throw new Error("Production API origin mismatch");
 for(const [path,method] of [["/api/posts","POST"],["/api/posts/manage","PATCH"],["/api/account/delete","POST"]]){
  const r=await fetcher(base+path,{method:"OPTIONS",redirect:"error",signal:AbortSignal.timeout(10000),headers:{Origin:"capacitor://localhost","Access-Control-Request-Method":method,"Access-Control-Request-Headers":"authorization,content-type"}});
  const methods=(r.headers.get("Access-Control-Allow-Methods")||"").split(',').map(v=>v.trim());
  if(r.status!==204||r.headers.get("Access-Control-Allow-Origin")!=="capacitor://localhost"||r.headers.has("Access-Control-Allow-Credentials")||!methods.includes(method))throw new Error(`NATIVE_API_NOT_READY: ${path} (${r.status})`);
 }
 // The guest endpoint uses native HTTP, not browser CORS. A status check
 // does not create a guest identity, consume a challenge or submit a report.
 const url = base + "/api/guest/posts";
 const status = (headers) => fetcher(url, {
   method: "GET", headers, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000),
 });
 const origin = "capacitor://localhost";
 const anonymous = await status({ Origin: origin });
 if (anonymous.status !== 403) throw new Error("Native guest request without credentials must be refused");
 const native = await status({ Origin: origin, Authorization: "Guest " + randomBytes(32).toString("hex") });
 if (native.status !== 200 || native.headers.has("set-cookie")) throw new Error("Native guest endpoint unavailable");
 const data = await native.json();
 if (data.enabled !== true || data.allowed !== true || !Array.isArray(data.ids) || data.ids.length !== 0)
   throw new Error("Native guest posting is disabled or status is invalid; check server settings before building");

}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{await checkNativeApi(process.env.VITE_API_BASE_URL);console.log("IOS_NATIVE_API_PREFLIGHT_PASSED");}
 catch(e){console.error(e instanceof Error?e.message:"IOS_NATIVE_API_PREFLIGHT_FAILED");process.exitCode=1;}
}
