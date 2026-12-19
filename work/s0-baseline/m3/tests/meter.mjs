import {make} from './scenario.mjs';
import {sign,randomUUID} from 'node:crypto';
import {signedBytes} from '../core/policy.mjs';
import {usage} from '../core/usage.mjs';
import assert from 'node:assert/strict';

export function meter(t,opts){
  const x=make(t,opts);
  const {db,projectId,project,trust,instance,signers}=x;
  assert.equal(x.cli('usage.init','init').data.version,3);
  function tx(q,rollback=false){
    db.exec('BEGIN IMMEDIATE');
    try{
      const out=usage(db,q,project,trust);
      db.exec(rollback?'ROLLBACK':'COMMIT');
      return out;
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  const stats=()=>tx({method:'usage.stats',projectId,data:{}});
  function signed(action,extra={},role='owner'){
    const data={actor:signers[role].id,action,version:stats().version,until:Date.now()+120000,...extra};
    const q={projectId,requestId:randomUUID(),method:'usage.apply',data};
    data.signature=sign(null,signedBytes(q,instance),signers[role].key).toString('base64');
    return q;
  }
  const apply=(...args)=>tx(signed(...args));
  const consent=(file,extra={})=>apply('consent',{file,session:'local',kind:'agy',window:'all',
    secondary:false,triggers:['manual'],expires:Date.now()+300000,...extra}).sourceId;
  const pull=(sourceId,file,rollback=false)=>tx({projectId,method:'usage.pull',data:{file,trigger:'manual',sourceId}},rollback);
  return {...x,stats,signed,meterTx:tx,apply,consent,pull};
}
