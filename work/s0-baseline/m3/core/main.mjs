import {receive} from './service.mjs';

// One private parent-child channel and one JSON document, terminated by EOF.
const timeout=setTimeout(()=>process.exit(2),20000);
const reply=await receive(process.stdin);
clearTimeout(timeout);
process.stdout.write(JSON.stringify(reply)+'\n');
