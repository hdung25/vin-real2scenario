// Record every web clip used by the demo video (1920x1080, CDP screencast -> 30 fps mp4).
// Usage: node scripts/record-all.cjs [clip ...]   (DEMO_LANG=en records the English UI into public/clips_en)
//   STATIC=http://localhost:8091 (deploy build, same as Vercel)  LIVE=http://localhost:8092 (backend: esmini check)
const path=require('path');
const {startRec,launch}=require('./rec-lib.cjs');
const STATIC=process.env.STATIC||'http://localhost:8091', LIVE=process.env.LIVE||'http://localhost:8092';
const LANG=process.env.DEMO_LANG==='en'?'en':'vi';
const OUT=path.resolve(__dirname,LANG==='en'?'../public/clips_en':'../public/clips'), TMP=process.env.TMP_FRAMES||path.resolve(__dirname,'../.frames');
require('fs').mkdirSync(OUT,{recursive:true});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function driver(page,base,id,t,cam){
  await page.goto(`${base}/?lang=${LANG}#/driver/${id}`);
  await page.waitForFunction(id=>typeof S!=='undefined'&&S.meta?.id===id&&S.frames?.length>0&&video.readyState>=2,id,{timeout:90000,polling:250});
  if(cam)await page.click(`[data-cam="${cam}"]`).catch(()=>{});
  await wait(2500);
  for(let k=0;k<8;k++){
    await page.evaluate(t=>{video.pause();video.currentTime=t;},t);
    await page.waitForFunction(()=>!video.seeking,null,{polling:100});await wait(900);
    if(Math.abs(await page.evaluate(()=>video.currentTime)-t)<.5)break;
  }
  await wait(1200);
}
// The hero prompt; both sentences describe the same scene (tests/scenario.test.cjs).
const PROMPT={vi:'Hai xe máy tạt đầu từ làn phải khi xe chủ chạy 40 km/h trên đường 3 làn, trời mưa',
  en:'Two motorbikes cut in from the right lane while the ego drives at 40 km/h on a three-lane road in the rain'};
const CLIPS={
  async brand(page,rec){await driver(page,STATIC,'ring_road',18,'chase');const r=await rec();await page.evaluate(()=>video.play());await wait(11500);return r;},
  async perception(page,rec){
    await page.goto(`${STATIC}/?lang=${LANG}#/engineer/hanoi_street`);
    await page.waitForFunction(()=>typeof S!=='undefined'&&S.frames?.length>0&&video.readyState>=2,null,{timeout:90000,polling:250});
    await page.evaluate(()=>{video.pause();video.currentTime=2;});await wait(1500);
    const r=await rec();await page.evaluate(()=>video.play());await wait(13500);return r;},
  async sim3d(page,rec){await driver(page,STATIC,'hanoi_city',19,'chase');const r=await rec();await page.evaluate(()=>video.play());
    await wait(4800);await page.click('[data-cam="atlas"]');await wait(4500);await page.click('[data-cam="orbit"]');await wait(4200);return r;},
  async scenario(page,rec){await page.goto(`${STATIC}/?lang=${LANG}#/scenario/hanoi_street`);await page.waitForSelector('[data-tab="compare"]',{timeout:60000});await wait(2500);
    const r=await rec();await wait(3200);await page.click('[data-tab="checks"]');await wait(4500);
    await page.mouse.move(960,700);await page.mouse.wheel(0,450);await wait(3000);await page.mouse.wheel(0,-450);await page.click('[data-tab="files"]');await wait(4300);return r;},
  async llm(page,rec){await page.goto(`${STATIC}/?lang=${LANG}#/scenario/hanoi_city`);await page.waitForSelector('[data-preset]',{timeout:60000});await wait(2500);
    await page.mouse.move(960,600);await page.mouse.wheel(0,260);await wait(800);
    const r=await rec();const presets=await page.$$('[data-preset]');
    for(const i of [1,2,3]){await wait(3600);await (await page.$$('[data-preset]'))[i].click();}
    await wait(2600);await page.click('.sc-more summary').catch(()=>{});await page.mouse.wheel(0,380);await wait(3200);return r;},
  async text2scn(page,rec){await page.goto(`${LIVE}/?lang=${LANG}#/nl-scenario`);await page.waitForSelector('#scPrompt',{timeout:60000});await wait(3500);
    await page.fill('#scPrompt','');await wait(300);
    const r=await rec();await wait(600);await page.click('#scPrompt');
    await page.keyboard.type(PROMPT[LANG],{delay:38});
    await wait(500);await page.click('#scBtnGenerate');await wait(9800);return r;},
  async export(page,rec){await page.goto(`${LIVE}/?lang=${LANG}#/nl-scenario`);await page.waitForSelector('#scPrompt',{timeout:60000});await wait(3500);
    const r=await rec();await wait(1200);const chips=await page.$$('[data-preset]');if(chips[1])await chips[1].click();await wait(3000);
    await page.click('#scBtnValidate');await wait(4200);await page.mouse.move(1400,700);await page.mouse.wheel(0,300);await wait(2600);return r;},
  async osc3d(page,rec){await page.goto(`${STATIC}/?lang=${LANG}#/osc3d`);await page.waitForSelector('.osc3d-sample-btn',{timeout:60000});await wait(4000);
    const r=await rec();await wait(600);const items=await page.$$('.osc3d-sample-btn');if(items[2])await items[2].click();await wait(6800);return r;},
};
(async()=>{
  const want=process.argv.slice(2).length?process.argv.slice(2):Object.keys(CLIPS);
  for(const name of want){
    const {browser,page}=await launch();
    try{
      let handle=null;const rec=async()=>(handle=await startRec(page,path.join(TMP,name)));
      await CLIPS[name](page,rec);
      const info=await handle.stop(path.join(OUT,`${name}.mp4`));console.log(name,JSON.stringify(info));
    }catch(e){console.log(name,'FAILED',e.message.split('\n')[0]);}
    await browser.close();
  }
})();
