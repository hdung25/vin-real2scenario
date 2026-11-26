"use strict";
/* Precomputed static reference routes & OSM maxspeed tags for built-in clips.
 * Note: Source YouTube clips contain no GPS metadata; vehicle position along each
 * reference corridor is projected by accumulated optical-flow distance s(t).
 * Attribution: Esri World Imagery ("Powered by Esri") & OpenStreetMap (ODbL).
 */
window.LAN_ROUTES = {
  hanoi_street: {
    roadName: "Đường dẫn Cao tốc Pháp Vân · Vành đai 3",
    destination: "Nút giao Pháp Vân",
    city: "Hà Nội",
    sourceNote: "Tuyến tham chiếu Hà Nội · Chiếu theo quãng đường Optical Flow s(t)",
    osmMaxSpeed: 80,
    coords: [
      [105.84140, 20.96720],
      [105.84210, 20.96560],
      [105.84290, 20.96390],
      [105.84375, 20.96225],
      [105.84460, 20.96060],
      [105.84540, 20.95905],
    ],
    steps: [
      { atM: 0, maneuver: "straight", text: "Đi thẳng trên đường dẫn cao tốc", road: "Vành đai 3 · Pháp Vân", maxspeed: 80 },
      { atM: 280, maneuver: "slight-right", text: "Giữ làn phải hướng cao tốc", road: "Cao tốc Pháp Vân – Cầu Giẽ", maxspeed: 80 },
      { atM: 500, maneuver: "straight", text: "Tiếp tục đi thẳng", road: "Cao tốc Pháp Vân", maxspeed: 60 },
    ],
  },
  hanoi_city: {
    roadName: "Phố Duy Tân · Khu đô thị Cầu Giấy",
    destination: "Ngã tư Phạm Hùng",
    city: "Hà Nội",
    sourceNote: "Tuyến tham chiếu Hà Nội · Chiếu theo quãng đường Optical Flow s(t)",
    osmMaxSpeed: 50,
    coords: [
      [105.78340, 21.03080],
      [105.78260, 21.03082],
      [105.78175, 21.03084],
      [105.78090, 21.03085],
    ],
    steps: [
      { atM: 0, maneuver: "straight", text: "Đi thẳng trong khu đô thị", road: "Phố Duy Tân", maxspeed: 50 },
      { atM: 60, maneuver: "left", text: "Chuẩn bị nhập đường lớn", road: "Hướng Phạm Hùng", maxspeed: 50 },
    ],
  },
  ring_road: {
    roadName: "Vành đai 2 · Đường Láng",
    destination: "Nút giao Ngã Tư Sở",
    city: "Hà Nội",
    sourceNote: "Tuyến tham chiếu Hà Nội · Chiếu theo quãng đường Optical Flow s(t)",
    osmMaxSpeed: 60,
    coords: [
      [105.80680, 21.01650],
      [105.80755, 21.01560],
      [105.80830, 21.01470],
      [105.80910, 21.01385],
      [105.80990, 21.01300],
    ],
    steps: [
      { atM: 0, maneuver: "straight", text: "Đi thẳng dọc Vành đai 2", road: "Đường Láng · Vành đai 2", maxspeed: 60 },
      { atM: 120, maneuver: "slight-right", text: "Giữ làn giữa qua giao cắt", road: "Hướng Ngã Tư Sở", maxspeed: 50 },
    ],
  },
  saigon_rush: {
    roadName: "Điện Biên Phủ · Quận 3",
    destination: "Vòng xoay Hàng Xanh",
    city: "TP. Hồ Chí Minh",
    sourceNote: "Tuyến tham chiếu TP.HCM · Chiếu theo quãng đường Optical Flow s(t)",
    osmMaxSpeed: 50,
    coords: [
      [106.68810, 10.78240],
      [106.68895, 10.78305],
      [106.68980, 10.78375],
      [106.69065, 10.78440],
      [106.69150, 10.78505],
    ],
    steps: [
      { atM: 0, maneuver: "straight", text: "Đi thẳng giờ cao điểm · Chú ý xe máy", road: "Điện Biên Phủ", maxspeed: 50 },
      { atM: 110, maneuver: "slight-left", text: "Giữ khoảng cách an toàn qua nút giao", road: "Điện Biên Phủ · Hai Bà Trưng", maxspeed: 50 },
    ],
  },
};

/* Haversine & polyline interpolation by accumulated distance s (metres) */
window.LanRouteHelper = (function () {
  const R = 6371000;
  function distM(a, b) {
    const toR = Math.PI / 180;
    const dLat = (b[1] - a[1]) * toR;
    const dLon = (b[0] - a[0]) * toR;
    const lat1 = a[1] * toR, lat2 = b[1] * toR;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function bearingDeg(a, b) {
    const toR = Math.PI / 180;
    const y = Math.sin((b[0] - a[0]) * toR) * Math.cos(b[1] * toR);
    const x = Math.cos(a[1] * toR) * Math.sin(b[1] * toR) -
              Math.sin(a[1] * toR) * Math.cos(b[1] * toR) * Math.cos((b[0] - a[0]) * toR);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }
  function prepare(route) {
    if (!route || !route.coords || route.coords.length < 2) return null;
    const cum = [0];
    let total = 0;
    for (let i = 1; i < route.coords.length; i++) {
      total += distM(route.coords[i - 1], route.coords[i]);
      cum.push(total);
    }
    return { ...route, cum, totalM: Math.max(1, total) };
  }
  function sampleAt(prep, frac) {
    if (!prep) return null;
    const s = Math.max(0, Math.min(1, frac)) * prep.totalM;
    let idx = 0;
    while (idx < prep.cum.length - 2 && prep.cum[idx + 1] < s) idx++;
    const segLen = Math.max(0.01, prep.cum[idx + 1] - prep.cum[idx]);
    const t = Math.max(0, Math.min(1, (s - prep.cum[idx]) / segLen));
    const a = prep.coords[idx], b = prep.coords[idx + 1];
    const lng = a[0] + (b[0] - a[0]) * t;
    const lat = a[1] + (b[1] - a[1]) * t;
    const bearing = bearingDeg(a, b);
    let step = prep.steps[0];
    for (const st of prep.steps) if (s >= st.atM) step = st;
    const remM = Math.max(0, prep.totalM - s);
    return { lng, lat, bearing, s, remM, step, maxspeed: step?.maxspeed ?? prep.osmMaxSpeed ?? 50 };
  }
  return { prepare, sampleAt };
})();
