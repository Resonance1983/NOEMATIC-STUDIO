import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import {previewPlan} from '../scripts/team.mjs';
import {findContractForPath} from '../scripts/contract.mjs';
import {requireThat,contentHash} from '../core/protocol.mjs';

const scripts=fileURLToPath(new URL('../scripts/',import.meta.url));
export function hookHealth(base=path.dirname(path.resolve(scripts))){
  const issues=[];
  try{
    const config=JSON.parse(fs.readFileSync(path.join(base,'hooks.json'),'utf8'));
    const expected=[
      ['context-budget','PreInvocation','context-guard','pre-invocation'],
      ['handoff','SessionStart','handoff','session-start'],
      ['image-guard','PreToolUse','context-guard','pre-tool-use','read_file'],
      ['image-guard','PostToolUse','context-guard','post-tool-use','read_file'],
      ['auto-accelerate','PreToolUse','auto-accelerate','pre-tool-use','invoke_subagent'],
      ['contract-guard','PreToolUse','contract-guard','pre-tool-use','edit_file|write_file|mcp_agy-fast_fast_apply_edits|call_mcp_tool'],
      ['shell-guard','PreToolUse','shell-guard','pre-tool-use','run_command']
    ];
    for(const [name,event,script,mode,matcher] of expected){
      const group=config['agy-studio-'+name];
      const entry=group?.[event]?.[0];
      const tool=matcher?entry?.hooks?.[0]:entry;
      const cmd='node scripts/'+script+'.mjs --hook '+mode;
      if(group?.enabled!==true || group?.[event]?.length!==1 || entry?.matcher!==matcher ||
          (matcher && entry?.hooks?.length!==1) || tool?.type!=='command' || tool.command!==cmd ||
          tool.timeout!==10 || !fs.lstatSync(path.join(base,'scripts',script+'.mjs'),{throwIfNoEntry:false})?.isFile())
        issues.push(name+'/'+event);
    }
  }catch{issues.push('hooks.json')}
  return {issues,verifiedOnHost:false};
}
export function inspect(root){
  const c=findContractForPath(root);
  requireThat(!c || c.projectRoot===root,'POLICY_DENIED');
  requireThat(!c || c.schemaVersion===1,'UNSUPPORTED');
  return c;
}
// Import neither a previous grant nor role history in the offline slice.
export function preview(root,input,c=inspect(root)){
  const state={enabled:false,reason:'尚未设置本机项目授权'};
  return previewPlan(root,input,c,[],state);
}
export function prepare(root,input){
  const c=inspect(root);
  const p=preview(root,input,c);
  const team=p.team.map(({role,id,route,model,mode,expectedTokens})=>
    ({role,id,route,model,mode,expectedTokens}));
  // Keep structured planning data only. No prompts, grants, evidence text or raw CLI output.
  return {contractHash:contentHash(c),plan:{profile:p.profile,paths:input.task.paths,team,status:p.status,
    decision:p.authorization.decision,expectedTokens:p.expectedTokens,
    estimatedUsd:p.expectedUSD===null?null:p.expectedUSD.toFixed(8)}};
}
export function legacy(entry,root,args){
  if(entry==='studio'){
    requireThat(args.length===1);
    const src=fs.readFileSync(args[0]==='-'?0:args[0],'utf8');
    return preview(root,JSON.parse(src.replace(/^\uFEFF/,'')));
  }
  const commands={
    init:['init-project',root,'--dry-run'],
    handoff:['handoff','status',root],
    custom:['context-guard','--status']
  };
  requireThat(Object.hasOwn(commands,entry) && !args.length,'UNSUPPORTED');
  const [name,...argv]=commands[entry];
  const r=spawnSync(process.execPath,[path.join(scripts,name+'.mjs'),...argv],
    {encoding:'utf8',windowsHide:true,timeout:20000,
      env:{...process.env,GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'core.fsmonitor',GIT_CONFIG_VALUE_0:'false'}});
  requireThat(r.status===0 || (name==='init-project' && r.status===2),'INTERNAL_ERROR');
  return JSON.parse(r.stdout);
}
