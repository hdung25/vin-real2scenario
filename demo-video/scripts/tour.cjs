const {chromium}=require('playwright');
const out=process.argv[2];
(async()=>{
 const b=await chromium.launch({channel:'chrome',headless:true,args:['--enable-webgl','--ignore-gpu-blocklist','--enable-gpu']});
 const p=await b.newPage({viewport:{width:1920,height:1080}});
 const base='https://vin-real2scenario.vercel.app/';
 for(const v of ['driver','engineer','rerun','scenario','osc3d','nl-scenario','library','model','pipeline']){
  await p.goto(base+'#/'+v);await p.waitForTimeout(v==='driver'?5000:3000);
  await p.screenshot({path:`${out}/${v}.png`});
  const t=await p.evaluate(v=>document.querySelector('#view-'+v)?.innerText||'',v);
  require('fs').writeFileSync(`${out}/${v}.txt`,t);
 }
 await b.close();
})();
