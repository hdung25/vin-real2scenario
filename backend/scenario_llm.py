"""LLM variant planner (hybrid): the LLM reads a digest of the real scene and returns a JSON plan
(which actor, which family, which parameter values, why it is rare). It never writes XML: the plan
is clipped to the allowed ranges, compiled by scenario_variants/real2osc and must pass the same
XSD + physics gate as every other variant. Without an API key a rule-based planner with the same
schema is used, and the provenance is always recorded.

Key lookup: GEMINI_API_KEY env var, else ~/.vin-real2scenario/gemini.env (kept outside Git).
"""
from __future__ import annotations

import json
import os
import re
import time
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field

import scenario_variants as V

MODEL = os.environ.get('VIN_GEMINI_MODEL', 'gemini-3.5-flash')
# Free tier = 20 requests/day/model: on a daily-quota 429 the agent moves to the next model.
MODELS = [m.strip() for m in os.environ.get('VIN_GEMINI_MODELS', f'{MODEL},gemini-3.5-flash-lite').split(',') if m.strip()]
Family = Literal['speed_gap', 'cut_in', 'lead_brake', 'ped_cross']


class VariantPlan(BaseModel):
    family: Family
    seed_id: str = Field(description='id of a seed from the catalog; must allow this family')
    speed_scale: list[float] = Field(description='speed multipliers (speed_gap, cut_in); [] if unused')
    time_offset_s: list[float] = Field(description='timing offsets in s; positive = actor later (speed_gap, lead_brake); [] if unused')
    lane_change_s: list[float] = Field(description='lane-change durations in s (cut_in); [] if unused')
    start_delay_s: list[float] = Field(description='delay of the cut-in start in s (cut_in); [] if unused')
    brake_decel: list[float] = Field(description='braking decelerations in m/s^2 (lead_brake); [] if unused')
    speed_drop: list[float] = Field(default_factory=list, description='fraction of the lead speed shed by braking, 1.0 = full stop (lead_brake); [] if unused')
    ped_speed: list[float] = Field(description='pedestrian walking speeds in m/s (ped_cross); [] if unused')
    arrival_offset_s: list[float] = Field(description='pedestrian arrival vs ego at conflict point in s; negative = earlier (ped_cross); [] if unused')
    title_vi: str = Field(description='short Vietnamese title of the variant')
    rarity_reason_vi: str = Field(description='why this is a rare / safety-relevant case, in Vietnamese, 1-2 sentences')
    expected_effect_vi: str = Field(description='expected effect on TTC / gap, in Vietnamese, 1 sentence')


class PlanSet(BaseModel):
    plans: list[VariantPlan]
    summary_vi: str


def _api_key():
    if os.environ.get('GEMINI_API_KEY'):
        return os.environ['GEMINI_API_KEY']
    p = Path(os.environ.get('VIN_GEMINI_ENV', Path.home() / '.vin-real2scenario' / 'gemini.env'))
    if p.exists():
        for line in p.read_text(encoding='utf-8').splitlines():
            if line.startswith('GEMINI_API_KEY='):
                return line.split('=', 1)[1].strip()
    return None


def scene_digest(scene, seeds, critical=None):
    lay = scene.layout()
    return {
        'critical_actor_ranking': critical or [],
        'video_id': scene.vid, 'title': scene.title, 'duration_s': round(scene.duration, 1),
        'road': {'lanes': lay['count'], 'ego_lane_index_from_left': lay['ego_index'], 'lane_width_m': lay['width']},
        'ego_speed_mps': {'median': round(float(__import__('numpy').median(scene.ego_v)), 2),
                          'max': round(float(scene.ego_v.max()), 2)},
        'label_status': scene.labels_meta.get('label_status'),
        'families': {k: {'label_vi': f['label'], 'applies_to_roles': f['roles'],
                         'allowed_ranges': {p: list(r) for p, r in f['params'].items()}} for k, f in V.FAMILIES.items()},
        'seeds': [{k: s.get(k) for k in ('id', 'role', 'class_vi', 'window_s', 'interaction_s', 'median_depth_m',
                                          'median_lateral_m', 'median_speed_mps', 'conflict_time_s', 'ego_speed_mps', 'recorded')}
                  for s in seeds if s.get('quality') == 'ok'],
    }


SYSTEM = """Bạn là kỹ sư kịch bản kiểm thử ADAS (Real2Sim, OpenSCENARIO). Đầu vào là bản tóm tắt một cảnh
thật đã gán nhãn từ camera hành trình ở Việt Nam (ego + làn hiện tại + làn bên phải) và danh mục
"seed" (vật thể thật có thể biến đổi). Nhiệm vụ: chọn seed + họ biến thể + giá trị tham số để tạo
tình huống HIẾM nhưng VẬT LÝ HỢP LỆ, đúng yêu cầu của người dùng.

Quy tắc bắt buộc:
- Chỉ dùng seed_id có trong danh mục và family nằm trong applies_to_roles của seed đó.
- Chỉ dùng giá trị trong allowed_ranges; mỗi danh sách tối đa 4 giá trị; danh sách không dùng để [].
- Không viết XML, không bịa vật thể, không bịa số đo. Mã nguồn sẽ tự sinh .xosc và tự kiểm XSD/vật lý.
- speed_scale > 1 nghĩa là vật thể đi nhanh hơn; time_offset_s > 0 nghĩa là vật thể đến muộn hơn.
- ped_cross dùng seed role ego_window (người đi bộ tổng hợp từ lề phải).
- Trả 1-3 kế hoạch; viết title/reason/effect bằng tiếng Việt ngắn gọn."""


def plan_offline(scene, seeds, request):
    """Rule-based planner with the same schema (used when no API key / network)."""
    q = request.lower()
    ok = [s for s in seeds if s.get('quality') == 'ok']
    pick = lambda role: next((s for s in ok if s['role'] == role), None)
    nums = [float(x.replace(',', '.')) for x in re.findall(r'\d+(?:[.,]\d+)?', q)]
    pct = next((float(m) for m in re.findall(r'(\d+)\s*%', q)), None)
    empty = dict(speed_scale=[], time_offset_s=[], lane_change_s=[], start_delay_s=[], brake_decel=[], speed_drop=[], ped_speed=[], arrival_offset_s=[])
    plans = []
    if any(w in q for w in ('đi bộ', 'pedestrian', 'qua đường', 'băng ngang')) and pick('ego_window'):
        plans.append(VariantPlan(family='ped_cross', seed_id=pick('ego_window')['id'], **{**empty, 'ped_speed': [1.4, 2.2], 'arrival_offset_s': [-0.8, -0.3, 0.0]},
                                 title_vi='Người đi bộ băng ngang từ lề phải', rarity_reason_vi='Người đi bộ xuất hiện sát đầu xe khi ego đang ở tốc độ cao nhất của đoạn.',
                                 expected_effect_vi='Gia tốc phanh cần thiết khi nguy cơ xuất hiện vượt 4 m/s².'))
    if any(w in q for w in ('tạt', 'cut', 'chuyển làn', 'chen')) and pick('right_lane'):
        dur = [d for d in nums if 1.0 <= d <= 5.0][:2] or [1.5, 2.5]
        plans.append(VariantPlan(family='cut_in', seed_id=pick('right_lane')['id'], **{**empty, 'lane_change_s': dur, 'speed_scale': [1.0], 'start_delay_s': [0.0, 1.0]},
                                 title_vi='Xe làn phải tạt đầu', rarity_reason_vi='Xe thật ở làn phải chuyển vào làn ego trong thời gian ngắn, khoảng cách nhỏ.',
                                 expected_effect_vi='Khoảng cách đầu xe và TTC giảm đột ngột.'))
    if any(w in q for w in ('phanh', 'brake', 'dừng gấp')) and pick('lead'):
        dec = [d for d in nums if 2.0 <= d <= 10.0][:3] or [5.0, 7.0, 9.0]
        plans.append(VariantPlan(family='lead_brake', seed_id=pick('lead')['id'], **{**empty, 'brake_decel': dec, 'time_offset_s': [0.0]},
                                 title_vi='Xe phía trước phanh gấp', rarity_reason_vi='Xe dẫn đầu thật phanh mạnh bất ngờ trong làn ego.',
                                 expected_effect_vi='Gia tốc phanh cần thiết của ego tăng mạnh.'))
    if not plans or any(w in q for w in ('tốc độ', 'nhanh', 'chậm', 'khoảng cách', 'speed', 'gap')):
        s = pick('lead') or pick('near') or ok[0]
        k = 1 + pct / 100 if pct is not None and ('nhanh' in q or 'tăng' in q) else 1 - pct / 100 if pct is not None else None
        plans.append(VariantPlan(family='speed_gap', seed_id=s['id'], **{**empty, 'speed_scale': [k] if k else [0.7, 0.85],
                                 'time_offset_s': [0.0, 0.4, 0.8] if 'gần' in q or 'khoảng cách' in q else [0.0]},
                                 title_vi='Đổi tốc độ và khoảng cách xe phía trước', rarity_reason_vi='Ép khoảng cách theo thời gian ngắn hơn bản ghi thật.',
                                 expected_effect_vi='THW/TTC giảm so với bản ghi.'))
    return PlanSet(plans=plans[:3], summary_vi='Kế hoạch do bộ luật offline sinh (không gọi LLM).'), {'provider': 'offline-rules', 'model': None}


def plan_to_dict(p: VariantPlan):
    params = {k: getattr(p, k) for k in ('speed_scale', 'time_offset_s', 'lane_change_s', 'start_delay_s',
                                         'brake_decel', 'speed_drop', 'ped_speed', 'arrival_offset_s') if getattr(p, k)}
    params = {k: v[:4] for k, v in params.items() if k in V.FAMILIES[p.family]['params']}
    return {'family': p.family, 'seed_id': p.seed_id, 'params': params, 'title_vi': p.title_vi,
            'rarity_reason_vi': p.rarity_reason_vi, 'expected_effect_vi': p.expected_effect_vi}


# ----------------------------------------------------------------------------- agent (self-refinement)
class AgentPlan(BaseModel):
    critical_actor_seed_id: str = Field(description='seed id of the actor you judge most critical for this request')
    critical_actor_reason_vi: str = Field(description='why this actor, in Vietnamese, 1 sentence, citing the measured numbers')
    plan: VariantPlan
    response_to_feedback_vi: str = Field(description='how this round uses the evaluator feedback, in Vietnamese; "" in round 1')


AGENT_SYSTEM = SYSTEM + """

CHẾ ĐỘ ĐẠO DIỄN (vòng lặp tự sửa):
- Mục tiêu là MỘT họ kịch bản (một seed + một family) có đủ thang mức độ: An toàn (TTC >= 3 s),
  Nguy hiểm nhẹ (1,5 <= TTC < 3 s), Suýt va chạm (0,5 <= TTC < 1,5 s, KHÔNG chạm). TTC đo trên vật thể bị biến
  đổi, ego phát lại đúng quỹ đạo đã ghi (open-loop).
- Dùng critical_actor_ranking để chọn Critical Actor phù hợp yêu cầu (trừ khi yêu cầu chỉ rõ loại vật thể).
- Trả đúng 1 kế hoạch; mỗi tham số tối đa 4 giá trị, trải từ nhẹ tới gắt để phủ cả thang.
- Sau mỗi vòng, bộ đánh giá (code) gửi lại số đo thật và gợi ý khoảng tham số. Hãy dùng các số đó để thu hẹp
  giá trị (nội suy giữa mức an toàn và mức đã chạm), giữ nguyên seed/family nếu vẫn áp dụng được."""


def _gemini_call(contents, schema, system, models=None):
    """Structured call with a model chain: a daily free-tier quota (429 ...PerDay) moves to the next
    model at once; a per-minute 429 / 5xx waits the advised delay and retries once."""
    from google import genai
    from google.genai import types
    client = genai.Client(api_key=_api_key())
    errors = []
    for model in (models or MODELS):
        for attempt in range(2):
            try:
                t = time.time()
                resp = client.models.generate_content(
                    model=model, contents=contents,
                    config=types.GenerateContentConfig(system_instruction=system, response_mime_type='application/json',
                                                       response_schema=schema, temperature=0.2))
                parsed = resp.parsed if isinstance(resp.parsed, schema) else schema.model_validate_json(resp.text)
                return parsed, resp.text, round(time.time() - t, 2), model, errors
            except Exception as exc:  # noqa: BLE001
                msg = str(exc)
                if 'PerDay' in msg or '404' in msg or 'NOT_FOUND' in msg:
                    errors.append(f'{model}: {"daily free-tier quota" if "PerDay" in msg else "not available"}')
                    break
                if any(k in msg for k in ('429', 'RESOURCE_EXHAUSTED', '503', 'UNAVAILABLE', '500', 'INTERNAL')) and attempt == 0:
                    m = re.search(r"retryDelay'?:\s*'?(\d+)", msg)
                    time.sleep(min(int(m.group(1)) + 1 if m else 8, 40))
                    continue
                errors.append(f'{model}: {type(exc).__name__}: {msg[:120]}')
                break
    raise RuntimeError('; '.join(errors) or 'no model available')


class AgentSession:
    """Multi-turn planner: round 1 = scene digest + request; round k = evaluator feedback (measured
    tiers, rejections, boundary brackets). Falls back to a rule/bracket planner without a key."""

    def __init__(self, scene, seeds, request, critical, allow_llm=True):
        self.scene, self.seeds, self.request, self.critical = scene, seeds, request, critical
        self.contents, self.mode, self.fallback_reason = [], None, None
        if not allow_llm:
            self.fallback_reason = 'LLM disabled'
        elif not _api_key():
            self.fallback_reason = 'no GEMINI_API_KEY'
        else:
            self.mode = 'gemini'

    def next_plan(self, feedback=None, suggestion=None, last_plan=None):
        if self.mode == 'gemini':
            try:
                if not self.contents:
                    digest = json.dumps(scene_digest(self.scene, self.seeds, self.critical), ensure_ascii=False)
                    text = f'CẢNH THẬT (JSON):\n{digest}\n\nYÊU CẦU NGƯỜI DÙNG:\n{self.request}'
                else:
                    text = f'PHẢN HỒI CỦA BỘ ĐÁNH GIÁ (số đo thật từ code):\n{feedback}'
                self.contents.append({'role': 'user', 'parts': [{'text': text}]})
                ap, raw, latency, model, skipped = _gemini_call(self.contents, AgentPlan, AGENT_SYSTEM)
                self.contents.append({'role': 'model', 'parts': [{'text': raw}]})
                return ap, {'provider': 'gemini', 'model': model, 'latency_s': latency, 'raw_json': raw,
                            'skipped_models': skipped or None}
            except Exception as exc:  # noqa: BLE001 - recorded, continue offline
                self.mode, self.fallback_reason = None, str(exc)[:200]
                if self.contents and self.contents[-1]['role'] == 'user':
                    self.contents.pop()
        return self._offline(suggestion, last_plan), {'provider': 'offline-rules', 'model': None,
                                                      'fallback_reason': self.fallback_reason}

    def _offline(self, suggestion, last_plan):
        empty = dict(speed_scale=[], time_offset_s=[], lane_change_s=[], start_delay_s=[], brake_decel=[], speed_drop=[],
                     ped_speed=[], arrival_offset_s=[])
        if last_plan is not None and suggestion:
            vp = VariantPlan(family=last_plan['family'], seed_id=last_plan['seed_id'], **{**empty, **suggestion},
                             title_vi=last_plan['title_vi'], rarity_reason_vi=last_plan['rarity_reason_vi'],
                             expected_effect_vi='Thu hẹp tham số theo ranh giới bộ đánh giá đo được.')
            return AgentPlan(critical_actor_seed_id=last_plan['seed_id'], critical_actor_reason_vi='Giữ seed của vòng trước.',
                             plan=vp, response_to_feedback_vi='Bộ luật offline lấy đúng khoảng tham số bộ đánh giá gợi ý.')
        ps, _ = plan_offline(self.scene, self.seeds, self.request)
        vp = ps.plans[0]
        auto = not any(w in self.request.lower() for w in ('đi bộ', 'tạt', 'cắt', 'cut', 'phanh', 'chuyển làn'))
        if auto and self.critical:
            top = self.critical[0]
            fam = top['families'][0]
            vp = VariantPlan(family=fam, seed_id=top['seed_id'], **empty, title_vi=f'Biến thể {V.FAMILIES[fam]["label"].lower()}',
                             rarity_reason_vi=top['reason_vi'], expected_effect_vi='TTC giảm dần theo thang tham số.')
        return AgentPlan(critical_actor_seed_id=vp.seed_id, critical_actor_reason_vi='Chọn theo từ khoá yêu cầu / xếp hạng tương tác.',
                         plan=vp, response_to_feedback_vi='')
