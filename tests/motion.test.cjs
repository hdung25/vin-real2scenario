const assert=require('assert/strict');
const fs=require('fs');
const path=require('path');
const m=require('../frontend/motion.js');
const root=path.resolve(__dirname,'..');
const profiles=JSON.parse(fs.readFileSync(path.join(root,'data/road-profiles.json'))).profiles;
const leftLane=m.roadLayout(profiles.hanoi_street);
assert.equal(leftLane.left,-1.6,'the demo ego lane must be next to the left curb');
assert(leftLane.dividers.every(x=>x>0),'all other same-direction lanes are to ego right');
const middleLane=m.roadLayout(profiles.ring_road);
assert(middleLane.dividers.every(x=>x<0)&&middleLane.barrier,'Ring Road 2: ego in the right lane, next to the motorbike barrier');
const poses=Array.from({length:70},()=>[0,0,0,0,0,0,100]);
const frames=poses.map((_,i)=>({d:[[7,2,.95,.15+i*.007,.55,.30+i*.007,.63,12,0,0,0,0,0,2,0]]}));
const scene=m.build(frames,{coord_v:2,poses,stats:{vp:[.5,.4]}},{fps:30,width:1280,height:720});
const actor=m.at(scene,35)[0];
assert(actor.crossingConfidence>.55,'a sufficiently large side silhouette corroborates crossing');
assert(Math.abs(m.angleDelta(0,actor.yaw))>Math.PI/3,'crossing car must not point along ego');
{const cal=scene.calibration,ground=cal.f*cal.h/(.63*720-cal.vh)+actor.dimensions[0]/2;
assert(Math.abs(actor.depth-ground)<ground*.2,`side-on ranging ${actor.depth} agrees with the calibrated ground-contact geometry ${ground}`);}
assert.deepEqual(m.at(scene,35.25),m.at(scene,35.25),'random access is deterministic');
assert.deepEqual(m.at(scene,35).map(a=>a.dimensions),m.at(scene,36).map(a=>a.dimensions),'track dimensions do not breathe');
for(let frame=0;frame<68;frame+=.25){const a=m.at(scene,frame)[0];assert(Number.isFinite(a.x)&&Number.isFinite(a.z));}
const middle=m.sample({key:'wrap',id:1,cls:2,dimensions:[1,1,1],samples:[{fi:0,x:0,z:0,yaw:179*Math.PI/180,d:[]},{fi:1,x:1,z:1,yaw:-179*Math.PI/180,d:[]}]},.5);
assert(Math.abs(Math.abs(middle.yaw)-Math.PI)<.001,'yaw takes the short arc across +/-pi');
const shortGap=m.build(frames.map((f,i)=>i>20&&i<35?{d:[]}:f),{coord_v:2,poses,stats:{vp:[.5,.4]}},{fps:30,width:1280,height:720});
assert.equal(m.at(shortGap,28).length,1,'a short detector dropout keeps the car on screen, like the video');
const gapFrames=frames.map((f,i)=>i>10&&i<57?{d:[]}:f);
const gap=m.build(gapFrames,{coord_v:2,poses,stats:{vp:[.5,.4]}},{fps:30,width:1280,height:720});
for(let f=0;f<68;f+=.5)assert(m.at(gap,f).length<=1,'a long gap never shows the same car twice');
assert.equal(new Set(gap.segments.map(sg=>sg.key)).size,2,'never hallucinate one trajectory across a long missing detection gap');
for(const f of [30,34,38]){const a=m.at(gap,f);assert(a.every(v=>v.synthetic&&v.alpha<.5),'mid-gap the car is faded out, not drawn as measured');}
for(const id of ['hanoi_street','hanoi_city','ring_road']) {
  const read=name=>JSON.parse(fs.readFileSync(path.join(root,'deploy/media',id,`${name}.json`)));
  const labels=read('scene_labels'), s=m.hydrate(labels,read('world3d'));
  assert.equal(labels.video_id,id);assert.equal(typeof labels.camera.calibrated,'boolean');
  assert.equal(labels.projection,'road-frenet-rts-v3');
  const raw=read('world3d');
  const nw=m.normalizeWorld(raw);
  if(raw.coord_v!==2)for(const index of [0,Math.floor(raw.road.length/2),raw.road.length-1])assert.equal(nw.road[index][0],-raw.road[index][0],'road and ego must use the same coordinate conversion');
  // Odometry-corrected labels re-anchor the scene to the corrected path.
  if(labels.odometry){assert(s.world.reframed,'corrected odometry re-anchors splats and poses');
    const p=s.world.poses[900],e=m.egoAt(s,900);assert(Math.hypot(p[0]-e.x,p[1]-e.z)<.5,'reframed poses follow the corrected ego');}
  const layout=m.roadLayout(s.roadProfile);
  for(let fi=0;fi<s.byFrame.length-2;fi+=45) {
    const points=m.ribbon(s,fi+.25,26,.9,44);
    for(let i=0;i<points.length;i+=2) {
      const x=(points[i][0]+points[i+1][0])/2,z=(points[i][2]+points[i+1][2])/2;
      const center=m.roadAt(s.path,m.roadStation(s.path,x,z));
      assert(Math.hypot(x-center.x,z-center.z)<.02,'ribbon centre stays on the actual road curve');
      for(const p of [points[i],points[i+1]]) {
        const projected=m.roadAt(s.path,m.roadStation(s.path,p[0],p[2]));
        const lateral=-(p[0]-projected.x)*Math.cos(projected.yaw)+(p[2]-projected.z)*Math.sin(projected.yaw);
        assert(lateral>layout.left+.15 && lateral<layout.right-.15,'ribbon edges remain on the road');
      }
    }
  }
  for(const seg of s.segments)for(const row of seg.samples){assert(Number.isFinite(row.yaw));assert(seg.dimensions.every(n=>n>0));}
  const sample=m.at(s,491);
  if(id==='hanoi_city') {
    const crossing=sample.find(a=>a.id===100);
    assert(crossing && Math.abs(m.angleDelta(s.world.poses[491][2],crossing.yaw))>Math.PI/3);
    assert(m.relevant(crossing,s.world.poses[491]),'keep a car approaching the ego path at the junction');
  }
  if(id==='hanoi_street') {
    const white=m.at(s,575).find(a=>a.id===273);
    const reviewRow=s.segments.find(a=>a.id===273).samples.find(r=>r.fi===575);
    assert(Math.abs(m.angleDelta(reviewRow.roadYaw,white.yaw)+Math.PI/2)<.02,'apply the reviewed side-on orientation');
    const leader=m.at(s,780).find(a=>a.id===1);
    const roadPose=m.roadAt(s.path,m.roadStation(s.path,leader.x,leader.z));
    const leaderOffset=-(leader.x-roadPose.x)*Math.cos(roadPose.yaw)+(leader.z-roadPose.z)*Math.sin(roadPose.yaw);
    // The lead car is ~2 m right of the camera axis in the video (road bends right); it must still overlap the ego lane.
    assert(leaderOffset-leader.dimensions[0]/2<layout.dividers[0] && leaderOffset+leader.dimensions[0]/2>layout.left && leaderOffset>layout.left,'frame 780 lead car stays (at least partly) in the ego lane');
    const sideCar=m.at(s,780).find(a=>a.id===367);
    assert(sideCar.lateral>layout.dividers[0],'cropped right-side SUV remains in its own lane');
    const junctions=m.junctionGeometry(s.path,s.roadProfile);
    assert.equal(junctions.length,1);assert.equal(junctions[0].side,'left');
    assert(m.opening(s.roadProfile,junctions[0].station,'left',s.path.origin),'main-road curb opens at the junction mouth');
    const right=[];
    for(let fi=240;fi<=390;fi++) {
      const a=m.at(s,fi).find(v=>v.id===3);assert(a,'retain the right-side SUV through the reviewed interval');
      const p=s.world.poses[fi],dx=a.x-p[0],dz=a.z-p[1];
      right.push([-dx*Math.cos(p[2])+dz*Math.sin(p[2]),dx*Math.sin(p[2])+dz*Math.cos(p[2])]);
      assert(Math.abs(m.angleDelta(p[2],a.yaw))<.2,'a cropped parallel SUV must not rotate as if crossing');
    }
    const discontinuity=right.slice(2).map((p,i)=>Math.hypot(p[0]-2*right[i+1][0]+right[i][0],p[1]-2*right[i+1][1]+right[i][1]));
    assert(Math.max(...discontinuity)<.04,'bound the frame-to-frame motion discontinuity of the right-side SUV');
  }
  // Test-report regressions (Bao-cao-kiem-thu, Dec 2026).
  for(let fi=0;fi<s.byFrame.length;fi+=3) {
    const actors=m.at(s,fi),ids=actors.map(a=>a.id);
    assert.equal(new Set(ids).size,ids.length,`${id}@${fi}: one 3D actor per tracker ID`);
    for(const a of actors) {
      if(a.cls===0)assert(!(a.speed>3.6),`${id}@${fi} #${a.id}: pedestrian speed is plausible`);
    }
  }
  // Sync with the dashcam: project every measured car box back into the video
  // with the stored camera and compare with the detector's 2D box.
  {
    const raw=read('scene_labels'); // hydrate() fills d forward in place; use the stored measurements only
    const cam=raw.camera,W=1280,H=720,f=W/(2*Math.tan(cam.horizontal_fov_deg*Math.PI/360));
    const u0=cam.vp[0]*W,vh=cam.vp[1]*H,h=cam.height_m,du=[],dv=[];
    for(const seg of raw.segments){
      if(seg.cls!==2)continue;
      const [Wd,,Ld]=seg.dimensions;
      for(const r of seg.samples){
        const d=r.d;if(!d||d[3]<.02||d[5]>.98||d[6]>.98)continue;
        const aspect=(d[5]-d[3])*W/((d[6]-d[4])*H);if(aspect<1||aspect>1.5)continue; // rear views
        const zc=r.station-raw.ego.station[r.fi]-m.CAM_FWD;if(zc<4||zc>45)continue;
        const yaw=r.yaw-(r.roadYaw??r.yaw),c=Math.cos(yaw),sn=Math.sin(yaw),x=r.lateral||0;
        const pts=[[1,1],[1,-1],[-1,-1],[-1,1]].map(([fz,fx])=>[x-fz*Ld/2*sn+fx*Wd/2*c,zc+fz*Ld/2*c+fx*Wd/2*sn]);
        const us=pts.map(([X,Z])=>u0+f*X/Z),vs=pts.map(([X,Z])=>vh+f*h/Z);
        du.push(Math.abs((Math.min(...us)+Math.max(...us))/2-(d[3]+d[5])/2*W));
        dv.push(Math.abs(Math.max(...vs)-d[6]*H));
      }
    }
    const med=a=>a.sort((p,q)=>p-q)[a.length>>1];
    assert(du.length>200,`${id}: enough measured cars to check reprojection`);
    assert(med(du)<10,`${id}: car boxes reproject onto the video within 10 px horizontally (median ${med(du).toFixed(1)})`);
    assert(med(dv)<12,`${id}: car ground contact reprojects within 12 px (median ${med(dv).toFixed(1)})`);
  }
  const at=(t,tid)=>m.at(s,Math.round(t*30)).find(a=>a.id===tid);
  if(id==='hanoi_city') {
    const a=at(55,415),b=at(55,544);
    assert(Math.abs(a.lateral-b.lateral)>=(a.dimensions[0]+b.dimensions[0])/2,'#415 and #544 do not overlap');
    assert(Math.abs(m.angleDelta(s.world.poses[900][2],at(30,255).yaw))>Math.PI/4,'side-on motorbike #255 is drawn crossing');
  }
  if(id==='ring_road')assert.equal(at(34,349).cls,3,'fast "pedestrian" #349 is relabelled as a motorbike');
  if(id==='hanoi_street')assert(at(19,273).visibleDefault,'crossing car #273 stays visible with the lane filter on');
  const roundtrip=m.hydrate(m.serialize(s,id),read('world3d'));
  assert.deepEqual(m.at(roundtrip,570.5),m.at(s,570.5),'persisted labels are the rendering source');
}
// Plausibility audit at 60 Hz, the way the viewer plays it (focus view).
{
  const {execFileSync}=require('child_process');
  const out=path.join(require('os').tmpdir(),`qa-motion-${process.pid}.json`);
  execFileSync(process.execPath,[path.join(root,'tools/qa-motion.cjs'),'--json',out],{stdio:'ignore'});
  const qa=JSON.parse(fs.readFileSync(out));fs.unlinkSync(out);
  assert.equal(qa.length,3);
  for(const r of qa){
    assert(r.overlapTime<.5,`${r.id}: vehicles overlap ${r.overlapTime}% of the time`);
    assert.equal(r.popIn,0,`${r.id}: no vehicle pops in close to the ego`);
    assert(r.popOut<=2,`${r.id}: ${r.popOut} vehicles vanish abruptly close to the ego`);
    assert(r.accelP99<20,`${r.id}: 60 Hz acceleration p99 ${r.accelP99} m/s^2 (jitter)`);
    assert.equal(r.pedFast,0,`${r.id}: no fast pedestrians`);
  }
}
console.log('Motion, crossing labels, review overrides, identity gaps and 3-video hydration passed.');
