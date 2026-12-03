/* Vin-Real2Scenario motion core. Shared by the web viewer and offline Rerun exporter. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.VinMotion = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';
  // Nominal W,H,L in metres. These are priors, never measured ground truth.
  const PRIORS = [[.55,1.72,.55],[.65,1.5,1.8],[1.84,1.48,4.65],[.68,1.5,1.95],[2.45,3.1,9],[2.4,3.2,6.8]];
  const clamp = (x,a,b) => Math.max(a, Math.min(b,x));
  const median = a => { const b=[...a].sort((x,y)=>x-y); return b.length ? b[Math.floor(b.length/2)] : 0; };
  const angleDelta = (a,b) => Math.atan2(Math.sin(b-a), Math.cos(b-a));
  // Longest detector dropout (seconds) bridged inside one track.
  const MAX_GAP_S = 1.2;
  // Gaussian smoothing scale (seconds) for distance-along-road and lateral offset.
  const SMOOTH_S = {station:.3, lateral:.45};
  // Focus zone in metres from the ego lane centre (+ = right): ego lane and the
  // lane to its right. Hysteresis: enter inside ZONE_IN, leave outside ZONE_OUT.
  const LANE_W = 3.5;
  const ZONE_IN = [-LANE_W/2, LANE_W*1.5], ZONE_OUT = [-LANE_W/2-.6, LANE_W*1.5+.7];
  function normalizeWorld(raw) {
    if (!raw || raw.coord_v === 2) return raw;
    return {...raw, coord_v:2,
      poses:raw.poses.map(p=>[-p[0],p[1],-p[2],p[3],-p[4],p[5],p[6]]),
      road:(raw.road||[]).map(p=>[-p[0],p[1],-p[2]]),
      splats:(raw.splats||[]).map(p=>[-p[0],p[1],p[2],...p.slice(3)]),
      landmarks:(raw.landmarks||[]).map(p=>[-p[0],...p.slice(1)])};
  }
  function roadPath(points) {
    const nodes=points.length>1?points:[[0,0,0],[0,80,0]];
    const s=[0];
    for(let i=1;i<nodes.length;i++)s.push(s[i-1]+Math.hypot(nodes[i][0]-nodes[i-1][0],nodes[i][1]-nodes[i-1][1]));
    return {nodes,s,length:s.at(-1)};
  }
  function roadAt(path, station) {
    const {nodes,s}=path;
    let i=0;
    if(station>=path.length)i=nodes.length-2;
    else {let hi=nodes.length-2;while(i<hi){const mid=Math.ceil((i+hi)/2);if(s[mid]<=station)i=mid;else hi=mid-1;}}
    const a=nodes[i],b=nodes[i+1],length=s[i+1]-s[i],t=length>1e-6?(station-s[i])/length:0;
    const yaw=length>1e-6?Math.atan2(b[0]-a[0],b[1]-a[1]):a[2];
    return {x:a[0]+(b[0]-a[0])*t,z:a[1]+(b[1]-a[1])*t,yaw,station};
  }
  function roadStation(path,x,z) {
    let station=0,best=Infinity;
    for(let i=0;i<path.nodes.length-1;i++) {
      const a=path.nodes[i],b=path.nodes[i+1],dx=b[0]-a[0],dz=b[1]-a[1],l2=dx*dx+dz*dz;
      const length=Math.sqrt(l2);
      const t=l2?clamp(((x-a[0])*dx+(z-a[1])*dz)/l2,i===0?-18/length:0,i===path.nodes.length-2?1+48/length:1):0;
      const error=(x-a[0]-dx*t)**2+(z-a[1]-dz*t)**2;
      if(error<best){best=error;station=path.s[i]+Math.sqrt(l2)*t;}
    }
    return station;
  }
  function laneOffset(d,frame,meta,depth,focal,vp) {
    const c=meta.corridor, y=d[6],center=(d[3]+d[5])/2;
    if(!c || y<c.ty+.015)return (center-vp)*meta.width/focal*depth;
    const t=clamp((y-c.ty)/(1-c.ty),0,1);
    const shift=(frame.ego?.[4]||0)*(1-t)**1.6;
    const left=c.tl+(c.bl-c.tl)*t+shift,right=c.tr+(c.br-c.tr)*t+shift;
    const half=Math.max(.035,(right-left)/2);
    let offset=(center-(left+right)/2)/half*1.75;
    if(d[12] && !d[14]) {
      // A lane-labelled vehicle must fit its footprint inside the lane. Use a
      // smooth bounded fit instead of snapping every object onto the centre.
      const limit=Math.max(.45,1.75-(PRIORS[d[1]]?.[0]||1.8)/2-.12);
      offset=limit*Math.tanh(offset/limit);
    }
    return clamp(offset,-24,24);
  }
  function build(frames, rawWorld, meta) {
    const world = normalizeWorld(rawWorld), fps=meta.fps || 30;
    const path=roadPath(world.road||[]);
    const stations=world.poses.map(p=>roadStation(path,p[0],p[1]));
    const focal = meta.width / (2*Math.tan(72*Math.PI/360));
    const vp = world.stats?.vp?.[0] ?? meta.trip_stats?.vp?.[0] ?? .5;
    const segments=[], active=new Map(), byFrame=Array.from({length:frames.length},()=>[]);
    frames.forEach((frame,fi)=>{
      const p=world.poses[Math.min(fi,world.poses.length-1)];
      for(const d of frame.d || []) {
        const [id,cls]=d, dist=d[7];
        if(id<0 || cls>5 || (cls===0 && d[9]) || !Number.isFinite(dist) || dist<=0 || !PRIORS[cls]) continue;
        const key=`${id}:${cls}`, prior=PRIORS[cls];
        // Detector distances already originate at the camera. Do not add an arbitrary ego-car length.
        const aspect=(d[5]-d[3])*meta.width/Math.max(1,(d[6]-d[4])*meta.height);
        const completeBox=d[3]>.015 && d[5]<.985 && d[6]<.985;
        const largeEnough=completeBox && (d[6]-d[4])*meta.height>=25 && (d[5]-d[3])*meta.width>=45;
        const sideWeight=cls===2 && largeEnough ? clamp((aspect-1.75)/.65,0,1) : 0;
        // Width-based monocular ranging underestimates a side-on car (its visible
        // width is closer to its length). Blend toward height ranging in that case.
        const heightDepth=focal*prior[1]/Math.max(8,(d[6]-d[4])*meta.height);
        const correctedDepth=dist*(1-sideWeight)+clamp(heightDepth,dist*.8,dist*2.5)*sideWeight;
        const lateral=laneOffset(d,frame,meta,correctedDepth,focal,vp);
        const depth=correctedDepth+(prior[2]*(1-sideWeight)+prior[0]*sideWeight)/2;
        const roadPose=roadAt(path,stations[fi]+depth);
        const x=roadPose.x-Math.cos(roadPose.yaw)*lateral;
        const z=roadPose.z+Math.sin(roadPose.yaw)*lateral;
        let seg=active.get(key), prev=seg?.samples.at(-1);
        const gap=prev ? fi-prev.fi : Infinity;
        // Detector dropouts of up to MAX_GAP_S are bridged: the car is still there in the video.
        if(!seg || gap>Math.round(fps*MAX_GAP_S)) {
          seg={key:`${key}:${segments.length}`,id,cls,samples:[],dimensions:[...prior]};segments.push(seg);active.set(key,seg);
        }
        seg.samples.push({fi,x,z,yaw:roadPose.yaw,egoYaw:p[2],roadYaw:roadPose.yaw,station:stations[fi]+depth,sideWeight,aspect,depth:correctedDepth,lateral,d});
      }
    });
    const merged=stitch(segments,fps);
    segments.length=0;segments.push(...merged);
    for(const seg of segments) {
      const rows=seg.samples, prior=PRIORS[seg.cls];
      const good=rows.filter(s=>s.d[2]>=.55 && s.d[3]>.015 && s.d[5]<.985 && s.d[6]<.985);
      const width=good.map(s=>(s.d[5]-s.d[3])*meta.width*s.d[7]/focal);
      const height=good.map(s=>(s.d[6]-s.d[4])*meta.height*s.d[7]/focal);
      const wr=width.length ? clamp(median(width)/prior[0],.8,1.2) : 1;
      const hr=height.length ? clamp(median(height)/prior[1],.8,1.2) : 1;
      seg.dimensions=[prior[0]*(.65+.35*wr),prior[1]*(.65+.35*hr),prior[2]*(.75+.25*wr)];
      // Smooth in road coordinates (distance along the road, lateral offset), not
      // in x/z: monocular range noise then cannot shake the car sideways, and the
      // shown distance and speed come from the same smoothed curve as the mesh.
      // Median pre-filter removes single-frame box spikes; a symmetric
      // local-linear fit keeps constant speed exact and adds no playback lag.
      const smoothed={};
      for(const [axis,sigma] of [['station',SMOOTH_S.station],['depth',SMOOTH_S.station],['lateral',SMOOTH_S.lateral]]) {
        const clean=rows.map((s,i)=>median(rows.slice(Math.max(0,i-4),i+5).map(v=>v[axis])));
        smoothed[axis]=localLinear(rows,clean,fps,sigma);
      }
      rows.forEach((r,i)=>{
        r.station=smoothed.station[i];r.depth=smoothed.depth[i];r.lateral=smoothed.lateral[i];
        const pose=roadAt(path,r.station);
        r.x=pose.x-Math.cos(pose.yaw)*r.lateral;r.z=pose.z+Math.sin(pose.yaw)*r.lateral;
        r.roadYaw=pose.yaw;r.yaw=pose.yaw;
      });
      // The road is a polyline: its heading steps at each vertex, which puts a
      // small kink in x/z for a car with a lateral offset. A light pass hides it.
      for(const axis of ['x','z']){const v=localLinear(rows,rows.map(r=>r[axis]),fps,.12);rows.forEach((r,i)=>r[axis]=v[i]);}
      const halfWindow=Math.max(2,Math.round(fps*.3));
      const medianWindow=(i,axis)=>median(rows.slice(Math.max(0,i-2),i+3).map(v=>v[axis]));
      for(let i=0;i<rows.length;i++) {
        const a=Math.max(0,i-halfWindow),b=Math.min(rows.length-1,i+halfWindow);
        const dt=(rows[b].fi-rows[a].fi)/fps;
        const vx=dt?(medianWindow(b,'x')-medianWindow(a,'x'))/dt:0;
        const vz=dt?(medianWindow(b,'z')-medianWindow(a,'z'))/dt:0;
        const yaw=rows[i].roadYaw;
        const lateralSpeed=-vx*Math.cos(yaw)+vz*Math.sin(yaw);
        const forwardSpeed=vx*Math.sin(yaw)+vz*Math.cos(yaw);
        const side=medianWindow(i,'sideWeight');
        // A rear-view box alone cannot determine a vehicle's true heading.
        // Only trust lateral kinematics when the side silhouette corroborates it.
        const imageDirection=(rows[b].d[3]+rows[b].d[5])-(rows[a].d[3]+rows[a].d[5]);
        const lateralVelocity=dt?(medianWindow(b,'lateral')-medianWindow(a,'lateral'))/dt:0;
        const direction=Math.abs(lateralVelocity)>.3?Math.sign(lateralVelocity):Math.sign(imageDirection)||1;
        const lateralDominant=Math.abs(lateralSpeed)>.8 && Math.abs(lateralSpeed)>Math.abs(forwardSpeed)*1.2;
        const sideYaw=yaw-direction*Math.PI/2;
        const velocityYaw=Math.atan2(vx,vz);
        const target=side>.65 && lateralDominant?sideYaw+angleDelta(sideYaw,velocityYaw)*.35:sideYaw;
        const confidence=side>.6?side:(side>.25 && lateralDominant?side*.65:0);
        rows[i].yaw=yaw+angleDelta(yaw,target)*confidence;
        rows[i].crossingConfidence=confidence;
        rows[i].vx=vx;rows[i].vz=vz;rows[i].lateralVelocity=lateralVelocity;rows[i].speed=Math.hypot(vx,vz);
      }
      // Smooth heading on the unit circle; never interpolate across identity gaps.
      const headings=rows.map((r,i)=>{
        const near=rows.slice(Math.max(0,i-3),i+4);
        return Math.atan2(near.reduce((n,v)=>n+Math.sin(v.yaw),0),near.reduce((n,v)=>n+Math.cos(v.yaw),0));
      });
      rows.forEach((r,i)=>r.yaw=headings[i]);
      for(let i=rows[0].fi;i<=rows.at(-1).fi;i++)byFrame[i].push(seg);
    }
    const scene={version:2, fps, segments, byFrame, world,path,stations};
    stabilizeVisibility(scene);
    return scene;
  }
  // Weighted local-linear regression over video time (Gaussian, sigma in seconds).
  function localLinear(rows,values,fps,sigma) {
    return values.map((_,i)=>{
      let sw=0,st=0,stt=0,sv=0,stv=0;
      const add=j=>{const t=(rows[j].fi-rows[i].fi)/fps,w=Math.exp(-.5*(t/sigma)**2);sw+=w;st+=w*t;stt+=w*t*t;sv+=w*values[j];stv+=w*t*values[j];};
      for(let j=i;j>=0 && rows[i].fi-rows[j].fi<=3*sigma*fps;j--)add(j);
      for(let j=i+1;j<rows.length && rows[j].fi-rows[i].fi<=3*sigma*fps;j++)add(j);
      const det=sw*stt-st*st;
      return Math.abs(det)>1e-9?(sv*stt-stv*st)/det:values[i];
    });
  }
  // The tracker sometimes gives the same car a new ID after an occlusion. Join a
  // track that starts shortly after another one ended at the predicted place,
  // so the car stays one continuous object instead of vanishing and reappearing.
  function stitch(segments,fps) {
    const family=c=>c===2||c===4||c===5?'vehicle':String(c);
    const ordered=[...segments].sort((a,b)=>a.samples[0].fi-b.samples[0].fi);
    const kept=[];
    for(const seg of ordered) {
      const first=seg.samples[0];
      let best=null,bestCost=Infinity;
      for(const prev of kept) {
        if(family(prev.cls)!==family(seg.cls))continue;
        const last=prev.samples.at(-1),gap=(first.fi-last.fi)/fps;
        if(gap<=0 || gap>MAX_GAP_S)continue;
        const tail=prev.samples.filter(s=>s.fi>=last.fi-fps*.6);
        const span=(tail.at(-1).fi-tail[0].fi)/fps;
        const rate=span>.1?(tail.at(-1).station-tail[0].station)/span:0;
        const predicted=last.station+clamp(rate,-40,40)*gap;
        const tolerance=2.5+.08*first.depth;
        const dStation=Math.abs(first.station-predicted),dLat=Math.abs(first.lateral-last.lateral);
        if(dStation>tolerance || dLat>1.2)continue;
        const cost=dStation/tolerance+dLat/1.2+gap;
        if(cost<bestCost){bestCost=cost;best=prev;}
      }
      if(best)best.samples.push(...seg.samples);
      else kept.push(seg);
    }
    return kept;
  }
  // Monotone Hermite slope (PCHIP): suppress overshoot at stops and abrupt changes.
  function tangent(rows,i,axis) {
    if(rows.length<2) return 0;
    const slope=(a,b)=>(rows[b][axis]-rows[a][axis])/(rows[b].fi-rows[a].fi);
    if(i===0)return slope(0,1);
    if(i===rows.length-1)return slope(i-1,i);
    const a=slope(i-1,i),b=slope(i,i+1);
    if(a*b<=0)return 0;
    const h0=rows[i].fi-rows[i-1].fi,h1=rows[i+1].fi-rows[i].fi;
    const w1=2*h1+h0,w2=h1+2*h0;
    return (w1+w2)/(w1/a+w2/b);
  }
  function sample(seg, frame) {
    const rows=seg.samples;
    if(frame<rows[0].fi || frame>rows.at(-1).fi+1)return null;
    let lo=0,hi=rows.length-1;
    while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(rows[mid].fi<=frame)lo=mid;else hi=mid-1;}
    const a=rows[lo],b=rows[Math.min(lo+1,rows.length-1)],h=b.fi-a.fi;
    const t=h?clamp((frame-a.fi)/h,0,1):0;
    const hermite=axis=>{
      if(!h)return a[axis];
      const v=(2*t**3-3*t*t+1)*a[axis]+(t**3-2*t*t+t)*h*tangent(rows,lo,axis)+(-2*t**3+3*t*t)*b[axis]+(t**3-t*t)*h*tangent(rows,Math.min(lo+1,rows.length-1),axis);
      return clamp(v,Math.min(a[axis],b[axis]),Math.max(a[axis],b[axis]));
    };
    const near=t<.5?a:b,lerp=k=>Number.isFinite(a[k])&&Number.isFinite(b[k])?a[k]+(b[k]-a[k])*t:near[k];
    return {key:seg.key,id:seg.id,cls:seg.cls,x:hermite('x'),z:hermite('z'),yaw:a.yaw+angleDelta(a.yaw,b.yaw)*t,dimensions:seg.dimensions,d:near.d,crossingConfidence:near.crossingConfidence||0,vx:lerp('vx')||0,vz:lerp('vz')||0,depth:lerp('depth'),lateral:lerp('lateral'),lateralVelocity:lerp('lateralVelocity'),speed:lerp('speed'),visibleDefault:near.visibleDefault};
  }
  function at(scene,frame) {
    const i=clamp(Math.floor(frame),0,scene.byFrame.length-1);
    const actors=scene.byFrame[i].map(s=>sample(s,frame)).filter(Boolean).sort((a,b)=>b.d[2]-a.d[2]);
    const kept=[];
    for(const actor of actors) {
      // Low-confidence ensemble boxes can enclose an already tracked motorcycle
      // and its rider. Keep the high-confidence track instead of drawing both.
      const duplicate=actor.d[2]<.55 && kept.some(other=>{
        if(other.cls!==actor.cls || other.d[2]<.7 || Math.abs(other.depth-actor.depth)>2)return false;
        const a=actor.d,b=other.d;
        const intersection=Math.max(0,Math.min(a[5],b[5])-Math.max(a[3],b[3]))*Math.max(0,Math.min(a[6],b[6])-Math.max(a[4],b[4]));
        const sa=(a[5]-a[3])*(a[6]-a[4]),sb=(b[5]-b[3])*(b[6]-b[4]);
        return intersection/Math.min(sa,sb)>.75 && intersection/(sa+sb-intersection)>.4;
      });
      if(!duplicate)kept.push(actor);
    }
    return kept;
  }
  function serialize(scene, videoId) {
    return {schema_version:2,video_id:videoId,fps:scene.fps,frame_count:scene.byFrame.length,
      label_status:'automatic_with_estimated_geometry',camera:{horizontal_fov_deg:72,calibrated:false},
      method:'2D labels -> per-track dimensions -> pose/heading -> monotone Hermite',
      projection:'road-frenet-dynamic-corridor',road_profile:scene.roadProfile||null,reviews:scene.reviews||[],segments:scene.segments};
  }
  function hydrate(labels, world) {
    const byFrame=Array.from({length:labels.frame_count},()=>[]);
    for(const seg of labels.segments)for(let i=seg.samples[0].fi;i<=seg.samples.at(-1).fi;i++)byFrame[i]?.push(seg);
    const normalized=normalizeWorld(world),path=roadPath(normalized.road||[]);
    return {version:2,fps:labels.fps,segments:labels.segments,byFrame,roadProfile:labels.road_profile,world:normalized,path,stations:normalized.poses.map(p=>roadStation(path,p[0],p[1]))};
  }
  function relevant(actor, pose) {
    if(typeof actor.visibleDefault==='boolean')return actor.visibleDefault;
    const dx=actor.x-pose[0],dz=actor.z-pose[1],yaw=pose[2];
    const lat=Number.isFinite(actor.lateral)?actor.lateral:-dx*Math.cos(yaw)+dz*Math.sin(yaw),forward=actor.depth??dx*Math.sin(yaw)+dz*Math.cos(yaw);
    const latV=actor.lateralVelocity??(-actor.vx*Math.cos(yaw)+actor.vz*Math.sin(yaw));
    const crossing=actor.crossingConfidence>.55 && actor.depth<45 && Math.abs(lat)<18;
    const lead=actor.d[12] && Math.abs(lat)<2.6;
    const conflict=(actor.d[14] || actor.d[8]>0) && Math.abs(lat)<5 && forward<28;
    const pedestrian=actor.cls===0 && Math.abs(lat)<4 && forward<25;
    const nearby=Math.abs(lat)<2.5 && forward<12;
    // A crossing actor remains relevant while traversing or approaching the ego corridor.
    const intersects=crossing && (Math.abs(lat)<4 || lat*latV<0 || actor.d[14]);
    return !!(forward>0 && (lead || conflict || pedestrian || nearby || intersects));
  }
  // Focus view: show only actors in the ego lane and the lane to its right.
  // Once a car is shown it stays shown while the video still sees it in that
  // zone; it leaves only when it clearly exits the zone or the track ends.
  function stabilizeVisibility(scene) {
    const fps=scene.fps;
    for(const seg of scene.segments) {
      const rows=seg.samples;
      let inside=false;
      const flags=rows.map(r=>{
        const lat=r.lateral,ahead=r.depth>-1 && r.depth<60,latV=r.lateralVelocity||0;
        // A car crossing toward the lane ahead (e.g. from a left junction) is
        // about to enter the focus zone, so show it before it arrives.
        const entering=(r.crossingConfidence||0)>.55 && r.depth<45 && ((lat<=ZONE_IN[0] && lat>-8 && latV>.3) || (lat>=ZONE_IN[1] && lat<ZONE_IN[1]+6 && latV<-.3));
        if(!ahead || !Number.isFinite(lat))inside=false;
        else if(inside)inside=entering || (lat>ZONE_OUT[0] && lat<ZONE_OUT[1]);
        else inside=entering || (lat>ZONE_IN[0] && lat<ZONE_IN[1]);
        return inside;
      });
      // Fill short drop-outs, then remove flashes too short to read.
      const runs=()=>{const out=[];for(let i=0;i<flags.length;){let e=i;while(e<flags.length&&flags[e]===flags[i])e++;out.push([i,e,flags[i]]);i=e;}return out;};
      for(const [s,e,on] of runs())if(!on && s>0 && e<flags.length && rows[e].fi-rows[s-1].fi<=fps*1.0)for(let j=s;j<e;j++)flags[j]=true;
      for(const [s,e,on] of runs())if(on && rows[e-1].fi-rows[s].fi<fps*.4)for(let j=s;j<e;j++)flags[j]=false;
      rows.forEach((r,i)=>r.visibleDefault=!!flags[i]);
    }
  }
  function applyReviews(scene, videoId, reviews) {
    const applied=[];
    for(const review of reviews || []) {
      if(review.video_id!==videoId)continue;
      let matched=0;
      for(const seg of scene.segments) {
        if(seg.id!==review.track_id)continue;
        if(review.dimensions_m)seg.dimensions=[...review.dimensions_m];
        for(const s of seg.samples) {
          if(s.fi<review.start_frame || s.fi>review.end_frame)continue;
          if(Number.isFinite(review.heading_relative_deg))s.yaw=(review.heading_reference==='road'?s.roadYaw:s.egoYaw)+review.heading_relative_deg*Math.PI/180;
          s.review=review.status;matched++;
        }
      }
      if(matched)applied.push({...review,matched_frames:matched});
    }
    scene.reviews=applied;
    return scene;
  }
  function roadLayout(profile) {
    const width=profile?.lane_width_m||3.5,count=profile?.lane_count||3,index=profile?.ego_lane_index??1;
    const left=-(index*width+(profile?.left_clearance_m||width/2));
    return {left,right:left+count*width,dividers:Array.from({length:count-1},(_,i)=>left+(i+1)*width),label:profile?.label||'Hành lang tham chiếu'};
  }
  function ribbon(scene,frame,length=20,halfWidth=.9,steps=44) {
    const fi=clamp(Math.floor(frame),0,scene.stations.length-1),phase=frame-fi;
    const station=scene.stations[fi]+(scene.stations[Math.min(fi+1,scene.stations.length-1)]-scene.stations[fi])*phase;
    const vertices=[];
    for(let i=0;i<=steps;i++) {
      const p=roadAt(scene.path,station+2.6+i/steps*length),w=halfWidth*(1-.08*i/steps);
      for(const offset of [-w,w])vertices.push([p.x-Math.cos(p.yaw)*offset,.055,p.z+Math.sin(p.yaw)*offset]);
    }
    return vertices;
  }
  function opening(profile,station,side) {
    return (profile?.junctions||[]).some(j=>j.sides.includes(side)&&Math.abs(station-j.station_m)<=j.width_m/2+.9);
  }
  function junctionGeometry(path,profile) {
    const layout=roadLayout(profile),result=[];
    for(const j of profile?.junctions||[])for(const side of j.sides) {
      const sign=side==='left'?-1:1,edge=side==='left'?layout.left:layout.right;
      const point=(u,offset)=>{const p=roadAt(path,j.station_m+u);return [p.x-Math.cos(p.yaw)*offset,p.z+Math.sin(p.yaw)*offset];};
      const boundaries=[];
      for(const direction of [-1,1]) {
        const line=[];
        for(let i=0;i<=10;i++){
          const t=i/10;
          const u=direction*(j.width_m/2+.9*(1-t)**2);
          const offset=edge+sign*.9*t*t;
          line.push(point(u,offset));
        }
        line.push(point(direction*j.width_m/2,edge+sign*j.length_m));boundaries.push(line);
      }
      result.push({id:j.id,side,station:j.station_m,width:j.width_m,footprint:[...boundaries[0],...boundaries[1].slice().reverse()],boundaries,
        centerline:[point(0,edge+sign*2),point(0,edge+sign*(j.length_m-2))]});
    }
    return result;
  }
  function roadLines(path,profile) {
    const layout=roadLayout(profile),lines=[];
    for(const [side,offset] of [['left',layout.left],...layout.dividers.map(x=>['divider',x]),['right',layout.right]]) {
      const strips=[];let strip=[];
      for(let s=-18;s<=path.length+48;s+=1) {
        const gap=side==='divider'?(opening(profile,s,'left')||opening(profile,s,'right')):opening(profile,s,side);
        if(gap){if(strip.length>1)strips.push(strip);strip=[];continue;}
        const p=roadAt(path,s);strip.push([p.x-Math.cos(p.yaw)*offset,.025,p.z+Math.sin(p.yaw)*offset]);
      }
      if(strip.length>1)strips.push(strip);lines.push({side,offset,strips});
    }
    return lines;
  }
  return {build,sample,at,normalizeWorld,PRIORS,angleDelta,serialize,hydrate,relevant,applyReviews,roadLayout,roadPath,roadAt,roadStation,ribbon,opening,junctionGeometry,roadLines};
});
