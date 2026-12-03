const fs=require('fs');const path=require('path');const root=path.resolve(__dirname,'..');const base=process.env.VIN_GLTF_MODULE_ROOT || '';process.chdir(root);const {NodeIO}=require(base+'@gltf-transform/core');const {ALL_EXTENSIONS}=require(base+'@gltf-transform/extensions');const {MeshoptDecoder,MeshoptSimplifier}=require(base+'meshoptimizer');const {weld,simplify,join,prune,dedup,dequantize}=require(base+'@gltf-transform/functions');
(async()=>{
const provenance=JSON.parse(fs.readFileSync('frontend/models/provenance.json'));
const source='artifacts/source/model3.glb';fs.mkdirSync('artifacts/source',{recursive:true});
if(!fs.existsSync(source)){
 const url=`https://raw.githubusercontent.com/R44VC0RP/dashsplat/${provenance.revision}/${provenance.original_path}`;
 const r=await fetch(url);if(!r.ok)throw new Error(`Download failed: ${r.status}`);fs.writeFileSync(source,Buffer.from(await r.arrayBuffer()));
}
const actual=require('crypto').createHash('sha256').update(fs.readFileSync(source)).digest('hex');if(actual!==provenance.sha256)throw new Error('Source asset checksum differs');
await MeshoptDecoder.ready;await MeshoptSimplifier.ready;const io=new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'meshopt.decoder':MeshoptDecoder});
for(const [name,ratio] of [['sedan-detail',.24],['sedan-traffic',.065]]){
const doc=await io.read('artifacts/source/model3.glb');
const mats={};const create=(key,c,r,m)=>mats[key]||(mats[key]=doc.createMaterial(key).setBaseColorFactor([...c,1]).setMetallicFactor(m).setRoughnessFactor(r).setDoubleSided(true));
const paint=create('neutral_body',[.53,.55,.56],.3,.25),glass=create('glass',[.035,.045,.055],.15,.22),rubber=create('rubber',[.025,.028,.03],.9,0),alloy=create('alloy',[.4,.42,.44],.3,.8),trim=create('trim',[.07,.075,.08],.6,.1),tail=create('tail_lamp',[.16,.16,.16],.4,.1),head=create('head_lamp',[.8,.82,.83],.25,.2);
for(const mesh of doc.getRoot().listMeshes())for(const p of mesh.listPrimitives()){
 const old=p.getMaterial(),n=old?.getName()||'';
 p.setMaterial(n==='Paint_Color'?paint:old?.getAlphaMode()==='BLEND'?glass:/Tire/i.test(n)?rubber:/rimblurlfsub021|hoodsub00031|Ln7/i.test(n)?alloy:/Tail_Lamp|Indicator/i.test(n)?tail:/Head_Lamp/i.test(n)?head:trim);
 for(const attr of p.listSemantics())if(!['POSITION','NORMAL'].includes(attr))p.setAttribute(attr,null);
}
// Baked source uses X forward, Y left, Z up. Rotate to Y-up, +Z forward and center.
const rt=doc.createNode('vin_asset_axis');rt.setRotation([-.5,-.5,-.5,.5]);
for(const scene of doc.getRoot().listScenes()){for(const node of scene.listChildren())rt.addChild(node);scene.addChild(rt);}
await doc.transform(dequantize(),weld(),simplify({simplifier:MeshoptSimplifier,ratio,error:.01}),join(),dedup(),prune());
for(const ext of doc.getRoot().listExtensionsUsed())ext.dispose();
await io.write('frontend/models/'+name+'.glb',doc);console.log(name,doc.getRoot().listAccessors().reduce((n,a)=>n+(a.getType()==='SCALAR'?a.getCount()/3:0),0));}
})();

