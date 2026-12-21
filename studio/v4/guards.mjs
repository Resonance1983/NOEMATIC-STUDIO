import {check,defaultGuards,getSetting,setSetting,transaction} from './db.mjs';
import {evaluatePolicy} from './policy.mjs';

export function getGuards(db,{projectDir}={}) {
  const guards=getSetting(db,'guards');
  return {guards,capabilities:db.prepare('SELECT * FROM guard_capabilities ORDER BY host,guard_id').all(),
    policy:projectDir?evaluatePolicy({projectDir,globalGuards:guards}):null};
}
export function setGuards(db,patch) {
  return transaction(db,()=>{
    const guards=getSetting(db,'guards');
    for(const [category,values] of Object.entries(patch)) {
      check(Object.hasOwn(defaultGuards,category)&&values&&typeof values==='object');
      for(const [key,value] of Object.entries(values)) {
        check(Object.hasOwn(defaultGuards[category],key)&&typeof value==='boolean');
        guards[category][key]=value;
      }
    }
    guards.quality.noSelfAudit=true;
    setSetting(db,'guards',guards);
    return getGuards(db);
  });
}
