// Pure projection. No ambient home discovery, CLI calls or disk reads.
import {check} from './core.mjs';
import {projectTotals} from './knowledge.mjs';
export function fromReport(host,report){
  check(Array.isArray(report?.sessions));
  const sessions=report.sessions.map(r=>{
    const {sessionId,lastActivity,inputTokens,outputTokens,cacheCreationTokens,cacheReadTokens,totalTokens,reasoningOutputTokens}=r;
    const row={sessionId,lastActivity,inputTokens,outputTokens,cacheCreationTokens,cacheReadTokens,totalTokens};
    if(reasoningOutputTokens!==undefined)row.reasoningOutputTokens=reasoningOutputTokens;
    return row;
  });
  const rows=projectTotals(host,sessions);
  check(report.totals?.totalTokens===rows.reduce((n,x)=>n+x.total,0),'TOKEN_MISMATCH');
  return {host,sessions};
}