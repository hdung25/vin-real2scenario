/* Vin-Real2Scenario motion core v3. Shared by the web viewer, the offline label
 * exporter and the Rerun/OpenSCENARIO tools.
 *
 * Pipeline (all offline, the video is fully known):
 *  1. Self-calibrate the dash camera from the detections themselves: rear-view
 *     car widths grow linearly with image row below the horizon (Hoiem et al.,
 *     "Putting objects in perspective"), which gives horizon row and camera
 *     height; tracks that keep their lane radiate from the road vanishing point.
 *  2. Range every box without lag: inverse-variance fusion of ground contact,
 *     prior width and prior height (truncated / occluded cues are dropped).
 *  3. Track hygiene: one class per track, road-specific class rules (no
 *     pedestrians on an expressway bridge), rider/duplicate suppression,
 *     identity stitching, phantom removal.
 *  4. Forward Kalman filter + Rauch-Tung-Striebel backward smoother in road
 *     (Frenet) coordinates: constant-acceleration along the road, constant
 *     velocity across it, robust gating of box spikes. Positions, speeds and
 *     headings come from the same smoothed state, so motion is C1-continuous.
 *  5. Plausibility: road / barrier constraints, footprint separation (ego is an
 *     immovable obstacle), fade-in / fade-out with constant-velocity
 *     extrapolation instead of objects popping in and out.
 *  6. Playback samples the state with cubic Hermite interpolation using the
 *     smoothed velocities as tangents (no overshoot, no acceleration spikes).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.VinMotion = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';
  // Nominal W,H,L in metres. Priors, never measured ground truth.
  const PRIORS = [[.55,1.72,.55],[.65,1.5,1.8],[1.82,1.5,4.6],[.75,1.55,1.9],[2.5,3.1,10],[2.4,3.0,6.8]];
  const clamp = (x,a,b) => Math.max(a, Math.min(b,x));
  const median = a => { const b=[...a].sort((x,y)=>x-y); return b.length ? b[Math.floor(b.length/2)] : 0; };
  const angleDelta = (a,b) => Math.atan2(Math.sin(b-a), Math.cos(b-a));
  const HFOV_DEG = 72;
  const CAM_HEIGHT = 1.35;      // fallback only; normally calibrated
  const CAM_FWD = .4;           // windshield camera ahead of the ego centre (m)
  const EGO_DIM = [1.85,1.48,4.72];
  const MAX_GAP_S = 1.5;        // longest detector dropout bridged inside one track
  const LANE_W = 3.5;
  // Plausible sustained ground speed per class (m/s).
  const MAX_SPEED = [3, 12, 40, 25, 25, 28];
  // Process noise: jerk density along the road, acceleration density across it.
  const Q_LON = [2.5, 2.5, 1.5, 2.5, .7, .9];
  const Q_LAT = [.5, .25, .12, .3, .08, .08];
  const family = c => c===2||c===4||c===5 ? 'vehicle' : c===1||c===3 ? 'two-wheel' : String(c);

  /* ------------------------------------------------------------ road geometry */
  function normalizeWorld(raw) {
    if (!raw || raw.coord_v === 2) return raw;
    return {...raw, coord_v:2,
      poses:raw.poses.map(p=>[-p[0],p[1],-p[2],p[3],-p[4],p[5],p[6]]),
      road:(raw.road||[]).map(p=>[-p[0],p[1],-p[2]]),
      splats:(raw.splats||[]).map(p=>[-p[0],p[1],p[2],...p.slice(3)]),
      landmarks:(raw.landmarks||[]).map(p=>[-p[0],...p.slice(1)])};
  }
  // Node yaw is derived from neighbours so position and heading always agree.
  function roadPath(points) {
    const nodes=(points.length>1?points:[[0,0,0],[0,80,0]]).map(p=>[p[0],p[1],0]);
    const s=[0];
    for(let i=1;i<nodes.length;i++)s.push(s[i-1]+Math.hypot(nodes[i][0]-nodes[i-1][0],nodes[i][1]-nodes[i-1][1]));
    for(let i=0;i<nodes.length;i++){const a=nodes[Math.max(0,i-1)],b=nodes[Math.min(nodes.length-1,i+1)];nodes[i][2]=Math.atan2(b[0]-a[0],b[1]-a[1]);}
    return {nodes,s,length:s.at(-1)};
  }
  // Smooth, evenly spaced (1 m) path through the visual-odometry trajectory,
  // extended straight before and after so actors ahead/behind have a road.
  function smoothRoad(points) {
    if(!points || points.length<2) return roadPath([[0,-30],[0,0],[0,200]]);
    const raw=roadPath(points);
    const n=Math.max(2,Math.ceil(raw.length)),res=[];
    for(let i=0;i<=n;i++){const p=roadAt(raw,raw.length*i/n);res.push([p.x,p.z]);}
    const sigma=4,out=res.map((_,i)=>{let sx=0,sz=0,sw=0;for(let j=Math.max(0,i-12);j<=Math.min(res.length-1,i+12);j++){const w=Math.exp(-.5*((j-i)/sigma)**2);sx+=w*res[j][0];sz+=w*res[j][1];sw+=w;}return [sx/sw,sz/sw];});
    // Keep the end points exact so the ego start/end positions do not shift.
    out[0]=res[0];out[out.length-1]=res.at(-1);
    const dir=(a,b)=>{const l=Math.hypot(b[0]-a[0],b[1]-a[1])||1;return [(b[0]-a[0])/l,(b[1]-a[1])/l];};
    const d0=dir(out[0],out[Math.min(4,out.length-1)]),d1=dir(out[Math.max(0,out.length-5)],out.at(-1));
    const pre=[],post=[];
    for(let k=40;k>=2;k-=2)pre.push([out[0][0]-d0[0]*k,out[0][1]-d0[1]*k]);
    for(let k=2;k<=120;k+=2)post.push([out.at(-1)[0]+d1[0]*k,out.at(-1)[1]+d1[1]*k]);
    const path=roadPath([...pre,...out,...post]);
    path.origin=40; // station of the first VO pose on this path
    return path;
  }
  function segIndex(path,station){
    const {nodes,s}=path;
    if(station>=path.length)return nodes.length-2;
    let i=0,hi=nodes.length-2;
    while(i<hi){const mid=Math.ceil((i+hi)/2);if(s[mid]<=station)i=mid;else hi=mid-1;}
    return i;
  }
  function roadAt(path, station) {
    const {nodes,s}=path, i=segIndex(path,station);
    const a=nodes[i],b=nodes[i+1],length=s[i+1]-s[i],t=length>1e-6?(station-s[i])/length:0;
    const tc=clamp(t,0,1);
    const yaw=a[2]+angleDelta(a[2],b[2])*tc;
    return {x:a[0]+(b[0]-a[0])*t,z:a[1]+(b[1]-a[1])*t,yaw,station};
  }
  function roadStation(path,x,z) {
    let station=0,best=Infinity;
    for(let i=0;i<path.nodes.length-1;i++) {
      const a=path.nodes[i],b=path.nodes[i+1],dx=b[0]-a[0],dz=b[1]-a[1],l2=dx*dx+dz*dz;
      const length=Math.sqrt(l2);
      const t=l2?clamp(((x-a[0])*dx+(z-a[1])*dz)/l2,i===0?-18/length:0,i===path.nodes.length-2?1+48/length:1):0;
      const error=(x-a[0]-dx*t)**2+(z-a[1]-dz*t)**2;
      if(error<best){best=error;station=path.s[i]+length*t;}
    }
    return station;
  }
  // World point at (station, lateral); lateral is metres to the right of the path.
  function frenetToWorld(path,station,lateral){const p=roadAt(path,station);return {x:p.x-Math.cos(p.yaw)*lateral,z:p.z+Math.sin(p.yaw)*lateral,yaw:p.yaw};}

  // Signed Frenet coordinates of a world point (lateral: metres to the right).
  function roadFrenet(path,x,z){
    const station=roadStation(path,x,z),p=roadAt(path,station);
    return {station,lateral:-(x-p.x)*Math.cos(p.yaw)+(z-p.z)*Math.sin(p.yaw)};
  }
  // After the odometry correction the ego path is longer (or shorter) than the
  // visual-odometry one. Scene points (splats, landmarks, poses) keep their
  // place relative to the road: same lateral offset, station mapped through
  // the ego's old -> new station at the same instant.
  function reframeWorld(world,oldPath,map,newPath,stations,speed){
    if(!map||map.length<2)return world;
    const f=s=>{
      if(s<=map[0][0])return map[0][1]+(s-map[0][0]);
      if(s>=map.at(-1)[0]){const a=map.at(-2),b=map.at(-1),k=b[0]>a[0]?(b[1]-a[1])/(b[0]-a[0]):1;return b[1]+(s-b[0])*clamp(k,.5,4);}
      let lo=0,hi=map.length-1;while(hi-lo>1){const m=(lo+hi)>>1;if(map[m][0]<=s)lo=m;else hi=m;}
      const a=map[lo],b=map[hi],t=b[0]>a[0]?(s-a[0])/(b[0]-a[0]):0;return a[1]+(b[1]-a[1])*t;
    };
    const move=(x,z)=>{const q=roadFrenet(oldPath,x,z),w=frenetToWorld(newPath,f(q.station),q.lateral);return [w.x,w.z];};
    const out={...world};
    out.splats=(world.splats||[]).map(p=>{const [x,z]=move(p[0],p[2]);return [x,p[1],z,...p.slice(3)];});
    out.landmarks=(world.landmarks||[]).map(p=>{const [x,z]=move(p[0],p[2]??p[1]);return p.length>=3?[x,p[1],z,...p.slice(3)]:[x,z,...p.slice(2)];});
    out.poses=world.poses.map((p,i)=>{const st=stations[Math.min(i,stations.length-1)],w=roadAt(newPath,st);
      return [w.x,w.z,w.yaw,speed?+(speed[Math.min(i,speed.length-1)]*3.6).toFixed(1):p[3],...p.slice(4)];});
    out.road=newPath.nodes.map(n=>[n[0],n[1]]);
    out.reframed=true;
    return out;
  }

  /* ------------------------------------------------------------ road layout */
  // Lateral metres to the right of the ego path. The camera may sit off the
  // ego lane centre (camera.lateral_offset_m < 0 = camera left of centre).
  function roadLayout(profile) {
    const width=profile?.lane_width_m||3.5,count=profile?.lane_count||3,index=profile?.ego_lane_index??1;
    const shift=-(profile?.camera?.lateral_offset_m||0);
    const left=-(index*width+(profile?.left_clearance_m??width/2))+shift;
    const right=left+count*width;
    const out={left,right,width,count,index,shift,laneCenter:shift,
      dividers:Array.from({length:count-1},(_,i)=>left+(i+1)*width),label:profile?.label||'Hành lang tham chiếu'};
    const b=profile?.barrier;
    if(b) {
      const inner=right+(b.offset_m??.35),outer=inner+(b.width_m??.6);
      out.barrier={side:'right',inner,outer,height:b.height_m??1.0};
      if(profile.bike_lane)out.bikeLane={inner:outer,outer:outer+(profile.bike_lane.width_m??3.5),railing:profile.bike_lane.railing!==false};
    }
    out.noReverse=profile?.crossings===false||!!profile?.median_railing||!!profile?.divided;
    if(profile?.median_railing)out.medianRailing={offset:left-(profile.median_railing.offset_m??.3)};
    // Focus zone: ego lane and the lane on its right (the bike lane when ego
    // drives in the rightmost car lane next to a barrier).
    const egoL=shift-width/2,egoR=shift+width/2;
    const rightOuter=index<count-1?egoR+width:(out.bikeLane?out.bikeLane.outer:egoR+width);
    out.focus={inn:[egoL,rightOuter],out:[egoL-.6,rightOuter+.7]};
    return out;
  }

  // Profile features given by time ("the ego passes the junction at 24.5 s")
  // survive odometry changes; resolve them to path stations.
  function resolveProfile(profile,stations,path,fps){
    if(!profile)return profile;
    const o=path.origin||0,N=stations.length;
    const stAt=t=>stations[clamp(Math.round(t*fps),0,N-1)]-o;
    const p=JSON.parse(JSON.stringify(profile));
    for(const j of p.junctions||[])if(Number.isFinite(j.time_s))j.station_m=+(stAt(j.time_s)+(j.ahead_m||0)).toFixed(2);
    const r=p.roundabout;
    if(r){
      if(Number.isFinite(r.time_s))r.station_m=+(stAt(r.time_s)+(r.ahead_m||0)).toFixed(2);
      const Ri=r.island_radius_m??12,W=r.ring_width_m??8;
      r.lateral_m=r.lateral_m??-(Ri+W/2);
      const c=frenetToWorld(path,r.station_m+o,r.lateral_m);r.center=[+c.x.toFixed(3),+c.z.toFixed(3)];
      // Straight-road edges and lane lines stop where the ring takes over.
      (p.junctions||=[]).push({id:(r.id||'roundabout')+'-ring',station_m:r.station_m,sides:['left','right'],width_m:2*(Ri+W)*.85,length_m:0,roundabout:true});
    }
    return p;
  }
  // Ring geometry in road (Frenet) coordinates, valid near the roundabout.
  function ringOf(profile,path){
    const r=profile?.roundabout;if(!r||!Number.isFinite(r.station_m))return null;
    const Ri=r.island_radius_m??12,W=r.ring_width_m??8;
    return {s:r.station_m+(path.origin||0),l:r.lateral_m,Ri,Ro:Ri+W,W};
  }

  /* ------------------------------------------------------------ calibration */
  function irlsLine(xs,ys){
    // Robust y = a*x + b (Tukey biweight IRLS).
    let a=0,b=0,w=xs.map(()=>1);
    for(let it=0;it<10;it++){
      let sw=0,sx=0,sy=0,sxx=0,sxy=0;
      for(let i=0;i<xs.length;i++){const k=w[i];sw+=k;sx+=k*xs[i];sy+=k*ys[i];sxx+=k*xs[i]*xs[i];sxy+=k*xs[i]*ys[i];}
      const den=sw*sxx-sx*sx;if(Math.abs(den)<1e-9)break;
      a=(sw*sxy-sx*sy)/den;b=(sy-a*sx)/sw;
      const r=xs.map((x,i)=>ys[i]-(a*x+b)),s=median(r.map(Math.abs))*1.4826+1e-6;
      w=r.map(v=>{const u=v/(4.685*s);return Math.abs(u)<1?(1-u*u)**2:0;});
    }
    return {a,b};
  }
  function calibrateCamera(frames,meta,world,profile){
    const W=meta.width||1280,H=meta.height||720,f=W/(2*Math.tan(HFOV_DEG*Math.PI/360));
    const vp=world?.stats?.vp||meta.trip_stats?.vp||[.5,.56];
    const cal={f,W,H,u0:vp[0]*W,vh:vp[1]*H,h:CAM_HEIGHT,hood:(meta.calibration?.hood_y||.97)*H,source:{horizon:'processor',height:'default',vp_x:'processor'},samples:0};
    const xs=[],ys=[],tracks=new Map();
    frames.forEach(fr=>{for(const d of fr.d||[]){
      if(d[1]!==2||d[2]<.6)continue;
      const x1=d[3]*W,x2=d[5]*W,y1=d[4]*H,y2=d[6]*H,w=x2-x1,h=y2-y1;
      if(d[3]<.01||d[5]>.99||y2>cal.hood-4||w<24)continue;
      const asp=w/h;if(asp<1.0||asp>1.45)continue; // rear / front views only
      xs.push(y2);ys.push(w);
      if(d[0]>=0){if(!tracks.has(d[0]))tracks.set(d[0],[]);tracks.get(d[0]).push([y2,(x1+x2)/2]);}
    }});
    cal.samples=xs.length;
    if(xs.length>=120){
      const {a,b}=irlsLine(xs,ys),vh=-b/a,h=PRIORS[2][0]/a;
      if(a>0 && vh>H*.3 && vh<H*.85 && h>.9 && h<1.9){cal.vh=vh;cal.h=h;cal.source.horizon=cal.source.height='car-width-regression';}
    }
    // Vanishing point column: a car that keeps its lane moves on an image line
    // through the road vanishing point, u = u0 + k (v - vh).
    const u0s=[];
    for(const pts of tracks.values()){
      if(pts.length<20)continue;
      const vs=pts.map(p=>p[0]-cal.vh);if(Math.min(...vs)<6)continue;
      if(Math.max(...vs)-Math.min(...vs)<14)continue;
      const fit=irlsLine(vs,pts.map(p=>p[1]));
      u0s.push(fit.b);
    }
    if(u0s.length>=4){const u=median(u0s);if(u>W*.25&&u<W*.75){cal.u0=u;cal.source.vp_x='track-lines';}}
    cal.tracksForVp=u0s.length;
    const c=profile?.camera;
    if(c){
      if(Number.isFinite(c.vp_x)){cal.u0=c.vp_x*W;cal.source.vp_x='reviewed';}
      if(Number.isFinite(c.horizon)){cal.vh=c.horizon*H;cal.source.horizon='reviewed';}
      if(Number.isFinite(c.height_m)){cal.h=c.height_m;cal.source.height='reviewed';}
    }
    return cal;
  }

  /* ------------------------------------------------------------ measurement */
  // One box -> camera-frame range Z (to the visible face) and lateral X, with
  // standard deviations. Cues that a truncated / occluded box cannot support
  // are skipped instead of guessed.
  // Box geometry per raw class: width, visible height, height of the box
  // bottom and of its top above the road. A rider's box (person on a
  // motorbike) starts at the foot rest and ends at the helmet.
  const BOX=[
    {w:.5,h:1.68,bottom:0,top:1.7},{w:.6,h:1.6,bottom:0,top:1.65},{w:1.8,h:1.5,bottom:0,top:1.5},
    {w:.75,h:1.55,bottom:0,top:1.62},{w:2.5,h:3.1,bottom:0,top:3.1},{w:2.4,h:3.0,bottom:0,top:3.0}];
  const RIDER={w:.58,h:1.38,bottom:.32,top:1.7};
  function measure(d,cls,cal,prior,opts={}){
    const {W,H,f,u0,vh,h}=cal;
    const x1=d[3]*W,x2=d[5]*W,y1=d[4]*H,y2=d[6]*H,bw=Math.max(1,x2-x1),bh=Math.max(1,y2-y1);
    const tl=d[3]<.008,tr=d[5]>.992,tb=y2>Math.min(cal.hood-3,H*.985),tt=d[4]<.005;
    const aspect=bw/bh,raw=d[1];
    const g=raw===0&&(opts.rider||d[9])?RIDER:BOX[raw]||BOX[cls];
    const side=raw===2?clamp((aspect-1.75)/.65,0,1):(raw===1||raw===3)?clamp((aspect-.95)/.45,0,1):0;
    // Behind a barrier only the upper body shows: bottom and height mislead.
    const occluded=!!opts.occluded;
    let num=0,den=0;const cues={};
    const add=(name,z,rel)=>{if(!(z>0.8&&z<160))return;const s=Math.max(.25,z*rel);num+=z/(s*s);den+=1/(s*s);cues[name]=z;};
    const jitter=3+.004*H;
    if(!tb&&!occluded&&y2-vh>3&&h-g.bottom>.3)add('ground',f*(h-g.bottom)/(y2-vh),jitter/(y2-vh)+.04+(g.bottom?.06:0));
    if(!tt&&g.top-h>.3&&vh-y1>4)add('top',f*(g.top-h)/(vh-y1),jitter/(vh-y1)+.07);
    if(!tl&&!tr){
      const wPrior=side>.5?(prior[2]*.92):g.w;
      add('width',f*wPrior/bw,side>.5?.22:raw===0||raw===1||raw===3?.17:.11);
    }
    if(!tt&&!tb&&!occluded)add('height',f*g.h/bh,raw===0?.13:.14);
    let Z,sZ;
    if(den>0){Z=num/den;sZ=Math.sqrt(1/den);}
    else {Z=Number.isFinite(d[7])&&d[7]>0?d[7]:12;sZ=Z*.35;}
    // Box centre; a box cut by the image edge is re-centred with the prior width.
    let uc=(x1+x2)/2;
    const wpx=f*(side>.5?prior[2]:g.w)/Z;
    if(tl&&!tr)uc=x2-Math.max(bw,wpx)/2;
    else if(tr&&!tl)uc=x1+Math.max(bw,wpx)/2;
    const X=(uc-u0)*Z/f;
    const sX=Math.abs(X)*sZ/Z+(.004*W+(tl||tr?wpx*.25:0))*Z/f+.08;
    // Range to the object centre.
    const Zc=Z+(side*prior[0]+(1-side)*prior[2])/2;
    return {Z,Zc,sZ,X,sX,side,aspect,cues,trunc:tl||tr||tb,edge:d[3]<.03||d[5]>.97||y2>H*.965};
  }

  /* ------------------------------------------------------------ Kalman / RTS */
  const mmul=(A,B)=>A.map(r=>B[0].map((_,j)=>r.reduce((s,v,k)=>s+v*B[k][j],0)));
  const mT=A=>A[0].map((_,j)=>A.map(r=>r[j]));
  const madd=(A,B)=>A.map((r,i)=>r.map((v,j)=>v+B[i][j]));
  const msub=(A,B)=>A.map((r,i)=>r.map((v,j)=>v-B[i][j]));
  function minv(A){
    const n=A.length;
    if(n===2){const [a,b]=A[0],[c,d]=A[1],det=a*d-b*c||1e-12;return [[d/det,-b/det],[-c/det,a/det]];}
    const [a,b,c]=A[0],[d,e,f]=A[1],[g,h,i]=A[2];
    const A_=e*i-f*h,B_=-(d*i-f*g),C_=d*h-e*g,det=a*A_+b*B_+c*C_||1e-12;
    return [[A_/det,-(b*i-c*h)/det,(b*f-c*e)/det],[B_/det,(a*i-c*g)/det,-(a*f-c*d)/det],[C_/det,-(a*h-b*g)/det,(a*e-b*d)/det]];
  }
  // z: measurement per step (null = missing), r: measurement std per step.
  // order 3 = constant acceleration [p,v,a]; order 2 = constant velocity [p,v].
  function rtsSmooth(z,r,dt,q,order,init){
    const n=z.length;
    const F=order===3?[[1,dt,dt*dt/2],[0,1,dt],[0,0,1]]:[[1,dt],[0,1]];
    const Q=order===3?[[dt**5/20,dt**4/8,dt**3/6],[dt**4/8,dt**3/3,dt*dt/2],[dt**3/6,dt*dt/2,dt]].map(row=>row.map(v=>v*q))
      :[[dt**3/3,dt*dt/2],[dt*dt/2,dt]].map(row=>row.map(v=>v*q));
    const Ft=mT(F);
    let x=init.x.map(v=>[v]),P=init.P;
    const xp=[],Pp=[],xf=[],Pf=[];
    for(let k=0;k<n;k++){
      if(k>0){x=mmul(F,x);P=madd(mmul(mmul(F,P),Ft),Q);}
      xp.push(x);Pp.push(P);
      if(z[k]!==null&&Number.isFinite(z[k])){
        let R=r[k]*r[k];const S0=P[0][0]+R,innov=z[k]-x[0][0],m2=innov*innov/S0;
        // Robust gating: an outlier box gets its variance inflated, not trusted.
        if(m2>9)R*=m2/9;
        const S=P[0][0]+R,K=P.map(row=>row[0]/S);
        x=x.map((v,i)=>[v[0]+K[i]*innov]);
        P=P.map((row,i)=>row.map((v,j)=>v-K[i]*P[0][j]));
      }
      xf.push(x);Pf.push(P);
    }
    const xs=new Array(n),Ps=new Array(n);xs[n-1]=xf[n-1];Ps[n-1]=Pf[n-1];
    for(let k=n-2;k>=0;k--){
      const C=mmul(mmul(Pf[k],Ft),minv(Pp[k+1]));
      xs[k]=madd(xf[k],mmul(C,msub(xs[k+1],xp[k+1])));
      Ps[k]=madd(Pf[k],mmul(mmul(C,msub(Ps[k+1],Pp[k+1])),mT(C)));
    }
    return xs.map((v,k)=>({p:v[0][0],v:v[1][0],a:order===3?v[2][0]:0,var:Ps[k][0][0]}));
  }
  // Initial state from the first second of measurements. The slope of a
  // short noisy window is unreliable, so it is fused with a velocity prior
  // (traffic around the ego moves roughly with the ego).
  function initState(z,r,order,fps,vPrior=0,vPriorSd=8){
    const idx=[];for(let i=0;i<z.length&&idx.length<Math.max(8,fps);i++)if(z[i]!==null)idx.push(i);
    let p=z[idx[0]],v=vPrior,vVar=vPriorSd*vPriorSd;
    if(idx.length>=4){
      const ts=idx.map(i=>i/fps),fit=irlsLine(ts,idx.map(i=>z[i]));
      const mt=ts.reduce((a,b)=>a+b,0)/ts.length,sxx=ts.reduce((a,t)=>a+(t-mt)**2,0)||1e-6;
      const sr=median(idx.map(i=>r[i]));const slopeVar=sr*sr/sxx;
      const w1=1/slopeVar,w2=1/(vPriorSd*vPriorSd);
      v=(fit.a*w1+vPrior*w2)/(w1+w2);vVar=1/(w1+w2);p=fit.b;
    }
    const s0=r[idx[0]]||1;
    return order===3?{x:[p,v,0],P:[[s0*s0,0,0],[0,vVar,0],[0,0,4]]}:{x:[p,v],P:[[s0*s0,0],[0,Math.min(vVar,4)]]};
  }

  // Weighted isotonic (non-decreasing) regression, pool-adjacent-violators.
  function isotonic(y,w){
    const blocks=[];
    for(let i=0;i<y.length;i++){
      blocks.push({v:y[i],w:w[i],n:1});
      while(blocks.length>1&&blocks.at(-2).v>blocks.at(-1).v){
        const b=blocks.pop(),a=blocks.pop(),W=a.w+b.w;blocks.push({v:(a.v*a.w+b.v*b.w)/W,w:W,n:a.n+b.n});
      }
    }
    const out=[];for(const b of blocks)for(let k=0;k<b.n;k++)out.push(b.v);
    return out;
  }
  // Parked / waiting objects. A monocular box under-ranges far objects, so a
  // parked car seems to creep forward while the ego approaches it. Decide on
  // the near, accurate boxes: if they show no along-road motion while the ego
  // covers real distance, the object is still for its whole track and sits
  // where the near boxes put it. A car whose body is reviewed or seen
  // perpendicular to the road cannot move along it either ('along').
  function stationaryTest(seg,stations,fps,reviews,videoId){
    if(seg.cls===0||seg.onRing)return null;
    const rows=seg.rows.filter(r=>r.m&&!r.m.trunc&&r.d[2]>=.35);
    if(rows.length<fps)return null;
    const t=rows.map(r=>r.fi/fps),st=rows.map(r=>r.station),w=rows.map(r=>1/(r.sS*r.sS));
    const egoRun=stations[rows.at(-1).fi]-stations[rows[0].fi];
    const perp=(reviews||[]).some(v=>v.video_id===videoId&&Math.abs(Math.abs(v.heading_relative_deg??0)-90)<20&&(v.track_id===seg.id||(seg.joined||[]).includes(v.track_id))
      &&rows.filter(r=>r.fi>=v.start_frame&&r.fi<=v.end_frame).length>=rows.length*.5);
    const wfit=(xs,ys,ws)=>{let sw=0,sx=0,sy=0,sxx=0,sxy=0;for(let i=0;i<xs.length;i++){sw+=ws[i];sx+=ws[i]*xs[i];sy+=ws[i]*ys[i];sxx+=ws[i]*xs[i]*xs[i];sxy+=ws[i]*xs[i]*ys[i];}const den=sw*sxx-sx*sx;const b=den>1e-9?(sw*sxy-sx*sy)/den:0;return {a:(sy-b*sx)/sw,b,mean:sy/sw};};
    // Near half (by range) of the boxes, at least 1 s of them.
    const byZ=rows.map((r,i)=>[r.m.Z,i]).sort((a,b)=>a[0]-b[0]);
    const near=byZ.slice(0,Math.max(fps,Math.ceil(byZ.length/2))).map(p=>p[1]).sort((a,b)=>a-b);
    const fit=wfit(near.map(i=>t[i]),near.map(i=>st[i]),near.map(i=>w[i]));
    const span=t[near.at(-1)]-t[near[0]],nearRun=stations[rows[near.at(-1)].fi]-stations[rows[near[0]].fi];
    const robustMean=(idx,val,wt)=>{let m=0,sw=0;for(const i of idx){m+=wt[i]*val[i];sw+=wt[i];}m/=sw;
      const res=idx.map(i=>Math.abs(val[i]-m)),sc=median(res)*1.4826+.05;let num=0,den=0;
      idx.forEach((i,k)=>{const u=res[k]/(4*sc),b=Math.abs(u)<1?(1-u*u)**2:0;num+=b*wt[i]*val[i];den+=b*wt[i];});return den>0?num/den:m;};
    // Position from the closest, most accurate boxes.
    const closest=byZ.slice(0,Math.max(Math.round(fps/2),Math.ceil(byZ.length*.15))).map(p=>p[1]);
    if(perp)return {kind:'along',perp:true,station:robustMean(closest,st,w)};
    // Tolerance scales with the ego speed: the corrected odometry is good to
    // ~15%, and that error appears as apparent motion of a parked car.
    const all=wfit(t,st,w),b=Math.min(Math.abs(fit.b),Math.abs(all.b));
    const egoV=egoRun/Math.max(.1,t.at(-1)-t[0]);
    const thr=seg.cls===1||seg.cls===3?Math.max(.6,.12*egoV):Math.max(1,.2*egoV);
    if(span<1.2||egoRun<8||b>thr)return null;
    const lat=rows.map(r=>r.lateral),wl=rows.map(r=>1/(r.sL*r.sL));
    const nl=near.map(i=>lat[i]);const S=robustMean(closest,st,w);
    if(Math.max(...nl)-Math.min(...nl)>1.6)return {kind:'along',station:S};
    // Lateral where the fixed position reprojects onto the boxes (each box's
    // camera ray evaluated at the range the fixed station implies).
    const ray=rows.map(r=>{const z=S-stations[r.fi]-CAM_FWD-(r.m.Zc-r.m.Z);return z>1?r.m.X/r.m.Z*z:r.lateral;});
    return {kind:'full',station:S,lateral:robustMean(near,ray,wl)};
  }

  /* ------------------------------------------------------------ build */
  function majorityClass(rows){
    const votes=new Map();
    for(const r of rows){const c=r.d[1];const area=Math.sqrt(Math.max(1e-6,(r.d[5]-r.d[3])*(r.d[6]-r.d[4])));votes.set(c,(votes.get(c)||0)+(r.d[2]||.5)*(.3+area));}
    let best=rows[0].d[1],n=-1;for(const [c,v] of votes)if(v>n){n=v;best=c;}
    return best;
  }
  const boxIoU=(a,b)=>{
    const ix=Math.max(0,Math.min(a[5],b[5])-Math.max(a[3],b[3])),iy=Math.max(0,Math.min(a[6],b[6])-Math.max(a[4],b[4]));
    const i=ix*iy,u=(a[5]-a[3])*(a[6]-a[4])+(b[5]-b[3])*(b[6]-b[4])-i;return u>0?i/u:0;
  };
  const containment=(inner,outer)=>{
    const ix=Math.max(0,Math.min(inner[5],outer[5])-Math.max(inner[3],outer[3])),iy=Math.max(0,Math.min(inner[6],outer[6])-Math.max(inner[4],outer[4]));
    return ix*iy/Math.max(1e-9,(inner[5]-inner[3])*(inner[6]-inner[4]));
  };

  /* ------------------------------------------------------------ ego odometry */
  // The processor's ego speed comes from optical-flow magnitude and its scale
  // can be badly off (hanoi_city: ~3x too slow, so parked cars seemed to drive
  // towards the ego). The tracked objects themselves are a metric odometer:
  // on a one-way carriageway nothing drives backwards, so every car's closing
  // rate c = v_ego - v_car <= v_ego, and a parked car closes at exactly v_ego.
  // The robust upper envelope of closing rates is a lower bound on ego speed.
  function closingBound(frames,cal,layout,fps,profile){
    const N=frames.length,byId=new Map();
    frames.forEach((fr,fi)=>{for(const d of fr.d||[]){
      if(d[0]<0||d[1]<1||d[1]>5||d[2]<.4)continue; // pedestrians may walk towards the ego
      const m=measure(d,d[1],cal,PRIORS[d[1]],{rider:d[1]===1||d[1]===3});
      if(m.trunc||m.edge||m.side>.4||m.Z<4||m.Z>34||m.X<layout.left-.5||m.X>layout.right+.5)continue;
      if(!byId.has(d[0]))byId.set(d[0],[]);byId.get(d[0]).push([fi,m.Z]);
    }});
    const per=Array.from({length:N},()=>[]),H=Math.round(fps*.5);
    for(const pts of byId.values()){
      if(pts.length<fps)continue;
      for(let i=0;i<pts.length;i++){
        let j0=i,j1=i;while(j0>0&&pts[i][0]-pts[j0-1][0]<=H)j0--;while(j1<pts.length-1&&pts[j1+1][0]-pts[i][0]<=H)j1++;
        if(j1-j0<H)continue;
        const w=pts.slice(j0,j1+1),fit=irlsLine(w.map(p=>p[0]/fps),w.map(p=>p[1]));
        per[pts[i][0]].push(-fit.a);
      }
    }
    // Per frame: second largest closing rate (one fast outlier cannot set it);
    // a lone track counts at 85%. Then a 1 s running median.
    const lb=per.map(c=>{if(!c.length)return null;const s=[...c].sort((a,b)=>b-a);return s.length>1?s[1]:s[0]*.85;});
    return lb.map((_,i)=>{const w=[];for(let k=Math.max(0,i-H);k<=Math.min(N-1,i+H);k++)if(lb[k]!==null)w.push(lb[k]);return w.length>=H*.6?median(w):null;});
  }
  function egoOdometry(frames,world,path0,stations0,speed0,cal,layout,fps,profile){
    const N=frames.length;
    if(profile?.odometry===false)return null;
    const lb=closingBound(frames,cal,layout,fps,profile);
    const ratios=[];for(let i=0;i<N;i+=3)if(lb[i]!==null&&speed0[i]>.8)ratios.push(lb[i]/speed0[i]);
    // A systematic scale error shows up as most bounds exceeding the flow speed.
    // A ratio below 1 says nothing (a lower bound); a scale error shows up as
    // most informative windows exceeding the flow speed by a similar factor.
    let k=1;const hi=ratios.filter(r=>r>1.25);
    if(ratios.length>=fps*1.5/3&&hi.length>=ratios.length*.4)k=clamp(median(hi),1,4);
    const raised=lb.filter((v,i)=>v!==null&&v>k*speed0[i]+.5).length;
    if(k===1&&raised<fps)return null;
    const target=speed0.map((v,i)=>Math.max(k*v,lb[i]??0));
    // Speed is the smoothed quantity here (constant-velocity model on speed:
    // bounded acceleration, no jumps).
    const S=rtsSmooth(target,target.map(()=>.5),1/fps,6,2,{x:[target[0],0],P:[[1,0],[0,4]]});
    const speed=S.map(s=>Math.max(0,s.p));
    // New ego trajectory: the flow heading at each instant (tangent of the old
    // path), integrated with the corrected speed.
    const pts=[];let x=0,z=0;
    const p0=roadAt(path0,stations0[0]);x=p0.x;z=p0.z;pts.push([x,z]);
    let since=0;
    for(let i=1;i<N;i++){
      const yaw=roadAt(path0,stations0[i]).yaw,ds=speed[i]/fps;
      x+=Math.sin(yaw)*ds;z+=Math.cos(yaw)*ds;since+=ds;
      if(since>=.5){pts.push([x,z]);since=0;}
    }
    if(since>0)pts.push([x,z]);
    return {speed,points:pts,scale:k,raised};
  }

  function build(frames, rawWorld, meta, options={}) {
    let profile=options.profile||options.roadProfile||null;
    const world=normalizeWorld(rawWorld),fps=meta.fps||30,N=frames.length;
    let path=smoothRoad((world.road||[]).length>1?world.road:world.poses.map(p=>[p[0],p[1]]));
    const layout=roadLayout(profile);
    const cal=calibrateCamera(frames,meta,world,profile);
    // Ego: project VO poses on the smooth path and smooth the station.
    const poses=world.poses;
    let rawSt=Array.from({length:N},(_,i)=>{const p=poses[Math.min(i,poses.length-1)];return roadStation(path,p[0],p[1]);});
    let egoS=rtsSmooth(rawSt,rawSt.map(()=>.08),1/fps,3,3,{x:[rawSt[0],(poses[0]?.[3]||0)/3.6,0],P:[[.01,0,0],[0,4,0],[0,0,1]]});
    let stations=egoS.map(s=>s.p),egoSpeed=egoS.map(s=>Math.max(0,s.v));
    for(let i=1;i<N;i++)if(stations[i]<stations[i-1])stations[i]=stations[i-1];
    const odo=egoOdometry(frames,world,path,stations,egoSpeed,cal,layout,fps,profile);
    let odometry=null,sceneWorld=world;
    if(odo){
      const oldPath=path,oldSt=stations;
      path=smoothRoad(odo.points);
      // Stations from the integrated distance (monotone by construction).
      stations=new Array(N);stations[0]=roadStation(path,odo.points[0][0],odo.points[0][1]);
      for(let i=1;i<N;i++)stations[i]=stations[i-1]+odo.speed[i]/fps;
      egoSpeed=odo.speed;
      const map=[];for(let i=0;i<N;i+=Math.round(fps/2))if(!map.length||oldSt[i]>map.at(-1)[0]+.05)map.push([+oldSt[i].toFixed(2),+stations[i].toFixed(2)]);
      odometry={source:'closing-rate envelope of carriageway vehicles',flow_scale:+odo.scale.toFixed(3),raised_frames:odo.raised,map};
      sceneWorld=reframeWorld(world,oldPath,map,path,stations,egoSpeed);
    }
    // Junctions / roundabouts anchored to the moment the ego passes them are
    // resolved to stations once the odometry is final.
    profile=resolveProfile(profile,stations,path,fps);

    // 1) measurements grouped by tracker ID (split at long gaps)
    const raw=[],active=new Map(),maxGap=Math.round(fps*MAX_GAP_S);
    frames.forEach((frame,fi)=>{
      for(const d of frame.d||[]){
        const [id,cls]=d;
        if(id<0||cls>5||!PRIORS[cls])continue;
        let seg=active.get(id),last=seg?.rows.at(-1);
        if(!seg||fi-last.fi>maxGap){seg={id,rows:[]};raw.push(seg);active.set(id,seg);}
        if(last&&last.fi===fi){if(d[2]<=last.d[2])continue;seg.rows.pop();}
        seg.rows.push({fi,d});
      }
    });
    // 2) class per track (+ road rule) and rider / duplicate / phantom removal
    const noPeds=profile?.pedestrians===false;
    for(const seg of raw){
      seg.cls=majorityClass(seg.rows);
      seg.riderShare=seg.rows.filter(r=>r.d[9]).length/seg.rows.length;
      seg.conf=seg.rows.reduce((s,r)=>s+r.d[2],0)/seg.rows.length;
      seg.first=seg.rows[0].fi;seg.last=seg.rows.at(-1).fi;
      seg.byFi=new Map(seg.rows.map(r=>[r.fi,r]));
    }
    const dropped=new Set();
    const overlapStats=(a,b)=>{
      let n=0,iou=0,inA=0;
      const lo=Math.max(a.first,b.first),hi=Math.min(a.last,b.last);
      for(let fi=lo;fi<=hi;fi++){const ra=a.byFi.get(fi),rb=b.byFi.get(fi);if(!ra||!rb)continue;n++;iou+=boxIoU(ra.d,rb.d);inA+=containment(ra.d,rb.d)>.6?1:0;}
      return {n,iou:n?iou/n:0,inA:n?inA/n:0};
    };
    const byTime=[...raw].sort((a,b)=>a.first-b.first);
    for(let i=0;i<byTime.length;i++)for(let j=i+1;j<byTime.length;j++){
      const a=byTime[i],b=byTime[j];
      if(b.first>a.last)break;
      if(dropped.has(a)||dropped.has(b))continue;
      // A person box inside a two-wheeler box for most of the time is its rider.
      for(const [p,v] of [[a,b],[b,a]])if(p.cls===0&&(v.cls===1||v.cls===3)){
        const s=overlapStats(p,v);if(s.n>=5&&s.inA>.5){dropped.add(p);p.reason='rider';}
      }
      if(dropped.has(a)||dropped.has(b))continue;
      // Two IDs on the same object (car/bus double detections).
      if(family(a.cls)===family(b.cls)||(a.cls===0)===(b.cls===0)){
        const s=overlapStats(a,b);
        if(s.n>=6&&s.iou>.5){
          const score=t=>t.rows.length*t.conf;
          const [keep,lose]=score(a)>=score(b)?[a,b]:[b,a];
          for(const r of lose.rows)if(!keep.byFi.has(r.fi)){keep.rows.push(r);keep.byFi.set(r.fi,r);}
          keep.rows.sort((x,y)=>x.fi-y.fi);keep.first=keep.rows[0].fi;keep.last=keep.rows.at(-1).fi;
          dropped.add(lose);lose.reason='duplicate';
        }
      }
    }
    let segs=raw.filter(s=>!dropped.has(s));
    for(const seg of segs){
      if(seg.cls===0&&seg.riderShare>.4)seg.cls=3,seg.reclassified='rider';
      if(seg.cls===0&&noPeds)seg.cls=3,seg.reclassified='road-rule';
    }
    // 3) measurements in road coordinates
    const measureSeg=seg=>{
      const prior=PRIORS[seg.cls];
      const opts={rider:seg.cls===3||seg.cls===1,occluded:seg.occluded};
      for(const r of seg.rows){
        const m=measure(r.d,seg.cls,cal,prior,opts);
        r.m=m;
        // Camera axis follows the road at the ego (u0 is the road vanishing point).
        r.station=stations[r.fi]+CAM_FWD+m.Zc;
        r.lateral=m.X;
        r.sS=m.sZ+.15;r.sL=m.sX;
      }
    };
    segs.forEach(measureSeg);
    // 4) identity stitching: a track that starts where another one just ended
    const smoothSeg=seg=>{
      const n=seg.last-seg.first+1,zS=new Array(n).fill(null),zL=new Array(n).fill(null),rS=new Array(n).fill(1),rL=new Array(n).fill(1);
      for(const r of seg.rows){const k=r.fi-seg.first;zS[k]=r.station;zL[k]=r.lateral;rS[k]=r.sS;rL[k]=r.sL;}
      const S=rtsSmooth(zS,rS,1/fps,Q_LON[seg.cls],3,initState(zS,rS,3,fps,seg.cls===0?0:egoSpeed[seg.first]||0,seg.cls===0?1.5:7));
      const L=rtsSmooth(zL,rL,1/fps,Q_LAT[seg.cls],2,initState(zL,rL,2,fps));
      seg.track=S.map((s,k)=>({fi:seg.first+k,station:s.p,v:s.v,a:s.a,sVar:s.var,lateral:L[k].p,vl:L[k].v,lVar:L[k].var}));
    };
    segs.forEach(smoothSeg);
    {
      const ordered=[...segs].sort((a,b)=>a.first-b.first),kept=[];
      const returns=(prev,seg)=>segs.some(o=>o!==prev&&o!==seg&&o.id===prev.id&&o.first>prev.last&&o.first<=seg.last+maxGap);
      for(const seg of ordered){
        let best=null,bestCost=Infinity;
        for(const prev of kept){
          if(family(prev.cls)!==family(seg.cls))continue;
          const gap=(seg.first-prev.last)/fps;
          if(gap<=0||gap>MAX_GAP_S||returns(prev,seg))continue;
          const end=prev.track.at(-1),start=seg.track[0];
          const pS=end.station+clamp(end.v,-5,40)*gap,pL=end.lateral+clamp(end.vl,-2,2)*gap*.5;
          const tolS=2+.1*Math.max(5,start.station-stations[seg.first]),tolL=1.1;
          const dS=Math.abs(start.station-pS),dL=Math.abs(start.lateral-pL);
          if(dS>tolS||dL>tolL)continue;
          const cost=dS/tolS+dL/tolL+gap;
          if(cost<bestCost){bestCost=cost;best=prev;}
        }
        if(best){
          best.rows.push(...seg.rows);best.last=seg.last;(best.joined||=[]).push(seg.id);
          best.byFi=new Map(best.rows.map(r=>[r.fi,r]));
          const c=majorityClass(best.rows);
          if(c!==best.cls&&!(best.reclassified&&c===0)){best.cls=c;measureSeg(best);}
          smoothSeg(best);
        } else kept.push(seg);
      }
      segs=kept;
    }
    // Phantoms: very short or low-confidence flickers the viewer cannot read.
    segs=segs.filter(seg=>{
      const dur=(seg.last-seg.first+1)/fps,n=seg.rows.length;
      if(n<6)return false;
      if(dur<.5&&!(seg.conf>.6&&n>=10))return false;
      if(seg.conf<.38&&dur<2)return false;
      return true;
    });
    // 5) speed-based class check: a "pedestrian" at riding speed is a rider
    for(const seg of segs){
      if(seg.cls!==0)continue;
      const fast=seg.track.filter(r=>Math.hypot(r.v,r.vl)>MAX_SPEED[0]).length;
      if(fast>=fps&&fast>=seg.track.length*.5){seg.cls=3;seg.reclassified='speed';measureSeg(seg);smoothSeg(seg);}
    }
    // 6) per-track geometry: dimensions, side of barrier, road constraints, heading
    const segments=[];
    const ring=ringOf(profile,path);
    for(const seg of segs){
      const prior=PRIORS[seg.cls];
      const good=seg.rows.filter(r=>r.d[2]>=.5&&!r.m.trunc);
      const hr=good.length>=5?clamp(median(good.map(r=>(r.d[6]-r.d[4])*cal.H*r.m.Z/cal.f))/prior[1],.85,1.15):1;
      const dims=[prior[0],prior[1]*(.5+.5*hr),prior[2]];
      // Which side of a barrier / which part of the road (decided once per track).
      const latMed=median(seg.track.map(r=>r.lateral));
      const B=layout.barrier;
      let zone='road';
      // A track that sweeps across the road (junction traffic) is judged by
      // its whole path, not its median, and is never pinned to a lane.
      const lats=seg.track.map(r=>r.lateral).sort((a,b)=>a-b),p05=lats[Math.floor(lats.length*.05)],p95=lats[Math.floor(lats.length*.95)];
      const atJunction=!B&&seg.track.filter(r=>opening(profile,r.station,r.lateral<0?'left':'right',path.origin)).length>=seg.track.length*.3;
      const onRing=!!ring&&seg.track.filter(r=>Math.hypot(r.station-ring.s,r.lateral-ring.l)<ring.Ro+.5).length>=seg.track.length*.5;
      const sweeping=onRing||!B&&seg.track.length>=10&&((p95-p05>4&&p95>layout.left+1&&p05<layout.right-1)||(atJunction&&p95-p05>2.5));
      seg.onRing=onRing;seg.atJunction=atJunction;
      // Beyond the barrier: two-wheelers ride the motorbike lane; a vehicle
      // there (cargo tricycle, small truck) is in that lane or further out.
      if(B&&latMed>(B.inner+B.outer)/2&&(family(seg.cls)!=='vehicle'||latMed>B.outer+.4)){
        const outer=layout.bikeLane?layout.bikeLane.outer:B.outer+3.5;
        zone=family(seg.cls)==='vehicle'&&latMed>outer+.3?'off':'bike';
      }
      else if(!sweeping&&!atJunction&&(latMed<layout.left-(family(seg.cls)==='two-wheel'?1.2:2.2)||(!B&&latMed>layout.right+2.2)))zone='off';
      let lo,hi;
      if(sweeping){}
      else if(zone==='bike'){lo=B.outer+dims[0]/2+.15;hi=(layout.bikeLane?layout.bikeLane.outer:B.outer+3.5)-dims[0]/2-.1;}
      else if(zone==='road'){
        lo=layout.left+dims[0]/2+.1;hi=(B?B.inner:layout.right+.8)-dims[0]/2-.1;
        // At a side-road opening the object may stand in the side road.
        if(atJunction){if(latMed<0)lo=-Infinity;else hi=Infinity;}
      }
      if(zone==='bike'&&B.height>.5){seg.occluded=true;measureSeg(seg);}
      if(lo!==undefined&&lo<hi){
        // Constrain along the camera ray: the object keeps projecting onto its
        // box; only its range changes (MAP of range likelihood x lane prior).
        for(const r of seg.rows){
          const m=r.m,k=m.X/m.Z;
          let mu,sp;
          if(zone==='bike'){mu=(lo+hi)/2;sp=Math.max(.5,(hi-lo)/3);}
          else if(m.X<lo||m.X>hi){mu=clamp(m.X,lo,hi);sp=.35;}
          else continue;
          const iz=1/(m.sZ*m.sZ),ip=1/(sp*sp),Z2=clamp((m.Z*iz+mu*k*ip)/(iz+k*k*ip),m.Z*.45,m.Z*1.8);
          r.station=stations[r.fi]+CAM_FWD+Z2+(m.Zc-m.Z);r.lateral=k*Z2;
        }
        smoothSeg(seg);
      }
      // Divided carriageway: nothing in it drives backwards. Ranging noise on a
      // parked or queued car must not turn into "oncoming" motion: project the
      // station onto the closest non-decreasing sequence (weighted isotonic
      // regression; near, accurate boxes weigh most), then re-smooth.
      if(layout.noReverse&&zone!=='off'&&!sweeping){
        const w=seg.rows.map(r=>1/(r.sS*r.sS)),st=isotonic(seg.rows.map(r=>r.station),w);
        seg.rows.forEach((r,i)=>r.station=st[i]);smoothSeg(seg);
      }
      const rows=seg.track;
      // Hard limits: Hanoi cars often park half on the curb, so a road-zone
      // vehicle may overhang an unbarriered road edge by 40% of its width
      // (keeps it on its camera ray, i.e. in sync with the video).
      if(lo!==undefined&&lo<hi){
        const over=zone==='road'?dims[0]*.4:0,lo2=lo-over,hi2=B?hi:hi+over;
        for(const r of rows)r.lateral=clamp(r.lateral,lo2,hi2);
      }
      if(ring&&onRing)for(const r of rows){
        // Ring traffic stays out of the island.
        const ds=r.station-ring.s,dl=r.lateral-ring.l,rr=Math.hypot(ds,dl),min=ring.Ri+dims[0]/2+.4;
        if(rr<min&&rr>1e-3){r.station=ring.s+ds*min/rr;r.lateral=ring.l+dl*min/rr;}
      }
      const st=stationaryTest(seg,stations,fps,options.reviews,options.videoId);
      if(st){
        seg.stationary=st.kind;seg.perpendicular=!!st.perp;
        const meas=new Map(seg.rows.filter(q=>q.m).map(q=>[q.fi,q.m]));
        for(const r of rows){
          r.station=st.station;r.v=0;r.a=0;
          if(st.kind==='full'){r.lateral=st.lateral;r.vl=0;}
          // Along-road stationary: the range is fixed, the box keeps its ray.
          else if(!st.perp){const m=meas.get(r.fi);if(m){const z=st.station-stations[clamp(r.fi,0,N-1)]-CAM_FWD-(m.Zc-m.Z);if(z>1)r.lateral=m.X/m.Z*z;}}
        }
      }
      segments.push({key:`${seg.id}:${segments.length}`,id:seg.id,cls:seg.cls,dimensions:dims,zone,stationary:seg.stationary,perpendicular:seg.perpendicular||undefined,onRing:seg.onRing||undefined,
        reclassified:seg.reclassified,joined:seg.joined,conf:+seg.conf.toFixed(3),
        samples:rows.map(r=>({...r,m:undefined})),_rows:seg.rows,_seg:seg});
    }
    // 7) heading and crossing detection (none on a divided expressway)
    const noCross=profile?.crossings===false;
    for(const seg of segments){
      const rows=seg.samples,dmap=new Map(seg._rows.map(r=>[r.fi,r]));
      let lastD=seg._rows[0].d,lastM=seg._rows[0].m;
      for(const r of rows){const m=dmap.get(r.fi);if(m){lastD=m.d;lastM=m.m;r.measured=1;}r.d=lastD;r.sideWeight=lastM.side;r.edge=lastM.edge;}
      const sideMed=median(rows.map(r=>r.sideWeight));
      // A car queued in the ego's own corridor goes round the ring with the
      // ego: it keeps the ego's frame, only crossing ring traffic turns.
      const ringFollower=ring&&seg.onRing&&median(rows.map(r=>Math.abs(r.lateral-layout.laneCenter)))<2.6&&median(rows.map(r=>r.v))>.3&&median(rows.map(r=>Math.abs(r.vl)))<1;
      for(let i=0;i<rows.length;i++){
        const r=rows[i],rp=roadAt(path,r.station);r.roadYaw=rp.yaw;
        const speed=Math.hypot(r.v,r.vl);
        const side=median(rows.slice(Math.max(0,i-6),i+7).map(v=>v.sideWeight));
        const lateralDominant=Math.abs(r.vl)>.8&&Math.abs(r.vl)>Math.abs(r.v)*1.1;
        // Crossing: side silhouette in the image and lateral motion agree.
        let cross=0;
        if(seg.stationary==='full'&&!seg.perpendicular){r.yaw=rp.yaw;r.crossingConfidence=0;continue;}
        if(ring&&seg.onRing&&!ringFollower){
          // Counter-clockwise circulation (right-hand traffic), tangent to the
          // circle through the vehicle: no "oncoming" traffic on a ring.
          const ds=r.station-ring.s,dl=r.lateral-ring.l,rr=Math.hypot(ds,dl);
          if(rr<ring.Ro+4){r.yaw=rp.yaw+Math.atan2(ds,dl);r.crossingConfidence=0;continue;}
        }
        if(!noCross&&seg.zone!=='bike'){
          if(side>.6&&(lateralDominant||sideMed>.75))cross=side;
          else if(side>.3&&lateralDominant)cross=side*.65;
        }
        const dir=Math.abs(r.vl)>.3?Math.sign(r.vl):(Math.sign((r.d[3]+r.d[5])-1)||1);
        let yaw=rp.yaw;
        // A walker faces where they walk (crossing the street = sideways).
        if(seg.cls===0&&speed>.4)yaw=rp.yaw+Math.atan2(-r.vl,r.v);
        else if(cross>0)yaw=rp.yaw+(dir>0?-Math.PI/2:Math.PI/2)*cross;
        else if(speed>1.5){
          // Heading follows the velocity; vehicles do not slide sideways.
          const slip=clamp(Math.atan2(-r.vl,Math.max(Math.abs(r.v),3)),-.3,.3);
          const reverse=r.v<-1.5&&!noCross&&seg.zone!=='bike'&&!(layout.noReverse&&seg.zone==='road');
          yaw=(reverse?rp.yaw+Math.PI:rp.yaw)+slip*clamp((speed-1.5)/2,0,1);
        }
        r.yaw=yaw;r.crossingConfidence=cross;
      }
      const hs=rows.map((r,i)=>{const near=rows.slice(Math.max(0,i-5),i+6);return Math.atan2(near.reduce((n,v)=>n+Math.sin(v.yaw),0),near.reduce((n,v)=>n+Math.cos(v.yaw),0));});
      rows.forEach((r,i)=>r.yaw=hs[i]);
    }
    let appliedReviews=[];
    if(options.reviews&&options.videoId){
      for(const seg of segments)for(const r of seg.samples){r.egoYaw=r.roadYaw;}
      const tmp={segments};applyReviews(tmp,options.videoId,options.reviews);appliedReviews=tmp.reviews;
    }
    // 8) fade in / out with constant-velocity extrapolation (no popping)
    extendTracks(segments,stations,fps,N,layout);
    // 9) footprint separation (ego is fixed), then a final kinematic polish:
    // a light RTS pass over the separated positions bounds acceleration and
    // jerk while staying within a few centimetres of the constrained path.
    for(let round=0;round<3;round++){
      segments.finalPass=round===2;
      separateFootprints(segments,stations,fps,layout);
      if(round===2){trimSynthetic(segments,stations,fps);break;} // final: nothing may undo it
      const sd=[.12,.07][round];
      for(const seg of segments){
        const R=seg.samples;if(R.length<3||seg.stationary==='full')continue;
        let st=R.map(r=>r.station);const la=R.map(r=>r.lateral);
        // Separation pushes must not reintroduce reversing on a divided road.
        const forwardOnly=layout.noReverse&&seg.zone==='road'&&seg.cls!==0&&!seg.onRing&&!seg.perpendicular&&!R.some(r=>(r.crossingConfidence||0)>.55);
        if(forwardOnly)st=isotonic(st,st.map(()=>1));
        const S=rtsSmooth(st,st.map(()=>sd),1/fps,Q_LON[seg.cls]*.6,3,{x:[st[0],R[0].v||0,0],P:[[.02,0,0],[0,4,0],[0,0,4]]});
        const Lp=rtsSmooth(la,la.map(()=>sd/2),1/fps,Q_LAT[seg.cls],2,{x:[la[0],R[0].vl||0],P:[[.01,0],[0,1]]});
        if(forwardOnly)for(let i=1;i<S.length;i++){S[i].p=Math.max(S[i].p,S[i-1].p);S[i].v=Math.max(0,S[i].v);}
        R.forEach((r,i)=>{if(seg.stationary!=='along'){r.station=S[i].p;r.v=S[i].v;}r.lateral=Lp[i].p;r.vl=Lp[i].v;});
      }
    }
    for(const seg of segments){
      const cap=MAX_SPEED[seg.cls]??30;
      for(const r of seg.samples){
        const w=frenetToWorld(path,r.station,r.lateral);
        r.x=w.x;r.z=w.z;r.roadYaw=w.yaw;
        r.depth=r.station-stations[Math.min(N-1,Math.max(0,r.fi))]-CAM_FWD;
        r.speed=Math.min(cap,Math.hypot(r.v,r.vl));
        r.vx=r.v*Math.sin(w.yaw)-r.vl*Math.cos(w.yaw);r.vz=r.v*Math.cos(w.yaw)+r.vl*Math.sin(w.yaw);
        r.lateralVelocity=r.vl;
        r.egoYaw=w.yaw;
        if(r.alpha===undefined)r.alpha=1;
      }
      delete seg._rows;delete seg._seg;
    }
    const byFrame=Array.from({length:N},()=>[]);
    for(const seg of segments)for(let i=Math.max(0,seg.samples[0].fi);i<=Math.min(N-1,seg.samples.at(-1).fi);i++)byFrame[i].push(seg);
    const scene={version:3,fps,segments,byFrame,world:sceneWorld,path,stations,egoSpeed,calibration:cal,roadProfile:profile,layout,reviews:appliedReviews,odometry};
    stabilizeVisibility(scene);
    return scene;
  }

  // Before a track's first and after its last detection the object is still
  // physically there; the detector just did not see it (occlusion, distance,
  // image edge). Extrapolate at constant velocity and fade, so nothing pops.
  function extendTracks(segments,stations,fps,N,layout){
    const PRE=Math.round(fps*2.0),POST=Math.round(fps*1.5),FADE=Math.round(fps*.5);
    const occupied=(fi,station,lateral,dims,self)=>{
      const es=stations[clamp(fi,0,N-1)];
      // A parked / waiting object does not vanish because the ego comes close:
      // the separation step gives it a constant clearance instead.
      if(self.zone==='road'&&!self.stationary&&Math.abs(station-es)<(dims[2]+EGO_DIM[2])/2+.3&&Math.abs(lateral)<(dims[0]+EGO_DIM[0])/2+.15)return true;
      for(const o of segments){
        if(o===self||o.cls===0||o.zone!==self.zone)continue;
        const k=fi-o.samples[0].fi;if(k<0||k>=o.samples.length)continue;
        const r=o.samples[k];
        if(Math.abs(station-r.station)<(dims[2]+o.dimensions[2])/2+.2&&Math.abs(lateral-r.lateral)<(dims[0]+o.dimensions[0])/2+.1)return true;
      }
      return false;
    };
    // Two segments of one tracker ID split by a long gap must not overlap in
    // time once extended: each side may use half of the gap.
    // Stitched segments carry the IDs they absorbed, so compare ID sets.
    const limitPre=new Map(),limitPost=new Map();
    const idSet=new Map(segments.map(g=>[g,new Set([g.id,...(g.joined||[])])]));
    for(const a of segments)for(const b of segments){
      if(a===b||![...idSet.get(a)].some(x=>idSet.get(b).has(x)))continue;
      const gap=b.samples[0].fi-a.samples.at(-1).fi;
      if(gap>0){const half=Math.floor((gap-1)/2);limitPost.set(a,Math.min(limitPost.get(a)??Infinity,half));limitPre.set(b,Math.min(limitPre.get(b)??Infinity,gap-1-half));}
    }
    const noReverse=layout.noReverse;
    for(const seg of segments){
      const rows=seg.samples,dims=seg.dimensions,cap=MAX_SPEED[seg.cls]??30;
      // Extrapolate with a robust velocity, never reversing on a one-way road.
      const robust=(rs)=>{const v=clamp(median(rs.map(r=>r.v)),noReverse&&seg.zone!=='off'?-.5:-cap,cap),vl=clamp(median(rs.map(r=>r.vl)),-1.5,1.5);return {v,vl};};
      let f0=robust(rows.slice(0,Math.min(rows.length,Math.round(fps*.8)))),l0=robust(rows.slice(-Math.min(rows.length,Math.round(fps*.8))));
      const still=!!seg.stationary;
      if(still){f0={v:0,vl:seg.stationary==='full'?0:f0.vl};l0={v:0,vl:seg.stationary==='full'?0:l0.vl};}
      const first={...rows[0],...f0},last={...rows.at(-1),...l0};
      const pre=[];
      const PREs=Math.min(still?PRE*4:PRE,limitPre.get(seg)??Infinity),POSTs=Math.min(still?POST*2:POST,limitPost.get(seg)??Infinity);
      for(let k=1;k<=PREs&&first.fi-k>=0;k++){
        const t=k/fps,station=first.station-first.v*t,lateral=first.lateral-first.vl*t*Math.max(0,1-t);
        const depth=station-stations[first.fi-k]-CAM_FWD;
        if(depth>75||depth<-30||occupied(first.fi-k,station,lateral,dims,seg))break;
        pre.unshift({...first,fi:first.fi-k,station,lateral,a:0,vl:first.vl*Math.max(0,1-t),measured:0,synthetic:1});
      }
      const post=[];
      for(let k=1;k<=POSTs&&last.fi+k<N;k++){
        const t=k/fps,station=last.station+last.v*t,lateral=last.lateral+last.vl*t*Math.max(0,1-t);
        const depth=station-stations[last.fi+k]-CAM_FWD;
        if(depth>75||depth<-30||occupied(last.fi+k,station,lateral,dims,seg))break;
        post.push({...last,fi:last.fi+k,station,lateral,a:0,vl:last.vl*Math.max(0,1-t),measured:0,synthetic:1});
      }
      // Objects that enter at the image edge were beside / behind the ego: show
      // them fully; others fade in over the extrapolated part.
      const all=[...pre,...rows,...post];
      const nPre=pre.length,nPost=post.length;
      all.forEach((r,i)=>{
        let a=1;
        if(i<nPre)a=nPre?Math.min(1,(i+1)/Math.max(1,Math.min(nPre,FADE))):1;
        if(nPre<FADE&&i<FADE&&!first.edge&&first.fi>0)a=Math.min(a,(i+1)/FADE);
        const j=all.length-1-i;
        if(j<nPost)a=Math.min(a,(j+1)/Math.max(1,Math.min(nPost,FADE)));
        if(nPost<FADE&&j<FADE&&!last.edge&&last.fi<N-1)a=Math.min(a,(j+1)/FADE);
        r.alpha=+a.toFixed(3);
      });
      seg.samples=all;
    }
  }

  // Extrapolated (unseen) rows must never collide with anything: cut an
  // extension at its first conflict, counted from the measured part outward,
  // and re-apply the fade on what is left.
  function trimSynthetic(segments,stations,fps){
    const N=stations.length,FADE=Math.round(fps*.5);
    const byFi=new Map();
    for(const s of segments)s.samples.forEach((r,k)=>{if(!byFi.has(r.fi))byFi.set(r.fi,[]);byFi.get(r.fi).push([s,r]);});
    const ext=(s,r)=>{const psi=angleDelta(r.roadYaw??r.yaw,r.yaw),c=Math.abs(Math.cos(psi)),q=Math.abs(Math.sin(psi));const [w,,l]=s.dimensions;return [l*c+w*q,l*q+w*c];};
    const hits=(seg,r)=>{
      const e=ext(seg,r),es=stations[clamp(r.fi,0,N-1)];
      if(seg.zone==='road'&&Math.abs(r.station-es)<(e[0]+EGO_DIM[2])/2+.2&&Math.abs(r.lateral)<(e[1]+EGO_DIM[0])/2+.05)return true;
      for(const [o,q] of byFi.get(r.fi)||[]){
        if(o===seg||o.zone!==seg.zone||o.cut?.has(q))continue;
        const f=ext(o,q);
        if(Math.abs(r.station-q.station)<(e[0]+f[0])/2+.05&&Math.abs(r.lateral-q.lateral)<(e[1]+f[1])/2+.02)return true;
      }
      return false;
    };
    for(const seg of segments){
      const R=seg.samples;seg.cut=new Set();
      const m0=R.findIndex(r=>!r.synthetic),m1=R.length-1-[...R].reverse().findIndex(r=>!r.synthetic);
      if(m0<0)continue;
      let a=0,b=R.length-1;
      for(let k=m0-1;k>=0;k--)if(hits(seg,R[k])){a=k+1;break;}
      for(let k=m1+1;k<R.length;k++)if(hits(seg,R[k])){b=k-1;break;}
      for(let k=0;k<a;k++)seg.cut.add(R[k]);
      for(let k=b+1;k<R.length;k++)seg.cut.add(R[k]);
      if(a===0&&b===R.length-1){delete seg.cut;continue;}
      seg.samples=R.slice(a,b+1);
      const S=seg.samples,n0=m0-a,n1=b-m1;
      S.forEach((r,i)=>{
        let al=1;
        if(i<n0)al=Math.min(al,(i+1)/Math.max(1,Math.min(n0,FADE)));
        if(n0<FADE&&a>0&&i<FADE)al=Math.min(al,(i+1)/FADE);
        const j=S.length-1-i;
        if(j<n1)al=Math.min(al,(j+1)/Math.max(1,Math.min(n1,FADE)));
        if(n1<FADE&&b<R.length-1&&j<FADE)al=Math.min(al,(j+1)/FADE);
        r.alpha=+Math.min(r.alpha??1,al).toFixed(3);
      });
      delete seg.cut;
    }
  }

  // Footprints in road coordinates must not overlap. Each overlapping pair is
  // resolved along ONE axis for the whole episode (switching axes frame to
  // frame would make cars jump): along the road when they share a lane (range
  // is the uncertain direction of a monocular camera), sideways otherwise. The
  // less certain actor moves more; the ego is immovable. Corrections are
  // Gaussian-smoothed in time and the solve is iterated until it converges.
  function separateFootprints(segments,stations,fps,layout){
    const solid=segments;
    if(!solid.length)return;
    const N=stations.length;
    const start=Math.min(...solid.map(s=>s.samples[0].fi)),end=Math.max(...solid.map(s=>s.samples.at(-1).fi));
    const ext=(seg,r)=>{const psi=angleDelta(r.roadYaw??r.yaw,r.yaw),c=Math.abs(Math.cos(psi)),s=Math.abs(Math.sin(psi));const [w,,l]=seg.dimensions;return [l*c+w*s,l*s+w*c];};
    // A parked / waiting object is pinned: whoever meets it gives way.
    const uncOf=(seg,r,es)=>{const depth=Math.max(2,r.station-es),u=[.4+.07*depth+(r.measured?0:.6),.2+.02*depth+(r.measured?0:.3)];
      if(seg.stationary==='full')return [.004,.004];if(seg.stationary==='along')u[0]=.004;return u;};
    // Before solving: a still object beside the ego's path gets ONE constant
    // sideways offset that clears the ego for the whole pass (a parked car
    // must not slide while the ego drives by).
    for(const seg of solid){
      if(!seg.stationary||seg.cls===0)continue;
      let need=0,side=0;
      for(const r of seg.samples){
        const es=stations[clamp(r.fi,0,N-1)],e=ext(seg,r);
        if(Math.abs(r.station-es)>=(e[0]+EGO_DIM[2])/2+.3)continue;
        const n=(e[1]+EGO_DIM[0])/2+.2-Math.abs(r.lateral);if(n>need){need=n;side=Math.sign(r.lateral)||1;}
      }
      if(need>0&&need<2.5)for(const r of seg.samples)r.lateral+=side*need;
    }
    const gaps=(a,b)=>{const ta=family(a.cls)!=='vehicle',tb=family(b.cls)!=='vehicle';return [ta||tb?.3:.5,ta&&tb?.08:ta||tb?.15:.25];};
    const axis=new Map(); // pair -> 'S' | 'L'
    const smooth=(arr,sigma)=>{const n=arr.length,out=new Float64Array(n),R=Math.ceil(3*sigma*fps);for(let i=0;i<n;i++){let a=0,w=0;for(let j=Math.max(0,i-R);j<=Math.min(n-1,i+R);j++){const k=Math.exp(-.5*((j-i)/(sigma*fps))**2);a+=k*arr[j];w+=k;}out[i]=a/w;}return out;};
    for(let iter=0;iter<(segments.finalPass?40:12);iter++){
      const cS=new Map(solid.map(s=>[s,new Float64Array(s.samples.length)])),cL=new Map(solid.map(s=>[s,new Float64Array(s.samples.length)]));
      let worst=0;
      for(let fi=start;fi<=end;fi++){
        const here=[];
        for(const s of solid){const k=fi-s.samples[0].fi;if(k>=0&&k<s.samples.length)here.push([s,k]);}
        if(!here.length)continue;
        const es=stations[clamp(fi,0,N-1)];
        const st=here.map(([s,k])=>s.samples[k].station),la=here.map(([s,k])=>s.samples[k].lateral);
        const ex=here.map(([s,k])=>ext(s,s.samples[k])),un=here.map(([s,k])=>uncOf(s,s.samples[k],es));
        for(let pass=0;pass<6;pass++){
          let moved=false;
          for(let a=0;a<here.length;a++){
            const sa=here[a][0];
            if(sa.cls!==0){
              const ps=(ex[a][0]+EGO_DIM[2])/2+.3-Math.abs(st[a]-es),pl=(ex[a][1]+EGO_DIM[0])/2+.15-Math.abs(la[a]);
              if(ps>0&&pl>0){
                let ax=axis.get(sa);if(!ax){ax=sa.stationary==='along'||pl<ps*.8?'L':'S';axis.set(sa,ax);}
                if(ax==='L')la[a]+=(Math.sign(la[a])||1)*pl;else st[a]+=(Math.sign(st[a]-es)||1)*ps;
                moved=true;worst=Math.max(worst,Math.min(ps,pl));
              }
            }
            for(let b=a+1;b<here.length;b++){
              const sb=here[b][0];
              if((sa.cls===0)!==(sb.cls===0)&&sa.zone!==sb.zone)continue;
              const [gS,gL]=gaps(sa,sb);
              const ps=(ex[a][0]+ex[b][0])/2+gS-Math.abs(st[a]-st[b]);
              const pl=(ex[a][1]+ex[b][1])/2+gL-Math.abs(la[a]-la[b]);
              if(ps<=0||pl<=0)continue;
              moved=true;worst=Math.max(worst,Math.min(ps,pl));
              const swap=sa.key>sb.key,key=swap?sb.key+'|'+sa.key:sa.key+'|'+sb.key;
              let info=axis.get(key);
              if(!info){
                // Decide axis AND order once per pair from their whole common
                // time, so pushes never flip direction between frames.
                // Axis: the one needing the smaller total push over the whole
                // episode, in units of each axis' uncertainty (one bad frame
                // must not send a lead car 8 m back behind a curbside bike).
                // The push is measured with the order each axis would impose
                // (a car that is ahead half the time must not be shoved behind).
                const [p,q]=swap?[sb,sa]:[sa,sb];let n=0,mS=0,mL=0,cS=0,cL=0;
                const lo=Math.max(p.samples[0].fi,q.samples[0].fi),hi=Math.min(p.samples.at(-1).fi,q.samples.at(-1).fi);
                for(let f2=lo;f2<=hi;f2+=2){const rp=p.samples[f2-p.samples[0].fi],rq=q.samples[f2-q.samples[0].fi];mS+=rp.station-rq.station;mL+=rp.lateral-rq.lateral;n++;}
                mS/=n||1;mL/=n||1;
                const oS0=Math.sign(mS)||1,oL0=Math.sign(mL)||1;
                for(let f2=lo;f2<=hi;f2+=2){
                  const rp=p.samples[f2-p.samples[0].fi],rq=q.samples[f2-q.samples[0].fi];
                  const ep=ext(p,rp),eq=ext(q,rq),es2=stations[clamp(f2,0,N-1)];
                  const qs=(ep[0]+eq[0])/2+gS-Math.abs(rp.station-rq.station),ql=(ep[1]+eq[1])/2+gL-Math.abs(rp.lateral-rq.lateral);
                  if(qs>0&&ql>0){
                    const up=uncOf(p,rp,es2),uq=uncOf(q,rq,es2);
                    const nS=(ep[0]+eq[0])/2+gS-(rp.station-rq.station)*oS0,nL=(ep[1]+eq[1])/2+gL-(rp.lateral-rq.lateral)*oL0;
                    cS+=Math.max(0,nS)/(up[0]+uq[0]);cL+=Math.max(0,nL)/(up[1]+uq[1]);
                  }
                }
                const sameLane=Math.abs(mL)<(ex[a][1]+ex[b][1])/4;
                const pin=(p.stationary==='along'&&p.perpendicular)||(q.stationary==='along'&&q.perpendicular);
                info={ax:pin?'L':sameLane?'S':(cL<=cS?'L':'S'),oS:oS0,oL:oL0};
                axis.set(key,info);
              }
              const sgn=swap?-1:1;
              const ua=un[a],ub=un[b];
              if(info.ax==='L'){
                const order=info.oL*sgn,need=(ex[a][1]+ex[b][1])/2+gL,cur=(la[a]-la[b])*order,push=need-cur;
                if(push>0){const wa=ua[1]/(ua[1]+ub[1]);la[a]+=order*push*wa;la[b]-=order*push*(1-wa);}
              } else {
                const order=info.oS*sgn,need=(ex[a][0]+ex[b][0])/2+gS,cur=(st[a]-st[b])*order,push=need-cur;
                if(cur<0&&pl<ps){
                  // Momentarily in the other order (overtaking): clear sideways
                  // here instead of throwing one of them a car length back.
                  const o2=Math.sign(la[a]-la[b])||1,wa=ua[1]/(ua[1]+ub[1]);la[a]+=o2*pl*wa;la[b]-=o2*pl*(1-wa);
                } else if(push>0){const wa=ua[0]/(ua[0]+ub[0]);st[a]+=order*push*wa;st[b]-=order*push*(1-wa);}
              }
            }
          }
          if(!moved)break;
        }
        here.forEach(([s,k],i)=>{cS.get(s)[k]=st[i]-s.samples[k].station;cL.get(s)[k]=la[i]-s.samples[k].lateral;});
      }
      if(worst<.02)break;
      for(const s of solid){
        const ds=cS.get(s),dl=cL.get(s);
        if(!ds.some(v=>v)&&!dl.some(v=>v))continue;
        // Over-relax slightly so the smoothed push still clears the overlap.
        const gs=smooth(ds,.45),gl=smooth(dl,.35),k=iter<4?1.35:1.6;
        s.samples.forEach((r,i)=>{r.station+=gs[i]*k;r.lateral+=gl[i]*k;});
      }
    }
    // Velocities consistent with the corrected positions (Hermite tangents).
    for(const s of solid){
      const R=s.samples,n=R.length;
      const st=smooth(R.map(r=>r.station),.06),la=smooth(R.map(r=>r.lateral),.06);
      for(let i=0;i<n;i++){
        const a=Math.max(0,i-3),b=Math.min(n-1,i+3),dt=(R[b].fi-R[a].fi)/fps;
        if(dt>0){R[i].v=(st[b]-st[a])/dt;R[i].vl=(la[b]-la[a])/dt;}
      }
    }
  }

  /* ------------------------------------------------------------ playback */
  function sample(seg, frame, path) {
    const rows=seg.samples;
    if(!rows.length||frame<rows[0].fi||frame>rows.at(-1).fi)return null;
    let lo=Math.floor(frame)-rows[0].fi;
    if(!(rows[lo]&&rows[lo].fi===Math.floor(frame))){
      // legacy sparse rows: binary search
      lo=0;let hi=rows.length-1;while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(rows[mid].fi<=frame)lo=mid;else hi=mid-1;}
    }
    const a=rows[lo],b=rows[Math.min(lo+1,rows.length-1)],h=b.fi-a.fi;
    const t=h?clamp((frame-a.fi)/h,0,1):0;
    const near=t<.5?a:b,lerp=k=>Number.isFinite(a[k])&&Number.isFinite(b[k])?a[k]+(b[k]-a[k])*t:near[k];
    const herm=(p0,p1,m0,m1)=>{const t2=t*t,t3=t2*t;return (2*t3-3*t2+1)*p0+(t3-2*t2+t)*m0+(-2*t3+3*t2)*p1+(t3-t2)*m1;};
    let x,z,station,lateral;
    if(path&&Number.isFinite(a.station)&&h===1){
      // Cubic Hermite with Catmull-Rom tangents taken from the neighbouring
      // samples: C1-continuous and always consistent with the positions.
      const i=lo,n=rows.length,S=k=>rows[clamp(k,0,n-1)];
      const tan=(k,key)=>(S(k+1)[key]-S(k-1)[key])/((S(k+1).fi-S(k-1).fi)||1);
      station=herm(a.station,b.station,tan(i,'station'),tan(i+1,'station'));
      lateral=herm(a.lateral,b.lateral,tan(i,'lateral'),tan(i+1,'lateral'));
      const w=frenetToWorld(path,station,lateral);x=w.x;z=w.z;
    } else if(path&&Number.isFinite(a.station)&&h){
      station=a.station+(b.station-a.station)*t;lateral=a.lateral+(b.lateral-a.lateral)*t;
      const w=frenetToWorld(path,station,lateral);x=w.x;z=w.z;
    } else {
      x=a.x+(b.x-a.x)*t;z=a.z+(b.z-a.z)*t;station=lerp('station');lateral=lerp('lateral');
    }
    const alpha=Number.isFinite(a.alpha)?lerp('alpha'):1;
    return {key:seg.key,id:Number.isFinite(near.d?.[0])?near.d[0]:seg.id,cls:seg.cls,zone:seg.zone,x,z,yaw:a.yaw+angleDelta(a.yaw,b.yaw)*t,
      dimensions:seg.dimensions,d:near.d,crossingConfidence:near.crossingConfidence||0,vx:lerp('vx')||0,vz:lerp('vz')||0,
      depth:lerp('depth'),lateral,station,lateralVelocity:lerp('lateralVelocity'),speed:lerp('speed'),alpha,
      synthetic:!!near.synthetic,visibleDefault:near.visibleDefault};
  }
  function at(scene,frame) {
    const i=clamp(Math.floor(frame),0,scene.byFrame.length-1);
    return scene.byFrame[i].map(s=>sample(s,frame,scene.path)).filter(a=>a&&a.alpha>.01).sort((a,b)=>b.d[2]-a.d[2]);
  }
  function egoAt(scene,frame){
    const n=scene.stations.length,fi=clamp(Math.floor(frame),0,n-1),j=Math.min(n-1,fi+1),t=clamp(frame-fi,0,1);
    const station=scene.stations[fi]+(scene.stations[j]-scene.stations[fi])*t;
    const p=roadAt(scene.path,station);
    const sp=scene.egoSpeed?scene.egoSpeed[fi]+(scene.egoSpeed[j]-scene.egoSpeed[fi])*t:null;
    return {x:p.x,z:p.z,yaw:p.yaw,station,speed:sp};
  }

  /* ------------------------------------------------------------ persistence */
  const ZERO_DEFAULT=['x','z','yaw','roadYaw','station','lateral','depth','v','vl','speed','vx','vz','lateralVelocity','crossingConfidence','sideWeight'];
  const KEEP=['fi','x','z','yaw','roadYaw','station','lateral','depth','v','vl','speed','vx','vz','lateralVelocity','alpha','crossingConfidence','visibleDefault','measured','synthetic','sideWeight'];
  function serialize(scene, videoId) {
    const segs=scene.segments.map(seg=>({key:seg.key,id:seg.id,cls:seg.cls,dimensions:seg.dimensions,zone:seg.zone,reclassified:seg.reclassified,joined:seg.joined,conf:seg.conf,
      samples:seg.samples.map(r=>{const o={};for(const k of KEEP)if(r[k]!==undefined&&r[k]!==0||k==='fi'||k==='alpha'||k==='visibleDefault')o[k]=r[k];if(r.measured)o.d=r.d;if(r.review)o.review=r.review;return o;})}));
    const cal=scene.calibration;
    const camera=cal?{horizontal_fov_deg:HFOV_DEG,calibrated:cal.source.horizon!=='processor',
        vp:[+(cal.u0/cal.W).toFixed(4),+(cal.vh/cal.H).toFixed(4)],height_m:+cal.h.toFixed(3),source:cal.source,car_samples:cal.samples}
      :(scene.camera||{horizontal_fov_deg:HFOV_DEG,calibrated:false});
    return {schema_version:3,video_id:videoId,fps:scene.fps,frame_count:scene.byFrame.length,
      label_status:'automatic_with_estimated_geometry',
      camera,
      method:'self-calibrated monocular ranging -> track hygiene -> Kalman/RTS (CA along, CV across) -> barrier/footprint constraints -> fade+extrapolation -> C1 Hermite',
      projection:'road-frenet-rts-v3',road_profile:scene.roadProfile||null,reviews:scene.reviews||[],
      road:scene.path.nodes.map(n=>[+n[0].toFixed(3),+n[1].toFixed(3)]),road_origin:scene.path.origin||0,
      ego:{station:scene.stations.map(v=>+v.toFixed(3)),speed:(scene.egoSpeed||[]).map(v=>+v.toFixed(2))},
      odometry:scene.odometry||null,
      segments:segs};
  }
  function hydrate(labels, world) {
    const normalized=normalizeWorld(world);
    const path=labels.road?roadPath(labels.road):roadPath(normalized.road||[]);
    if(labels.road)path.origin=labels.road_origin??(labels.schema_version>=3?40:0);
    const byFrame=Array.from({length:labels.frame_count},()=>[]);
    for(const seg of labels.segments){
      seg.fps=labels.fps;
      // carry the last raw detection over extrapolated / predicted rows
      let last=seg.samples.find(r=>r.d)?.d||[seg.id,seg.cls,.5,0,0,0,0,0,0,0,0,0,0,0,0];
      // serialize() drops zero-valued numbers; restore them so sampling never sees undefined.
      for(const r of seg.samples){if(r.d)last=r.d;else r.d=last;if(r.alpha===undefined)r.alpha=1;for(const k of ZERO_DEFAULT)if(r[k]===undefined)r[k]=0;}
      for(let i=Math.max(0,seg.samples[0].fi);i<=Math.min(labels.frame_count-1,seg.samples.at(-1).fi);i++)byFrame[i].push(seg);
    }
    const stations=labels.ego?.station||normalized.poses.map(p=>roadStation(path,p[0],p[1]));
    let sceneWorld=normalized;
    if(labels.odometry?.map&&labels.road&&!normalized.reframed){
      const old=smoothRoad((normalized.road||[]).length>1?normalized.road:normalized.poses.map(p=>[p[0],p[1]]));
      sceneWorld=reframeWorld(normalized,old,labels.odometry.map,path,stations,labels.ego?.speed);
    }
    return {version:labels.schema_version||2,fps:labels.fps,segments:labels.segments,byFrame,roadProfile:labels.road_profile,layout:roadLayout(labels.road_profile),
      world:sceneWorld,path,stations,egoSpeed:labels.ego?.speed||null,camera:labels.camera,odometry:labels.odometry||null};
  }

  /* ------------------------------------------------------------ visibility */
  function relevant(actor, pose) {
    if(typeof actor.visibleDefault==='boolean')return actor.visibleDefault;
    const dx=actor.x-pose[0],dz=actor.z-pose[1],yaw=pose[2];
    const lat=Number.isFinite(actor.lateral)?actor.lateral:-dx*Math.cos(yaw)+dz*Math.sin(yaw),forward=actor.depth??dx*Math.sin(yaw)+dz*Math.cos(yaw);
    const lead=actor.d[12]&&Math.abs(lat)<2.6;
    const conflict=(actor.d[14]||actor.d[8]>0)&&Math.abs(lat)<5&&forward<28;
    const pedestrian=actor.cls===0&&Math.abs(lat)<4&&forward<25;
    const nearby=Math.abs(lat)<2.5&&forward<12;
    return !!(forward>0&&(lead||conflict||pedestrian||nearby));
  }
  // Focus view: ego lane and the lane to its right (the bike lane next to a
  // barrier). Hysteresis on the smoothed lateral offset; once shown, an actor
  // stays until it clearly leaves the zone or its track ends.
  function stabilizeVisibility(scene) {
    const fps=scene.fps,layout=scene.layout||roadLayout(scene.roadProfile),Z=layout.focus,ring=ringOf(scene.roadProfile,scene.path);
    for(const seg of scene.segments) {
      const rows=seg.samples;
      let inside=false;
      // Roundabout: traffic circulating on the half of the ring the ego is
      // about to join (in front of it, from the left) is part of its task.
      const onRingAhead=r=>{if(!ring||!seg.onRing)return false;const ds=r.station-ring.s,dl=r.lateral-ring.l,d=Math.hypot(ds,dl),depth=r.station-scene.stations[clamp(r.fi,0,scene.stations.length-1)];
        return d>ring.Ri-.5&&d<ring.Ro+3&&depth>0&&depth<40&&dl>-ring.Ri*.3;};
      const [w0,,l0]=seg.dimensions||[1.8,1.5,4.5];
      const flags=rows.map(r=>{
        // Lateral interval covered by the footprint (a car standing across
        // the road reaches into the lane with its nose).
        const psi=Number.isFinite(r.yaw)&&Number.isFinite(r.roadYaw)?angleDelta(r.roadYaw,r.yaw):0,hx=(Math.abs(Math.sin(psi))*l0+Math.abs(Math.cos(psi))*w0)/2;
        const lat=Number.isFinite(r.lateral)?(r.lateral+hx<Z.inn[0]?r.lateral+hx:r.lateral-hx>Z.inn[1]?r.lateral-hx:clamp(layout.laneCenter,r.lateral-hx,r.lateral+hx)):r.lateral,depth=r.depth??(r.station-scene.stations[clamp(r.fi,0,scene.stations.length-1)]-CAM_FWD);
        const ahead=depth>-7&&depth<60,latV=r.vl??r.lateralVelocity??0;
        const crossing=(r.crossingConfidence||0)>.55;
        const entering=crossing&&depth<45&&((lat<=Z.inn[0]&&lat>Z.inn[0]-12&&latV>.3)||(lat>=Z.inn[1]&&lat<Z.inn[1]+8&&latV<-.3));
        const conflict=depth<30&&depth>0&&Math.abs(lat-layout.laneCenter)<8&&(crossing||r.d?.[14]||r.d?.[8]>0);
        if(seg.zone!=='off'&&onRingAhead(r))inside=true;
        else if(seg.zone==='off'||!ahead||!Number.isFinite(lat))inside=false;
        else if(inside)inside=entering||conflict||(lat>Z.out[0]&&lat<Z.out[1]);
        else inside=entering||conflict||(lat>Z.inn[0]&&lat<Z.inn[1]);
        return inside;
      });
      const runs=()=>{const out=[];for(let i=0;i<flags.length;){let e=i;while(e<flags.length&&flags[e]===flags[i])e++;out.push([i,e,flags[i]]);i=e;}return out;};
      for(const [s,e,on] of runs())if(!on&&s>0&&e<flags.length&&rows[e].fi-rows[s-1].fi<=fps*1.2)for(let j=s;j<e;j++)flags[j]=true;
      for(const [s,e,on] of runs())if(on&&rows[e-1].fi-rows[s].fi<fps*.6)for(let j=s;j<e;j++)flags[j]=false;
      rows.forEach((r,i)=>r.visibleDefault=!!flags[i]);
    }
  }
  function applyReviews(scene, videoId, reviews) {
    const applied=[];
    for(const review of reviews || []) {
      if(review.video_id!==videoId)continue;
      let matched=0;
      for(const seg of scene.segments) {
        if(seg.id!==review.track_id && !seg.samples.some(s=>s.d?.[0]===review.track_id))continue;
        if(review.dimensions_m)seg.dimensions=[...review.dimensions_m];
        for(const s of seg.samples) {
          if(s.fi<review.start_frame || s.fi>review.end_frame || (s.d?.[0]!==review.track_id && seg.id!==review.track_id))continue;
          if(Number.isFinite(review.heading_relative_deg))s.yaw=(review.heading_reference==='road'?s.roadYaw:s.egoYaw)+review.heading_relative_deg*Math.PI/180;
          s.review=review.status;matched++;
        }
      }
      if(matched)applied.push({...review,matched_frames:matched});
    }
    scene.reviews=applied;
    return scene;
  }

  /* ------------------------------------------------------------ road drawing helpers */
  function ribbon(scene,frame,length=20,halfWidth=.9,steps=44) {
    const ego=egoAt(scene,frame),vertices=[];
    for(let i=0;i<=steps;i++) {
      const p=roadAt(scene.path,ego.station+2.6+i/steps*length),w=halfWidth*(1-.08*i/steps);
      for(const offset of [-w,w])vertices.push([p.x-Math.cos(p.yaw)*offset,.055,p.z+Math.sin(p.yaw)*offset]);
    }
    return vertices;
  }
  // Junction station_m is measured from the first VO pose; path stations
  // include the straight lead-in (path.origin).
  function opening(profile,station,side,origin=0) {
    return (profile?.junctions||[]).some(j=>j.sides.includes(side)&&Math.abs(station-origin-j.station_m)<=j.width_m/2+.9);
  }
  function junctionGeometry(path,profile) {
    const layout=roadLayout(profile),result=[];
    for(const j of profile?.junctions||[])if(!j.roundabout)for(const side of j.sides) {
      const sign=side==='left'?-1:1,edge=side==='left'?layout.left:layout.right;
      const point=(u,offset)=>{const p=roadAt(path,j.station_m+(path.origin||0)+u);return [p.x-Math.cos(p.yaw)*offset,p.z+Math.sin(p.yaw)*offset];};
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
      result.push({id:j.id,side,station:j.station_m+(path.origin||0),width:j.width_m,footprint:[...boundaries[0],...boundaries[1].slice().reverse()],boundaries,
        centerline:[point(0,edge+sign*2),point(0,edge+sign*(j.length_m-2))]});
    }
    return result;
  }
  function roadLines(path,profile) {
    const layout=roadLayout(profile),lines=[];
    for(const [side,offset] of [['left',layout.left],...layout.dividers.map(x=>['divider',x]),['right',layout.right]]) {
      const strips=[];let strip=[];
      for(let s=0;s<=path.length;s+=1) {
        const o=path.origin||0,gap=side==='divider'?(opening(profile,s,'left',o)||opening(profile,s,'right',o)):opening(profile,s,side,o);
        if(gap){if(strip.length>1)strips.push(strip);strip=[];continue;}
        const p=roadAt(path,s);strip.push([p.x-Math.cos(p.yaw)*offset,.025,p.z+Math.sin(p.yaw)*offset]);
      }
      if(strip.length>1)strips.push(strip);lines.push({side,offset,strips});
    }
    return lines;
  }
  return {build,sample,at,egoAt,reframeWorld,roadFrenet,normalizeWorld,PRIORS,EGO_DIM,CAM_FWD,angleDelta,serialize,hydrate,relevant,applyReviews,roadLayout,roadPath,smoothRoad,roadAt,roadStation,frenetToWorld,
    ribbon,opening,junctionGeometry,roadLines,calibrateCamera,measure,rtsSmooth};
});
