var liveRows=[];
function computeTokenStats(period,host){
 const cutoff=period==='project'?0:Date.now()-(period==='7d'?7:30)*86400000;
 const groups=new Map();let agyTotal=0,codexTotal=0;
 for(const row of liveRows){
   if(row.at<cutoff)continue;
   const label=row.label;
   if(!groups.has(label))groups.set(label,{label,agyTotal:0,codexTotal:0,total:0});
   if(host!=='all'&&row.host.toLowerCase()!==host)continue;
   const b=groups.get(label);
   if(row.host==='AGY'){agyTotal+=row.tokens;b.agyTotal+=row.tokens}
   else{codexTotal+=row.tokens;b.codexTotal+=row.tokens}
   b.total+=row.tokens;
 }
 const rows=[...groups.values()];
 if(!rows.length)rows.push({label:'无回执',agyTotal:0,codexTotal:0,total:0});
 return {periodLabel:period==='project'?'本项目周期':period==='7d'?'近 7 天':'近 30 天',
   total:agyTotal+codexTotal,agyTotal,codexTotal,rows,maxBucket:Math.max(1,...rows.map(r=>r.total))};
}