import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {call} from '../hub.mjs';
const base=path.resolve(import.meta.dirname,'../..');
const root=fs.realpathSync.native(process.env.STUDIO_PROJECT);
if(!fs.statSync(root).isDirectory()||root===path.parse(root).root)throw Error('Select a project directory');
process.env.STUDIO_PROJECT=root;
const store=path.resolve(process.env.STUDIO_HOME);
process.env.STUDIO_HOME=fs.existsSync(store)?fs.realpathSync.native(store):path.join(fs.realpathSync.native(path.dirname(store)),path.basename(store));
try{call(root,'hub.view')}catch(e){
 if(e.studioCode!=='UNBOUND'||process.argv[2]!=='--bind')throw e;
 call(root,'project.bind');
}
const child=spawn(path.join(base,'studio-live.exe'),[],{cwd:base,detached:true,stdio:'ignore'});
child.unref();