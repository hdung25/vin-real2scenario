// CDP screencast recorder: saves JPEG frames with timestamps, then builds a CFR 30fps mp4 with ffmpeg.
const fs=require('fs'),path=require('path'),{execFileSync}=require('child_process');
async function startRec(page,dir){
  fs.rmSync(dir,{recursive:true,force:true});fs.mkdirSync(dir,{recursive:true});
  const cdp=await page.context().newCDPSession(page);const frames=[];let n=0;
  cdp.on('Page.screencastFrame',async f=>{
    const file=path.join(dir,`f${String(n++).padStart(6,'0')}.jpg`);
    fs.writeFileSync(file,Buffer.from(f.data,'base64'));frames.push({file,t:f.metadata.timestamp});
    try{await cdp.send('Page.screencastFrameAck',{sessionId:f.sessionId});}catch{}
  });
  await cdp.send('Page.startScreencast',{format:'jpeg',quality:92,maxWidth:1920,maxHeight:1080,everyNthFrame:1});
  return {async stop(out){
    await cdp.send('Page.stopScreencast');await new Promise(r=>setTimeout(r,300));
    // concat demuxer with per-frame durations
    const lines=[];for(let i=0;i<frames.length;i++){const d=i<frames.length-1?frames[i+1].t-frames[i].t:1/30;
      lines.push(`file '${frames[i].file.replace(/\\/g,'/')}'`);lines.push(`duration ${Math.max(d,0.001).toFixed(4)}`);}
    lines.push(`file '${frames[frames.length-1].file.replace(/\\/g,'/')}'`);
    const list=path.join(dir,'list.txt');fs.writeFileSync(list,lines.join('\n'));
    execFileSync('ffmpeg',['-y','-loglevel','error','-f','concat','-safe','0','-i',list,'-vf','fps=30,scale=1920:1080:flags=lanczos,format=yuv420p','-c:v','libx264','-crf','16','-preset','medium',out]);
    const span=frames.length?frames[frames.length-1].t-frames[0].t:0;
    return {frames:frames.length,seconds:span,fps:frames.length/Math.max(span,0.001)};
  }};
}
async function launch(){
  const {chromium}=require('playwright');
  const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-webgl','--ignore-gpu-blocklist','--enable-gpu-rasterization','--use-angle=d3d11','--force-device-scale-factor=1']});
  const page=await browser.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:1});
  return {browser,page};
}
module.exports={startRec,launch};
