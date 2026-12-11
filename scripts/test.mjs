import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'guanzhi-tests-'));
try{
 fs.mkdirSync(path.join(root,'.local'));
 fs.cpSync('tests/fixtures',path.join(root,'tests/fixtures'),{recursive:true});
 fs.writeFileSync(path.join(root,'.local/128api上游测试.env'),'UPSTREAM_128_BASE_URL=https://www.128api.com/v1\nUPSTREAM_128_API_KEY=unit-test-placeholder-not-a-real-key\n');
 const tests=fs.readdirSync('tests/unit').filter(x=>x.endsWith('.test.ts')).map(x=>'tests/unit/'+x);
 const result=spawnSync(process.execPath,['--import','tsx','--test',...tests],{stdio:'inherit',env:{...process.env,TVC_ROOT:root}});
 process.exitCode=result.status??1;
}finally{fs.rmSync(root,{recursive:true,force:true})}
