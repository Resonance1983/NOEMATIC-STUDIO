import {createHmac} from 'node:crypto';
import {check,token,fields} from './core.mjs';

export function signals(input){
 const t=input.normalize('NFKC').replace(/\s+/g,'');
 if(!t||t.length>500||/[“”「」『』"'\x60？?]|例如|比如|假如|假设|如果|示例|测试句|引用|翻译|转述|举例|别人|客户说|用户说|不要记|别记录|不采集|换个话题|另一个项目|上一版以外|(?:不|没)觉得|不要更|不希望/.test(t))return [];
 const out=[];
 const add=(dimension,value)=>out.push({dimension,value});
 if(/(?:大方向|整体方向|整体|方向|总体)(?:上)?(?:都|基本|是)?(?:没有问题|没问题|不错|可以接受|挺好|很好|我认可|对的)/.test(t))add('整体方向','方向认可');
 if(/(?:还|仍|但|不过|存在|有).{0,8}(?:瑕疵|小问题|不足|小毛病)/.test(t)&&!/(没有|没什么|不存在|没发现|没有任何|毫无).{0,5}(瑕疵|小问题|不足|小毛病)/.test(t))add('细节完善','仍有瑕疵');
 if(/(?:这里|这块|这部分|这个地方|这一点|这段|这边).{0,12}(?:改进|优化|完善|调整|打磨)/.test(t)&&!/(不用|不必|不需要|无需|不要|不想|别|不能)/.test(t))add('修改意图','希望改进');
 const style=t.match(/(?:人物|角色|主角|人设|形象).{0,12}?(?:更|偏|再|改成|换成|改为|做成)(?:加|向)?(卡通|写实|可爱|简约|生动|自然|Q版)/i);
 if(style&&!/(不想|不必|不要|不用|别|不能|不需要|不喜欢|无需)/.test(t))add('人物风格','偏好'+style[1]);
 return out;
}
export function turn(s,d){
 fields(d,['conversation','model','input','ok']);
 const h=s.hub;
 check(h?.links.AGY?.implicit&&!h.paused,'COLLECTION_DISABLED');
 token(d.model);
 check(typeof d.conversation==='string'&&d.conversation.length>0&&d.conversation.length<=160&&typeof d.input==='string'&&typeof d.ok==='boolean');
 const hash=(...x)=>createHmac('sha256',s.key).update(JSON.stringify(x)).digest('hex');
 const key=hash(d.conversation),stamp=hash(key,d.input),now=Date.now();
 const turns=h.turns??={};
 for(const k of Object.keys(turns))if(now-turns[k].at>6*3600000)delete turns[k];
 const prev=turns[key];
 if(!d.ok||!d.input.trim()){delete turns[key];return {count:0}}
 if(prev?.stamp===stamp)return {count:0};
 const n=(prev?.n??0)+1;
 turns[key]={model:d.model,stamp,n,at:now};
 if(Object.keys(turns).length>128)delete turns[Object.keys(turns)[0]];
 if(!prev)return {count:0};
 const items=signals(d.input);
 for(const item of items){
 const id=hash(key,prev.stamp,stamp,prev.at,item.dimension);
 h.events.unshift({id,host:'AGY',model:prev.model,source:'隐性反馈',...item,at:now,revision:1,turn:prev.n});
 }
 return {count:items.length};
}