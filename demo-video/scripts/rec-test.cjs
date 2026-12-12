const {startRec,launch}=require('./rec-lib.cjs');
(async()=>{const {browser,page}=await launch();
 await page.goto('https://vin-real2scenario.vercel.app/#/driver');await page.waitForFunction(()=>typeof S!=='undefined'&&S.frames?.length>0&&video.readyState>=2,null,{timeout:60000,polling:250});
 await page.waitForTimeout(1500);
 const r=await startRec(page,process.argv[2]+'/frames');await page.evaluate(()=>video.play());await page.waitForTimeout(5000);
 console.log(await r.stop(process.argv[2]+'/test.mp4'));await browser.close();})();
