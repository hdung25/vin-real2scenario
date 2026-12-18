import React from 'react';
import {AbsoluteFill, OffthreadVideo, Sequence, interpolate, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {CLIPS, EN, FPS, L, LEAD, cue, scene} from './data';
import {Backdrop, BrowserClip, C, Chip, Counter, FONT, Header, Kicker, MONO, Sfx, Stat, ease, fade, useSpring} from './ui';

const URL = 'vin-real2scenario.vercel.app';
const frames = (id: string) => scene(id).frames;

/* ---------- 01 HOOK ---------- */
const Big: React.FC<{show: [number, number]; children: React.ReactNode}> = ({show, children}) => {
  const f = useCurrentFrame();
  const a = fade(f, show[0], show[0] + 10) * (1 - fade(f, show[1] - 6, show[1] + 4));
  const s = interpolate(f, [show[0], show[0] + 12], [1.25, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease});
  if (a <= 0) return null;
  return <AbsoluteFill style={{alignItems: 'center', justifyContent: 'center', opacity: a, transform: `scale(${s})`, filter: `blur(${(1 - a) * 8}px)`}}>{children}</AbsoluteFill>;
};
const Count: React.FC<{at: number; to: number; suffix: string}> = ({at, to, suffix}) => {
  const f = useCurrentFrame();
  const v = Math.round(to * interpolate(f, [at, at + 28], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease}));
  return <>{v.toLocaleString(EN ? 'en-US' : 'vi-VN')}{suffix}</>;
};
export const Hook: React.FC = () => {
  const f = useCurrentFrame();
  const id = 's01_hook';
  const t1 = cue(id, L('nghìn', 'thousands'), 3.6), t2 = cue(id, L('trăm giờ', 'hundreds of hours'), 5.5), t3 = cue(id, L('cầu may', 'hope'), 6.9);
  const end = frames(id);
  const shake = f > t3 + 8 && f < t3 + 22 ? Math.sin(f * 3.1) * 6 : 0;
  const big = {fontFamily: FONT, fontWeight: 800, color: C.text, letterSpacing: -3, textAlign: 'center' as const};
  return (
    <AbsoluteFill style={{background: '#000'}}>
      <AbsoluteFill style={{transform: `scale(${1.08 + f * 0.0006})`, filter: 'brightness(0.42) saturate(0.9)'}}>
        <OffthreadVideo src={staticFile('footage/street.mp4')} startFrom={20 * FPS} muted style={{width: '100%', height: '100%', objectFit: 'cover'}} />
      </AbsoluteFill>
      <AbsoluteFill style={{background: 'radial-gradient(ellipse at center, transparent 30%, rgba(4,6,15,0.85) 100%)'}} />
      <div style={{position: 'absolute', left: 70, top: 56, opacity: fade(f, 0, 12)}}>
        <Kicker color={C.red}>{L('Kiểm thử xe tự lái', 'Testing self-driving cars')}</Kicker>
      </div>
      <Big show={[2, t1]}>
        <div style={{...big, fontSize: 120, lineHeight: 1.05}}>{EN ? <>A dangerous<br /><span style={{color: C.red}}>cut-in</span>?</> : <>Một cú <span style={{color: C.red}}>tạt đầu</span><br />nguy hiểm?</>}</div>
      </Big>
      <Big show={[t1, t2]}>
        <div style={{...big, fontSize: 210, color: C.amber}}><Count at={t1} to={1000} suffix="+ km" /></div>
        <div style={{...big, fontSize: 48, color: C.dim, letterSpacing: 0, marginTop: 6}}>{L('đường phải lái', 'of road to drive')}</div>
      </Big>
      <Big show={[t2, t3]}>
        <div style={{...big, fontSize: 210, color: C.cyan}}><Count at={t2} to={100} suffix={L('+ giờ', '+ hours')} /></div>
        <div style={{...big, fontSize: 48, color: C.dim, letterSpacing: 0, marginTop: 6}}>{L('video phải quay & xem lại', 'of video to record & review')}</div>
      </Big>
      <Big show={[t3, end + 10]}>
        <div style={{...big, fontSize: 190, transform: `translateX(${shake}px)`}}>{EN ? <>…and <span style={{color: C.red}}>luck</span>.</> : <>…và <span style={{color: C.red}}>cầu may</span>.</>}</div>
      </Big>
      <Sfx at={t1 - 3} src="whoosh" volume={0.3} />
      <Sfx at={t2 - 3} src="whoosh" volume={0.3} />
      <Sfx at={t3 + 8} src="impact" volume={0.45} />
    </AbsoluteFill>
  );
};

/* ---------- 02 BRAND ---------- */
export const Brand: React.FC = () => {
  const f = useCurrentFrame();
  const id = 's02_brand';
  const logo = useSpring(0, 14);
  const BV = L('biến video', 'turns real');
  return (
    <AbsoluteFill>
      <Backdrop />
      <div style={{position: 'absolute', left: 90, top: 50, transform: `scale(${0.8 + logo * 0.2})`, transformOrigin: 'left top', opacity: logo}}>
        <Kicker>{L('Chúng tôi chọn cách khác', 'We took a different path')}</Kicker>
        <div style={{fontFamily: FONT, fontWeight: 800, fontSize: 70, letterSpacing: -1, color: C.text, marginTop: 6}}>
          VIN <span style={{background: `linear-gradient(90deg, ${C.blue}, ${C.cyan})`, WebkitBackgroundClip: 'text', color: 'transparent'}}>REAL2SCENARIO</span>
        </div>
      </div>
      <BrowserClip clip="brand" clipDur={CLIPS.brand} sceneFrames={frames(id)} url={`${URL}/#/driver/ring_road`} delay={10} top={196} width={1220} />
      <div style={{position: 'absolute', left: 1395, top: 230, width: 440, display: 'flex', flexDirection: 'column', gap: 22}}>
        <FlowItem at={cue(id, BV, 2)} icon="▶" title={L('Video hành trình thật', 'Real dashcam video')} color={C.blue} />
        <FlowItem at={cue(id, BV, 2) + 18} icon="✎" title={L('hoặc một câu mô tả', 'or a single sentence')} color={C.amber} />
        <div style={{fontFamily: FONT, fontSize: 40, color: C.dim, textAlign: 'center', opacity: fade(f, cue(id, BV, 2) + 30, cue(id, BV, 2) + 40)}}>↓</div>
        <FlowItem at={cue(id, BV, 2) + 40} icon="◆" title="OpenSCENARIO 1.2" sub={L('chuẩn công nghiệp ASAM', 'ASAM industry standard')} color={C.green} />
      </div>
    </AbsoluteFill>
  );
};
const FlowItem: React.FC<{at: number; icon: string; title: string; sub?: string; color: string}> = ({at, icon, title, sub, color}) => {
  const sp = useSpring(at, 15);
  return (
    <div style={{display: 'flex', alignItems: 'center', gap: 20, padding: '20px 24px', borderRadius: 20, background: C.panel, border: `1px solid ${C.line}`, transform: `translateX(${(1 - sp) * 140}px)`, opacity: sp}}>
      <div style={{width: 60, height: 60, borderRadius: 16, background: `${color}26`, color, display: 'grid', placeItems: 'center', fontSize: 30, fontWeight: 800}}>{icon}</div>
      <div>
        <div style={{fontFamily: FONT, fontWeight: 700, fontSize: 30, color: C.text}}>{title}</div>
        {sub && <div style={{fontFamily: FONT, fontSize: 21, color: C.dim, marginTop: 2}}>{sub}</div>}
      </div>
    </div>
  );
};

/* ---------- 03 PIPELINE ---------- */
const STEPS = [
  {t: 'Camera', s: L('1 camera hành trình', '1 dashcam'), c: C.blue, n: 'camera'},
  {t: 'YOLO11', s: '+ ByteTrack', c: C.cyan, n: L('nhận diện', 'detects')},
  {t: L('Dựng 3D', '3D rebuild'), s: L('đơn camera', 'single camera'), c: C.green, n: L('dựng lại', 'rebuilds')},
  {t: 'OpenSCENARIO', s: '1.2 + OpenDRIVE', c: C.amber, n: L('xuất kịch bản', 'exports')},
  {t: 'LLM', s: L('đạo diễn tình huống', 'scenario director'), c: '#b98cff', n: L('đạo diễn', 'direct')},
  {t: 'esmini', s: L('kiểm chứng tự động', 'automatic checks'), c: C.red, n: L('kiểm chứng', 'verifies')},
];
export const Pipeline: React.FC = () => {
  const f = useCurrentFrame();
  const id = 's03_pipeline';
  const W = 250, gap = 50, x0 = (1920 - (STEPS.length * W + (STEPS.length - 1) * gap)) / 2;
  return (
    <AbsoluteFill>
      <Backdrop hue={C.cyan} />
      <Header kicker={L('Quy trình', 'Pipeline')} title={L('6 bước — chỉ từ một camera', '6 steps — from a single camera')} />
      {STEPS.map((st, i) => {
        const at = cue(id, st.n, i * 1.5);
        const sp = useSpring(at, 13);
        const lineP = fade(f, at + 4, at + 18);
        const x = x0 + i * (W + gap);
        return (
          <React.Fragment key={st.t}>
            {i < STEPS.length - 1 && (
              <div style={{position: 'absolute', left: x + W, top: 470, width: gap, height: 4, background: C.line}}>
                <div style={{width: `${lineP * 100}%`, height: 4, background: `linear-gradient(90deg, ${st.c}, ${STEPS[i + 1].c})`}} />
              </div>
            )}
            <div style={{position: 'absolute', left: x, top: 330, width: W, height: 280, borderRadius: 26, background: 'linear-gradient(160deg, rgba(255,255,255,0.10), rgba(255,255,255,0.03))', border: `1.5px solid ${st.c}66`, boxShadow: `0 0 ${50 * sp}px ${st.c}33`, transform: `translateY(${(1 - sp) * 60}px) scale(${0.85 + sp * 0.15})`, opacity: sp, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16}}>
              <div style={{width: 74, height: 74, borderRadius: 37, background: `${st.c}26`, border: `2px solid ${st.c}`, color: st.c, display: 'grid', placeItems: 'center', fontFamily: MONO, fontWeight: 700, fontSize: 32}}>{i + 1}</div>
              <div style={{fontFamily: FONT, fontWeight: 800, fontSize: st.t.length > 9 ? 31 : 38, color: C.text}}>{st.t}</div>
              <div style={{fontFamily: FONT, fontWeight: 500, fontSize: 21, color: C.dim, textAlign: 'center', padding: '0 14px'}}>{st.s}</div>
            </div>
            <Sfx at={at} src="pop" volume={0.25} />
          </React.Fragment>
        );
      })}
      <div style={{position: 'absolute', left: 0, right: 0, top: 690, textAlign: 'center', opacity: fade(f, cue(id, L('kiểm chứng', 'verifies'), 7.7) + 20, cue(id, L('kiểm chứng', 'verifies'), 7.7) + 34)}}>
        <span style={{fontFamily: FONT, fontSize: 30, color: C.dim}}>{L('Mọi tệp đều qua ', 'Every file passes ')}<b style={{color: C.green}}>ASAM XSD</b>{L(' + chạy thật trong ', ' + runs for real in ')}<b style={{color: C.green}}>esmini 3.12</b></span>
      </div>
    </AbsoluteFill>
  );
};

/* ---------- generic screen scene ---------- */
const Screen: React.FC<{id: string; kicker: string; title: string; clip: string; url: string; focus?: any[]; children?: React.ReactNode; color?: string}> = ({id, kicker, title, clip, url, focus, children, color}) => (
  <AbsoluteFill>
    <Backdrop hue={color} />
    <Header kicker={kicker} title={title} color={color} />
    <BrowserClip clip={clip} clipDur={CLIPS[clip]} sceneFrames={frames(id)} url={url} focus={focus} />
    {children}
  </AbsoluteFill>
);

export const Perception: React.FC = () => {
  const id = 's04_perception';
  return (
    <Screen id={id} kicker={L('01 · Nhận diện', '01 · Perception')} title="YOLO11 + ByteTrack" clip="perception" url={`${URL}/#/engineer/hanoi_street`}
      focus={[{at: 0, x: 0.5, y: 0.5, s: 1}, {at: 1.6, x: 0.3, y: 0.47, s: 1.55}, {at: 7.5, x: 0.3, y: 0.47, s: 1.55}, {at: 9, x: 0.5, y: 0.5, s: 1}, {at: 10.2, x: 0.8, y: 0.84, s: 1.6}]}>
      <Stat at={cue(id, 'YOLO11', 1.5)} top={196} value={L('73,6%', '73.6%')} label={L('mAP@0.5 · YOLO11s tinh chỉnh cho giao thông VN', 'mAP@0.5 · YOLO11s fine-tuned for Vietnamese traffic')} />
      <Stat at={cue(id, 'ByteTrack', 4)} top={406} value={L('7 lớp', '7 classes')} label={L('người · xe đạp · ô tô · xe máy · xe buýt · xe tải · đèn giao thông', 'person · bicycle · car · motorbike · bus · truck · traffic light')} color={C.green} />
      <Stat at={cue(id, 'ByteTrack', 6)} top={616} value={L('ID ổn định', 'Stable IDs')} label={L('ByteTrack · khoảng cách · tốc độ · sự kiện', 'ByteTrack · distance · speed · events')} color={C.amber} />
    </Screen>
  );
};

export const Sim3D: React.FC = () => {
  const id = 's05_sim3d';
  return (
    <Screen id={id} kicker={L('02 · Mô phỏng 3D', '02 · 3D simulation')} title={L('Đồng bộ 1:1 với video gốc', 'Synced 1:1 with the source video')} clip="sim3d" url={`${URL}/#/driver/hanoi_city`} color={C.green}
      focus={[{at: 0, x: 0.42, y: 0.45, s: 1.12}, {at: 13, x: 0.42, y: 0.45, s: 1.18}]}>
      <Stat at={cue(id, L('đồng bộ', 'synced'), 2)} top={196} value="1 : 1" label={L('khớp từng khung với video thật', 'matched frame by frame to the real video')} color={C.green} />
      <Stat at={cue(id, '60', 5)} top={406} value="60 FPS" label={L('nội suy chuyển động mượt (PCHIP)', 'smooth motion interpolation (PCHIP)')} />
      <Stat at={cue(id, L('xe đỗ', 'parked'), 9)} top={616} value={L('0 chồng lấn', '0 overlaps')} label={L('xe đỗ đứng yên · vòng xuyến đúng chiều', 'parked cars stay still · roundabouts run the right way')} color={C.amber} />
    </Screen>
  );
};

export const Real2Osc: React.FC = () => {
  const id = 's06_real2osc';
  const a = cue(id, L('Sai số', 'Replay error'), 4.5), b = cue(id, L('hợp lệ', 'valid scenarios'), 8.5);
  return (
    <Screen id={id} kicker="03 · Real → OpenSCENARIO" title={L('Phát lại chính xác từng khung', 'Frame-accurate replay')} clip="scenario" url={`${URL}/#/scenario/hanoi_street`} color={C.amber}
      focus={[{at: 0, x: 0.5, y: 0.5, s: 1}, {at: 0.8, x: 0.46, y: 0.2, s: 1.7}, {at: 3.3, x: 0.46, y: 0.2, s: 1.7}, {at: 4.3, x: 0.5, y: 0.5, s: 1}]}>
      <Stat at={cue(id, 'OpenSCENARIO', 0.5)} top={196} value=".xosc + .xodr" label={L('OpenSCENARIO 1.2 · OpenDRIVE 1.6 · qua XSD', 'OpenSCENARIO 1.2 · OpenDRIVE 1.6 · XSD-valid')} color={C.cyan} />
      <Stat at={a} top={406} value={<Counter at={a} from={21.5} to={1.8} unit=" cm" decimals={1} />} label={L('sai số phát lại ADE · esmini so với nhãn 3D', 'replay error (ADE) · esmini vs. 3D labels')} color={C.green} />
      <Stat at={b} top={616} value={<Counter at={b} from={39} to={85} unit="%" />} label={L('kịch bản hợp lệ (XSD + vật lý + esmini)', 'valid scenarios (XSD + physics + esmini)')} color={C.amber} />
      <Sfx at={a + 6} src="pop" volume={0.3} />
      <Sfx at={b + 6} src="pop" volume={0.3} />
    </Screen>
  );
};

export const Llm: React.FC = () => {
  const id = 's07_llm';
  const a = cue(id, L('từ 11', 'from 11'), 9);
  const lad = cue(id, L('thang tình huống', 'ladder'), 5);
  return (
    <Screen id={id} kicker={L('04 · LLM đạo diễn', '04 · LLM director')} title={L('Gemini sinh thang tình huống', 'Gemini builds a scenario ladder')} clip="llm" url={`${URL}/#/scenario/hanoi_city`} color="#b98cff"
      focus={[{at: 0, x: 0.5, y: 0.55, s: 1.1}, {at: 1.5, x: 0.5, y: 0.6, s: 1.45}, {at: 13, x: 0.5, y: 0.6, s: 1.45}]}>
      <div style={{position: 'absolute', left: 1400, top: 200, width: 430, display: 'flex', flexDirection: 'column', gap: 14}}>
        <Chip at={lad} color={C.green}>{L('An toàn', 'Safe')}</Chip>
        <Chip at={lad + 8} color={C.amber}>{L('Nguy hiểm nhẹ', 'Mild risk')}</Chip>
        <Chip at={lad + 16} color={C.red}>{L('Suýt va chạm', 'Near-miss')}</Chip>
      </div>
      <Stat at={a} top={430} value={<Counter at={a} from={11} to={55} />} label={L('tình huống suýt va chạm hợp lệ (0,5 ≤ TTC < 1,5 s)', 'valid near-misses (0.5 ≤ TTC < 1.5 s)')} color={C.red} />
      <Stat at={cue(id, L('không tự viết', 'never writes'), 12)} top={650} value="JSON → code" label={L('LLM không viết XML — code sinh & kiểm định', 'the LLM writes no XML — code generates & validates')} color="#b98cff" />
      <Sfx at={a + 6} src="pop" volume={0.3} />
    </Screen>
  );
};

/* ---------- 08 HERO: text → scenario ---------- */
export const Text2Scn: React.FC = () => {
  const f = useCurrentFrame();
  const id = 's08_text2scn';
  const intro = cue(id, L('tạo kịch bản chỉ', 'from text alone'), 2.5) + 40;
  const typ = cue(id, L('Gõ', 'Type'), 5);
  const heroOut = fade(f, intro - 8, intro + 6);
  const sp = useSpring(4, 12);
  return (
    <AbsoluteFill>
      <Backdrop hue={C.amber} />
      {heroOut < 1 && (
        <AbsoluteFill style={{alignItems: 'center', justifyContent: 'center', opacity: 1 - heroOut, transform: `scale(${1 + heroOut * 0.2})`}}>
          <Kicker color={C.amber}>{L('Sáng tạo cốt lõi', 'Core innovation')}</Kicker>
          <div style={{fontFamily: FONT, fontWeight: 800, fontSize: 150, letterSpacing: -4, color: C.text, marginTop: 20, transform: `scale(${0.7 + sp * 0.3})`, opacity: sp}}>
            {L('Văn bản', 'Text')} <span style={{color: C.amber}}>→</span> <span style={{background: `linear-gradient(90deg, ${C.amber}, ${C.red})`, WebkitBackgroundClip: 'text', color: 'transparent'}}>{L('Kịch bản', 'Scenario')}</span>
          </div>
          <div style={{fontFamily: FONT, fontSize: 38, color: C.dim, marginTop: 14, opacity: fade(f, 20, 34)}}>{L('gõ một câu — có ngay cảnh 3D chuẩn OpenSCENARIO', 'type one sentence — get an OpenSCENARIO 3D scene instantly')}</div>
        </AbsoluteFill>
      )}
      {heroOut > 0 && (
        <AbsoluteFill style={{opacity: heroOut}}>
          <Header kicker={L('Sáng tạo cốt lõi', 'Core innovation')} title={L('Văn bản → Kịch bản', 'Text → Scenario')} color={C.amber} />
          <Sequence from={intro - 8} layout="none">
            <BrowserClip clip="text2scn" clipDur={CLIPS.text2scn} sceneFrames={frames(id) - intro} url={`${URL}/#/nl-scenario`} delay={0}
              focus={[{at: 0, x: 0.8, y: 0.23, s: 1}, {at: 0.5, x: 0.8, y: 0.23, s: 1.9}, {at: 4.2, x: 0.8, y: 0.23, s: 1.9}, {at: 5.2, x: 0.5, y: 0.5, s: 1}, {at: 7.6, x: 0.5, y: 0.5, s: 1}, {at: 8.4, x: 0.31, y: 0.88, s: 1.55}]} />
          </Sequence>
          <div style={{position: 'absolute', left: 1395, top: 200, width: 445, padding: '26px 28px', borderRadius: 22, background: `${C.amber}14`, border: `1.5px solid ${C.amber}55`, opacity: fade(f, typ, typ + 12)}}>
            <div style={{fontFamily: FONT, fontSize: 20, color: C.amber, fontWeight: 700, letterSpacing: 3}}>{L('CHỈ CẦN GÕ', 'JUST TYPE')}</div>
            <div style={{fontFamily: FONT, fontSize: 31, color: C.text, fontWeight: 600, marginTop: 10, lineHeight: 1.35}}>{L('“Hai xe máy tạt đầu từ làn phải…”', '“Two motorbikes cut in from the right lane…”')}</div>
          </div>
          <Stat at={cue(id, L('điểm an toàn', 'safety score'), 10)} top={470} value={L('Điểm an toàn', 'Safety score')} label={L('tự chấm cho mỗi kịch bản', 'scored for every scenario')} color={C.green} />
          <Stat at={cue(id, L('TTC', 'time to collision'), 11)} top={680} value={L('TTC · khoảng cách', 'TTC · gap')} label={L('thời gian va chạm & khoảng cách gần nhất', 'time to collision & closest gap')} color={C.cyan} />
        </AbsoluteFill>
      )}
      <Sfx at={2} src="impact" volume={0.5} />
      <Sfx at={intro - 6} src="whoosh" volume={0.3} />
    </AbsoluteFill>
  );
};

export const Export: React.FC = () => {
  const f = useCurrentFrame();
  const id = 's09_export';
  const t = cue(id, L('Không cần đi quay', 'No filming'), 3.5);
  const ov = fade(f, t - 2, t + 10);
  return (
    <AbsoluteFill>
      <Screen id={id} kicker={L('05 · Xuất & kiểm định', '05 · Export & validate')} title=".xosc · .xodr · esmini" clip="export" url={`${URL}/#/nl-scenario`} color={C.green}
        focus={[{at: 0, x: 0.5, y: 0.5, s: 1}, {at: 4.6, x: 0.5, y: 0.5, s: 1}, {at: 5.6, x: 0.76, y: 0.6, s: 1.75}]}>
        <div style={{position: 'absolute', left: 1400, top: 210, display: 'flex', flexDirection: 'column', gap: 16}}>
          <Chip at={8} color={C.cyan}>.xosc · OpenSCENARIO 1.2</Chip>
          <Chip at={20} color={C.amber}>.xodr · OpenDRIVE 1.6</Chip>
          <Chip at={cue(id, 'esmini', 1.5) + 10} color={C.green}>XSD ✓ · esmini ✓</Chip>
        </div>
      </Screen>
      <AbsoluteFill style={{background: `rgba(5,8,20,${0.82 * ov})`, alignItems: 'center', justifyContent: 'center', opacity: ov}}>
        <div style={{fontFamily: FONT, fontWeight: 800, fontSize: 112, color: C.text, letterSpacing: -3, textAlign: 'center', lineHeight: 1.12, transform: `scale(${0.9 + ov * 0.1})`}}>
          {L('Không cần đi quay.', 'No filming.')}<br />
          <span style={{opacity: fade(f, cue(id, L('may rủi', 'luck'), 5.3) + L(-4, 32), cue(id, L('may rủi', 'luck'), 5.3) + L(8, 44)), color: C.amber}}>{L('Không cần may rủi.', 'No luck needed.')}</span>
        </div>
        <div style={{fontFamily: FONT, fontSize: 40, color: C.dim, marginTop: 30, opacity: fade(f, cue(id, L('hiếm nào', 'rare situation'), 6.6), cue(id, L('hiếm nào', 'rare situation'), 6.6) + 12)}}>{L('Tình huống hiếm — tạo trong vài giây', 'Rare situations — created in seconds')}</div>
      </AbsoluteFill>
      <Sfx at={t} src="impact" volume={0.4} />
    </AbsoluteFill>
  );
};

export const Osc3D: React.FC = () => {
  const id = 's10_osc3d';
  return (
    <Screen id={id} kicker={L('06 · Xem 3D trên web', '06 · 3D in the browser')} title={L('Kéo thả .xosc — xem ngay', 'Drop in a .xosc — view it instantly')} clip="osc3d" url={`${URL}/#/osc3d`}
      focus={[{at: 0, x: 0.42, y: 0.45, s: 1}, {at: 2, x: 0.42, y: 0.45, s: 1.3}]}>
      <Stat at={10} top={260} value={L('0 cài đặt', '0 installs')} label={L('chạy thẳng trên trình duyệt', 'runs right in the browser')} color={C.green} />
      <Stat at={22} top={470} value="Three.js" label={L('dựng 3D trực tiếp từ OpenSCENARIO', '3D built directly from OpenSCENARIO')} />
    </Screen>
  );
};

/* ---------- 11 / 12 limits & solutions ---------- */
const Card: React.FC<{at: number; x: number; icon: string; title: string; sub: string; color: string; flip?: boolean}> = ({at, x, icon, title, sub, color, flip}) => {
  const sp = useSpring(at, 14);
  const rot = flip ? (1 - sp) * 180 : 0;
  return (
    <div style={{position: 'absolute', left: x, top: 260, width: 520, height: 400, perspective: 1600}}>
      <div style={{width: '100%', height: '100%', borderRadius: 30, padding: 40, boxSizing: 'border-box', background: 'linear-gradient(160deg, rgba(255,255,255,0.10), rgba(255,255,255,0.03))', border: `1.5px solid ${color}66`, transform: `rotateY(${rot}deg) translateY(${flip ? 0 : (1 - sp) * 80}px)`, opacity: flip ? (rot > 90 ? 0 : 1) : sp, backfaceVisibility: 'hidden', boxShadow: `0 30px 80px rgba(0,0,0,0.4), 0 0 60px ${color}22`}}>
        <div style={{width: 84, height: 84, borderRadius: 24, background: `${color}26`, color, display: 'grid', placeItems: 'center', fontSize: 42, fontWeight: 800, fontFamily: FONT}}>{icon}</div>
        <div style={{fontFamily: FONT, fontWeight: 800, fontSize: 44, color: C.text, marginTop: 30, lineHeight: 1.15}}>{title}</div>
        <div style={{fontFamily: FONT, fontWeight: 500, fontSize: 27, color: C.dim, marginTop: 14, lineHeight: 1.35}}>{sub}</div>
      </div>
    </div>
  );
};
export const Limits: React.FC = () => {
  const f = useCurrentFrame();
  const id = 's11_limits';
  const hw = cue(id, L('phần cứng mạnh', 'Stronger hardware'), 8);
  const lap = cue(id, 'laptop', 3), cam = cue(id, L('camera duy nhất', 'single camera'), 5);
  const bar = fade(f, hw, hw + 30);
  return (
    <AbsoluteFill>
      <Backdrop hue={C.red} />
      <Header kicker={L('Giới hạn', 'Limits')} title={L('Thẳng thắn về giới hạn', 'Honest about our limits')} color={C.red} />
      <Card at={lap} x={110} icon="⚙" title="RTX 3050 · 4 GB VRAM" sub={L('ASUS TUF F15 · i7-12700H · 16 GB RAM — huấn luyện trên một laptop', 'ASUS TUF F15 · i7-12700H · 16 GB RAM — trained on one laptop')} color={C.red} />
      <Card at={cam} x={700} icon="◉" title={L('1 camera đơn', 'Single camera')} sub={L('chưa có LiDAR / radar đo chiều sâu', 'no LiDAR / radar for depth yet')} color={C.amber} />
      <Card at={cam + 14} x={1290} icon="✦" title={L('Nhãn tự động', 'Auto-labels')} sub={L('sinh bởi mô hình teacher, chưa do người gán', 'made by a teacher model, not yet labeled by people')} color="#b98cff" />
      <div style={{position: 'absolute', left: 110, top: 720, width: 1700, height: 110, borderRadius: 26, background: C.panel, border: `1px solid ${C.line}`, overflow: 'hidden', opacity: fade(f, hw - 6, hw + 6)}}>
        <div style={{position: 'absolute', inset: 0, width: `${bar * 100}%`, background: `linear-gradient(90deg, ${C.red}44, ${C.green}66)`}} />
        <div style={{position: 'relative', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 44px', fontFamily: FONT, fontWeight: 700, fontSize: 36, color: C.text}}>
          <span>{L('Phần cứng mạnh hơn + LiDAR / radar', 'Stronger hardware + LiDAR / radar')}</span>
          <span style={{color: C.green}}>{L('⟶ chính xác cao hơn nữa', '⟶ even higher accuracy')}</span>
        </div>
      </div>
      <Sfx at={lap} src="pop" volume={0.25} />
      <Sfx at={cam} src="pop" volume={0.25} />
    </AbsoluteFill>
  );
};
export const Solutions: React.FC = () => {
  const id = 's12_solutions';
  const a = cue(id, L('hình học', 'road geometry'), 1.9), d = cue(id, L('tự hiệu chỉnh', 'self-calibrated'), 4), b = cue(id, L('cổng kiểm duyệt', 'quality gate'), 6), c = cue(id, L('lộ trình', 'roadmap'), 8);
  return (
    <AbsoluteFill>
      <Backdrop hue={C.green} />
      <Header kicker={L('Giải pháp', 'Solutions')} title={L('…và đã có hướng xử lý', '…and how we address them')} color={C.green} />
      <Card flip at={a} x={110} icon="◬" title={L('Hình học mặt đường', 'Road geometry')} sub={L('+ pseudo-LiDAR thay cảm biến chiều sâu; tự hiệu chỉnh tốc độ từ xe xung quanh', '+ pseudo-LiDAR instead of depth sensors; speeds self-calibrated from nearby vehicles')} color={C.green} />
      <Card flip at={b} x={700} icon="✓" title={L('Cổng QA nhãn', 'Label QA gate')} sub={L('kiểm duyệt chất lượng trước khi làm seed', 'quality check before a label becomes a seed')} color={C.cyan} />
      <Card flip at={c} x={1290} icon="⟲" title={L('Vòng kín', 'Closed loop')} sub={L('lộ trình nối CARLA · Autoware', 'roadmap to CARLA · Autoware')} color={C.blue} />
      <Sfx at={a} src="whoosh" volume={0.25} />
      <Sfx at={d} src="pop" volume={0.2} />
      <Sfx at={b} src="whoosh" volume={0.25} />
      <Sfx at={c} src="whoosh" volume={0.25} />
    </AbsoluteFill>
  );
};

/* ---------- 13 OUTRO ---------- */
export const Outro: React.FC = () => {
  const f = useCurrentFrame();
  const {durationInFrames} = useVideoConfig();
  const sp = useSpring(2, 13);
  const out = 1 - fade(f, frames('s13_outro') - 20, frames('s13_outro'));
  return (
    <AbsoluteFill style={{opacity: out}}>
      <Backdrop />
      <AbsoluteFill style={{alignItems: 'center', justifyContent: 'center'}}>
        <div style={{fontFamily: FONT, fontWeight: 800, fontSize: 130, letterSpacing: -3, color: C.text, transform: `scale(${0.8 + sp * 0.2})`, opacity: sp}}>
          VIN <span style={{background: `linear-gradient(90deg, ${C.blue}, ${C.cyan})`, WebkitBackgroundClip: 'text', color: 'transparent'}}>REAL2SCENARIO</span>
        </div>
        <div style={{fontFamily: FONT, fontWeight: 600, fontSize: 48, color: C.dim, marginTop: 16, opacity: fade(f, 16, 30)}}>{L('Từ cảnh thật — đến mọi kịch bản', 'From real scenes — to every scenario')}</div>
        <div style={{marginTop: 50, padding: '18px 40px', borderRadius: 50, background: `${C.blue}26`, border: `1.5px solid ${C.blue}`, fontFamily: MONO, fontWeight: 700, fontSize: 40, color: C.text, opacity: fade(f, 34, 48)}}>
          {URL}
        </div>
        <div style={{fontFamily: FONT, fontSize: 30, color: C.dim, marginTop: 50, opacity: fade(f, 52, 66)}}>
          {L('Đội ', 'Team ')}<b style={{color: C.text}}>A-013 SUNDAYs</b> · AI20K Cohort 5 · {L('Đề tài', 'Topic')} N3-09B
        </div>
      </AbsoluteFill>
      <Sfx at={2} src="impact" volume={0.4} />
    </AbsoluteFill>
  );
};
