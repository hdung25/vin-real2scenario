// Same projection, dimensions and interpolation data used by frontend/motion.js.
const fs = require('fs');
const path = require('path');
const motion = require('../frontend/motion.js');
const root = path.resolve(__dirname, '..');
const ids = JSON.parse(fs.readFileSync(path.join(root,'frontend','demo-catalog.json'))).active_demo_ids;
fs.mkdirSync(path.join(root,'artifacts','motion'), {recursive:true});
for (const id of ids) {
  const dir = path.join(root,'deploy','media',id);
  const read = name => JSON.parse(fs.readFileSync(path.join(dir,`${name}.json`)));
  const profile=JSON.parse(fs.readFileSync(path.join(root,'data','road-profiles.json'))).profiles[id]||null;
  const reviews=JSON.parse(fs.readFileSync(path.join(root,'data','scene-reviews.json'))).reviews;
  const meta=read('meta'), frames=read('frames'), scene=motion.build(frames,read('world3d'),meta,{profile,reviews,videoId:id});
  scene.reviews=scene.reviews||[];
  const labels=motion.serialize(scene,id);
  const encoded=JSON.stringify(labels,(_,value)=>typeof value==='number'?Math.round(value*100000)/100000:value);
  fs.writeFileSync(path.join(dir,'scene_labels.json'),encoded);
  const storage=path.join(root,'storage','videos',id);
  if(fs.existsSync(storage))fs.writeFileSync(path.join(storage,'scene_labels.json'),encoded);
  const samples=frames.map((_,fi)=>motion.at(scene,fi).map(a=>({id:a.id,key:a.key,cls:a.cls,x:a.x,z:a.z,yaw:a.yaw,dimensions:a.dimensions,d:a.d,relevant:!!motion.relevant(a,scene.world.poses[fi]),crossingConfidence:a.crossingConfidence})));
  fs.writeFileSync(path.join(root,'artifacts','motion',`${id}.json`),JSON.stringify({id,fps:scene.fps,road_profile:scene.roadProfile,road_layout:motion.roadLayout(scene.roadProfile),road_lines:motion.roadLines(scene.path,scene.roadProfile),junction_geometry:motion.junctionGeometry(scene.path,scene.roadProfile),world:scene.world,actors:samples}));
  console.log(id, scene.segments.length, 'tracks', JSON.stringify({vp:[+(scene.calibration.u0/scene.calibration.W).toFixed(3),+(scene.calibration.vh/scene.calibration.H).toFixed(3)],h:+scene.calibration.h.toFixed(2),src:scene.calibration.source,cars:scene.calibration.samples,vpTracks:scene.calibration.tracksForVp}));
}
