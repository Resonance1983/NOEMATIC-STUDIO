export const names=['noematic-studio','noematic-stuio'];
export const rule='用户消息开头的【/NOEMATIC-STUIO】、【/NOEMATIC-STUDIO】、/noematic-studio、/noematic-stuio（忽略大小写）是 Studio 入口。单独出现只显示“接续 · 查笔记 · 规划 · 交接”及示例，不读取项目或写入。后接明确任务才执行对应步骤。引用、否定、询问用法不执行，入口本身绝不授权外发、委派或修改。';
export function alias(name){
 return ['---','name: '+name,'description: 显式使用 /'+name+' 或【/'+name.toUpperCase()+'】调用 NOEMATIC Studio 时使用。','---','',rule,'','示例输入“【/NOEMATIC-STUDIO】接续”。按本项目 .agents/skills/studio/SKILL.md 的边界执行。只读接续优先用 studio_resume，笔记查询优先用 studio_notes。没有可用接口时明确说明，不假装成功。',''].join('\n');
}
export function parse(text){
 const m=/^(?:【\s*\/noematic-stud?io\s*】|\/noematic-stud?io(?=\s|$))\s*(.*)$/iu.exec(text.trim());
 if(!m)return null;
 const command=m[1].trim();
 if(['接续','接上','恢复','继续'].includes(command))return 'handoff.resume';
 if(['笔记','查笔记'].includes(command))return 'note.search';
 return 'menu';
}