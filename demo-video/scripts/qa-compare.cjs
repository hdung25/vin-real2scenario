// Capture 3D (top view) + source video side by side at given timestamps for QA.
const {launch}=require('./rec-lib.cjs');
const [,, base, out, id, ...times]=process.argv;
(async()=>{const {browser,page}=await launch();
 await page.goto(`${base}/#/driver/${id}`);
 await page.waitForFunction(id=>typeof S!=='undefined'&&S.meta?.id===id&&S.frames?.length>0&&video.readyState>=2,id,{timeout:60000,polling:250});
 const cam=process.env.CAM||'atlas';
 await page.click(`[data-cam="${cam}"]`).catch(()=>{});
 for(const t of times){
  await page.evaluate(t=>{video.pause();video.currentTime=+t;},t);
  await page.waitForFunction(t=>!video.seeking&&Math.abs(video.currentTime-t)<.1,+t,{polling:100});
  await page.waitForTimeout(900);
  await page.screenshot({path:`${out}/${id}_${cam}_${t}.png`});
 }
 await browser.close();})();
