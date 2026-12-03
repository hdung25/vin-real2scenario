const {chromium}=require(process.env.VIN_PLAYWRIGHT_MODULE || 'playwright');
const assert=require('assert');const fs=require('fs');const path=require('path');const out=path.resolve('artifacts/ui-review');fs.mkdirSync(out,{recursive:true});
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-webgl','--ignore-gpu-blocklist']});
 const page=await browser.newPage({viewport:{width:1500,height:940}});const errors=[],requests=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('response',r=>{if(r.status()>=400)errors.push(`${r.status()} ${r.url()}`);});page.on('request',r=>requests.push(r.url()));
 await page.goto(process.env.VIN_QA_URL||'http://127.0.0.1:8000');
 await page.waitForFunction(()=>typeof S!=='undefined'&&S.videos.length>0);
 assert.equal(await page.locator('#videoSelect option').count(),3);
 assert.equal(await page.locator('#videoSelect option[value="saigon_rush"]').count(),0);
 const report=[];
 for(const id of ['hanoi_street','hanoi_city','ring_road']) {
  await page.selectOption('#videoSelect',id);
  await page.waitForFunction(id=>S.meta?.id===id&&S.frames?.length>0&&video.readyState>=2,id);
  await page.evaluate(async()=>{video.pause();video.currentTime=19;});
  await page.waitForFunction(()=>!video.seeking && Math.abs(video.currentTime-19)<.2);
  await page.waitForTimeout(650);
  const focused=await page.evaluate(()=>({id:S.meta.id,time:video.currentTime,frame:S.cur,stats:World3D.getSyncStats(),render:World3D.getRenderStats(),speed:document.querySelector('#drvSpeed').textContent,expectedSpeed:Math.round(S.world3d.poses[S.cur][3])}));
  assert.strictEqual(Number(focused.speed),focused.expectedSpeed,'speed must match selected recorded pose');
  assert.equal(await page.evaluate(()=>World3D.getSignCount()),0);
  const comparison=await page.evaluate(()=>({telemetry:document.querySelector('.telemetry-panel'),videoWidth:document.querySelector('#w3PipCanvas').clientWidth,videoPixels:document.querySelector('#w3PipCanvas').width,icon:document.querySelector('link[rel="icon"]').getAttribute('href'),road:World3D.getRoadLayout()}));
  assert.equal(comparison.telemetry,null);assert(comparison.videoWidth>=450);assert(comparison.videoPixels>=640);assert(comparison.icon.includes('vinfast-logo.png'));
  if(id==='hanoi_street'){assert.equal(comparison.road.left,-1.6);assert(comparison.road.dividers.every(x=>x>0));}
  assert(focused.stats.shown<=18);assert(focused.render.calls>0);assert.strictEqual(focused.render.visibleAgents, focused.stats.shown);assert(focused.frame>=560&&focused.frame<=575);
  await page.locator('#focusLane').uncheck();await page.waitForTimeout(150);
  const all=await page.evaluate(()=>World3D.getSyncStats());assert(all.shown>=focused.stats.shown);
  await page.locator('#focusLane').check();await page.waitForTimeout(100);assert.strictEqual(await page.evaluate(()=>World3D.getRenderStats().visibleAgents),focused.stats.shown);
  for(const cam of ['atlas','orbit','cockpit','chase']){await page.click(`[data-cam="${cam}"]`);await page.waitForTimeout(80);}
  await page.screenshot({path:path.join(out,`qa-${id}.png`)});
  await page.click('[data-layout="cam2d"]');assert(await page.locator('#drvCam2d').isVisible());await page.click('#drvBack3d');
  await page.evaluate(()=>video.play());await page.waitForTimeout(700);assert(await page.evaluate(()=>video.currentTime>19.2));await page.evaluate(()=>video.pause());
  // Reverse seeking must reset stale tracks and keep the same clock.
  await page.evaluate(()=>video.currentTime=4);await page.waitForFunction(()=>!video.seeking&&S.cur>=115&&S.cur<=125);
  report.push({...focused,unfiltered:all.shown});
 }
 for(const view of ['engineer','library','model','pipeline','driver']){await page.goto((process.env.VIN_QA_URL||'http://127.0.0.1:8000')+'/#/'+view);await page.waitForTimeout(180);assert(await page.locator('#view-'+view).isVisible());}
 await page.goto((process.env.VIN_QA_URL||'http://127.0.0.1:8000')+'/#/driver/saigon_rush');
 await page.waitForFunction(()=>typeof S!=='undefined'&&S.frames&&S.meta?.id==='hanoi_street');
 assert(!page.url().includes('saigon_rush'),'old excluded-video bookmarks fall back to an active demo');
 await page.setViewportSize({width:390,height:844});await page.waitForTimeout(500);await page.screenshot({path:path.join(out,'qa-mobile.png')});
 const mobile=await page.evaluate(()=>{const r=document.querySelector('#w3Stage').getBoundingClientRect();return {width:r.width,height:r.height,overflow:document.documentElement.scrollWidth>innerWidth};});assert(mobile.height>400);assert(!mobile.overflow);
 assert(!requests.some(u=>/maplibre|arcgisonline|routes.js/.test(u)));assert.deepStrictEqual(errors,[]);
 console.log(JSON.stringify({pass:true,report,mobile,errors,mapRequests:0},null,2));fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({pass:true,report,mobile,errors},null,2));
 await browser.close();
})().catch(e=>{console.error(e);process.exit(1);});
