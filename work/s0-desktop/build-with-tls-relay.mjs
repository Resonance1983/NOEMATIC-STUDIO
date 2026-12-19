// Temporary, fixed-destination crates.io relay for the S0 sandbox's Schannel issue.
// No credentials or project payloads are forwarded. Node verifies HTTPS certificates;
// Cargo verifies crate checksums against upstream sparse index records.
import http from 'node:http';
import {spawn} from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url));
const tc=path.resolve(root,'../s0-toolchains');
const port=42781;
const origin='http://127.0.0.1:'+port;
const server=http.createServer(async(req,res)=>{
  try{
    if(req.method!=='GET' && req.method!=='HEAD'){res.writeHead(405).end();return;}
    const p=req.url;
    if(p==='/index/config.json'){
      res.setHeader('Content-Type','application/json');
      res.end(JSON.stringify({dl:origin+'/crate/{crate}/{version}/download'}));return;
    }
    let upstream;
    if(/^\/index\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(p)){
      upstream='https://index.crates.io/'+p.slice(7);
    }else{
      const match=/^\/crate\/([A-Za-z0-9_-]+)\/([0-9A-Za-z.+-]+)\/download$/.exec(p);
      if(match)upstream='https://static.crates.io/crates/'+match[1]+'/'+match[1]+'-'+match[2]+'.crate';
    }
    if(!upstream){res.writeHead(404).end();return;}
    const r=await fetch(upstream,{method:req.method,redirect:'error',signal:AbortSignal.timeout(60000)});
    if(!r.ok){res.writeHead(r.status).end();return;}
    const length=Number(r.headers.get('content-length')??0);
    if(length>100*1024*1024)throw Error('size limit');
    if(req.method==='HEAD'){res.writeHead(200).end();return;}
    const data=Buffer.from(await r.arrayBuffer());
    if(data.length>100*1024*1024)throw Error('size limit');
    res.setHeader('Content-Length',data.length);
    res.writeHead(200).end(data);
  }catch(err){console.error('relay fetch failure:',err.cause?.code??err.message);if(!res.headersSent)res.writeHead(502);res.end();}
});
await new Promise((ok,fail)=>{server.once('error',fail);server.listen(port,'127.0.0.1',ok)});
console.log('Temporary loopback registry is ready; upstream TLS verification enabled.');
const cargo=path.join(tc,'cargo','bin','cargo.exe');
const env={...process.env,RUSTUP_HOME:path.join(tc,'rustup'),CARGO_HOME:path.join(tc,'cargo'),CARGO_TARGET_DIR:path.join(root,'target'),PATH:path.join(tc,'cargo','bin')+';'+process.env.PATH,CARGO_HTTP_MULTIPLEXING:'false'};
try {
  const code=await new Promise((resolve,reject)=>{
    const child=spawn(cargo,['build','--manifest-path',path.join(root,'Cargo.toml'),'--config','source.crates-io.replace-with="s0-tls-relay"','--config','source.s0-tls-relay.registry="sparse+'+origin+'/index/"'],{env,cwd:root,stdio:'inherit',windowsHide:true});
    child.once('error',reject);child.once('close',resolve);
  });
  process.exitCode=code??1;
}finally{server.closeAllConnections();server.close();}
