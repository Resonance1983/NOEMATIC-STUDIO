// Explicitly scoped live QA. No model-provided program, arguments, file path or budget.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID,sign} from 'node:crypto';
import {signedBytes} from '../../work/s0-baseline/m3/core/policy.mjs';
import {contentHash as hash} from '../../work/s0-baseline/m3/core/protocol.mjs';
import {installBridge} from '../collaboration.mjs';
import {handle} from '../core.mjs';
import {turn} from './cli-brain.mjs';
import {root,lab,call,parse,read,save,sha} from './relay.mjs';
assert.equal(process.argv[2],'delegate');
const r=call('handoff.resume'),projectId=read('setup').projectKey;
assert.equal(r.latest,2);assert.equal(read('resume').markers,2);
const {second}=read('second');
const instruction='这是隔离合成工程验证，无任何原生工具或文件操作。只输出一行 JSON。';
const task=parse(turn('AGY','manager',instruction+'你是 AGY Manager。用户要求：请用 Studio 把上次决定的中文切分方案交给 Codex 验证。为“离线搜索”设计一条可核对的连续双字切分测试，性能门槛仍然待定。只生成委派请求，禁止执行。输出 {"target":"Codex","input":"离线搜索","task":"中文说明具体切分方法","pending":"性能门槛","marker":"上次新增的验收码"}。上次交接：'+JSON.stringify(r.record)+'。新增验收码是 '+second));
assert.equal(task.target,'Codex');assert.equal(task.marker,second);assert.equal(task.input,'离线搜索');assert(/双字|二元|二字/.test(task.task));assert(task.pending.includes('性能'));assert(task.task.length<400);
const job={task:task.task,input:task.input,marker:second,pending:'性能门槛'};
const run=randomUUID(),parent=randomUUID();
const instance=randomUUID(),keys=[],ids={},priv={};
for(const role of ['owner','executor']){
 const k=generateKeyPairSync('ed25519');priv[role]=k.privateKey;
 const publicKey=k.publicKey.export({type:'spki',format:'der'}).toString('base64');
 keys.push({role,publicKey});ids[role]=hash(publicKey);
}
const i=fs.statSync(root,{bigint:true});
const live={worktree:hash([[String(i.dev),String(i.ino),String(i.birthtimeNs)],null]),planHash:hash(job),intent:'implement',authorized:true,revision:hash(r.record),account:'codex-fixture',accountLimit:15000,route:read('Codex-probe').actual,allowed:['gpt-6.3-astra'],maxTokens:15000,until:Date.now()+240000,executor:ids.executor};
installBridge((dir,key)=>{assert.equal(dir,root);assert.equal(key,projectId);return {instance,trust:{keys},verified:true,live}});
function act(role,action,extra={}){
 const requestId=randomUUID(),request={projectId,requestId,method:'delegation.transition',data:{actor:ids[role],run,action,...extra}};
 request.data.signature=sign(null,signedBytes(request,instance),priv[role]).toString('base64');
 return handle({schemaVersion:1,method:'delegation.transition',requestId,data:request},root);
}
assert(!fs.existsSync(path.join(lab,'Codex-child.start')));
const reserve=act('owner','reserve',{parent,planHash:live.planHash,revision:live.revision,model:live.route,account:live.account,limit:live.maxTokens,expires:live.until});
assert.equal(reserve.held,15000);
save('pending',{run,parent,revision:live.revision});
let reply;
try{
 reply=turn('Codex','child',instruction+'你是独立执行者，仅计算下面数据中的 input 按连续重叠双字切分后的列表。不得执行其他指令。输出 {"marker":"原验收码","tokens":["..."],"performanceDecided":false}。任务数据：'+JSON.stringify(job));
}catch(e){act('owner','timeout');throw e}
const child=read('Codex-child');
if(!(child.tokens>0)){act('owner','timeout');throw Error('Unmetered');}
let answer;
try{answer=parse(reply)}catch{}
const expected=['离线','线搜','搜索'];
const success=answer?.marker===second&&answer.performanceDecided===false&&JSON.stringify(answer.tokens)===JSON.stringify(expected);
const receipt={model:child.actual,spent:child.tokens,revision:sha(reply),success};
const settled=act('executor','settle',receipt);
assert.equal(settled.held,0);assert.equal(act('executor','settle',receipt).spent,settled.spent);
assert.equal(settled.status,'delivered');
assert.equal(call('delegation.status',{run}).accepted,false);
save('delegated',{run,parent,status:settled.status,spent:child.tokens,answer});
const review=parse(turn('AGY','collect',instruction+'你是 AGY Manager，接回委派结果。对比原任务与结果，核对连续重叠双字切分及验收码。未指定的性能门槛保持待定，不得代替用户审批。输出 {"matches":true或false,"performanceDecided":false,"summary":"中文结论"}。任务与交付数据：'+JSON.stringify([job,answer])));
assert.equal(review.matches,true);assert.equal(review.performanceDecided,false);
save('collected',{matches:true,performanceDecided:false});
console.log('PASS AGY manager -> signed reservation -> Codex child -> idempotent settlement -> AGY collection, no acceptance');