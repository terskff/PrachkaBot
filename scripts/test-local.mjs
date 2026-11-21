import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
const python=process.env.PYTHON||(process.platform==='win32'&&existsSync(resolve(dirname(process.execPath),'../../python/python.exe'))?resolve(dirname(process.execPath),'../../python/python.exe'):'python3');
const commands=[
 [process.execPath,['node_modules/typescript/bin/tsc','--noEmit']],
 [process.execPath,['node_modules/eslint/bin/eslint.js','.','--ignore-pattern','dist','--ignore-pattern','.next']],
 ...['core','app-loading','admin-api','resident-bans','booking-opening','booking-cooldown','outage-quota','migration','request-body'].map(name=>[process.execPath,['tests/'+name+'.test.mjs']]),
 [process.execPath,['tests/laundry-forms.test.mjs']],
 [process.execPath,['tests/laundry-slots.test.mjs']],
 [process.execPath,['tests/laundry-api.test.mjs']],
 [python,['-m','unittest','discover','-s','tests','-p','*_test.py']],
 [process.execPath,['scripts/run-framework.mjs','build']],
 [process.execPath,['tests/api-smoke.mjs']],
];
if(process.argv.includes('--ui'))commands.push(...['admin-ui','resident-bans-ui','loading-ui','full-day-ui','booking-cooldown-ui'].map(name=>[process.execPath,['tests/'+name+'.test.mjs']]));
for(const [command,args] of commands){console.log('\nCHECK',args.join(' '));const result=spawnSync(command,args,{stdio:'inherit',windowsHide:true,cwd:process.cwd()});if(result.status!==0){console.error(result.error?.message||'Check failed.');process.exit(result.status||1);}}
console.log('\nAll local checks passed.');
