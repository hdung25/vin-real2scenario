import * as THREE from 'three';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { RoomEnvironment } from './vendor/RoomEnvironment.js';

window.THREE = THREE;
window.VinRoomEnvironment = RoomEnvironment;
const loader = new GLTFLoader();
const assets = new Map();
window.VinAssets = {
  status: 'loading',
  instantiate(kind, dimensions) {
    const source = assets.get(kind);
    if (!source) throw new Error('Chưa tải được mô hình xe 3D');
    const copy = source.root.clone(true);
    const root = new THREE.Group(); root.name = `asset:${kind}`;
    root.userData.dimensions = [...dimensions];
    root.scale.set(dimensions[0]/source.size.x,dimensions[1]/source.size.y,dimensions[2]/source.size.z);
    copy.position.sub(source.center); copy.position.y += source.size.y/2;
    root.add(copy);
    return root;
  },
};
function script(src) {
  return new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=src;s.onload=resolve;s.onerror=reject;document.body.append(s);});
}
try {
  const catalogResponse=await fetch('./demo-catalog.json',{cache:'no-cache'});
  if(!catalogResponse.ok)throw new Error('Không tải được danh mục video');
  window.VinDemoCatalog=await catalogResponse.json();
  await Promise.all(['detail','traffic'].map(async lod=>{
    const gltf = await loader.loadAsync(`./models/sedan-${lod}.glb`);
    gltf.scene.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(gltf.scene);
    const size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());
    gltf.scene.traverse(o=>{
      if (!o.isMesh) return;
      o.userData.sharedVehicleAsset=true;
      o.castShadow=false;
      const materials=Array.isArray(o.material)?o.material:[o.material];
      materials.forEach(m=>{m.envMapIntensity=.65;});
    });
    assets.set(`sedan-${lod}`,{root:gltf.scene,size,center});
  }));
  window.VinAssets.status='ready';
  await script('motion.js');
  await script('rerun-view.js');
  await script('scenario-view.js');
  await script('osc-studio.js');
  await script('scenario-core.js');
  await script('scenario-studio.js');
  await script('world3d.js');
  await script('app.js');
} catch(error) {
  window.VinAssets.status='error';
  document.getElementById('w3Empty').hidden=false;
  document.querySelector('#w3Empty p').textContent='Không tải được mô hình 3D. Vui lòng tải lại trang hoặc kiểm tra kết nối.';
  console.error(error);
}
