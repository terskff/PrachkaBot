import {spawn} from 'node:child_process';
const healthy=async url=>{try{return (await fetch(url,{signal:AbortSignal.timeout(1500)})).ok;}catch{return false;}};
const apiReady=await healthy('http://127.0.0.1:8788/api/local-session');
const uiReady=await healthy('http://127.0.0.1:5175/');
if(apiReady&&uiReady)console.log('Local laundry is already running: http://127.0.0.1:5175/');
const commands=[];
if(!apiReady)commands.push(['scripts/local-api.mjs']);
if(!uiReady)commands.push(['node_modules/vite/bin/vite.js','--config','vite.ui.config.ts','--configLoader','native']);
const children=commands.map(args=>spawn(process.execPath,args,{stdio:'inherit',windowsHide:true}));
let stopping=false;
function stop(){if(stopping)return;stopping=true;for(const child of children)child.kill();}
for(const child of children){child.on('error',()=>{console.error('Local process could not start.');process.exitCode=1;stop();});child.on('exit',code=>{if(code&&!process.exitCode)process.exitCode=code;stop();});}
process.on('SIGINT',stop);process.on('SIGTERM',stop);
