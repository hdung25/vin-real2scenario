"""Regression tests for the real -> OpenSCENARIO exporter (backend/real2osc.py, scenario_variants.py).

Run:  .venv/Scripts/python.exe -m unittest tests/test_real2osc.py -v
The esmini / XSD tests are skipped when tools/sim is not installed (see docs/scenarios.md).
"""
import copy
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'backend'))

import real2osc as R  # noqa: E402
import scenario_agent as A  # noqa: E402
import scenario_variants as V  # noqa: E402

VID = 'hanoi_street'
HAS_ESMINI = R.sim_tool('esmini', 'esmini', 'bin', 'esmini.exe') is not None
HAS_XSD = R.sim_tool('xsd', 'OpenSCENARIOv1.2.xsd') is not None
HAS_DATA = (ROOT / 'storage' / 'videos' / VID / 'world3d.json').exists()
MAX_REPLAY_ADE = 0.06          # m; SED tolerance is 5 cm


class RequiredDecel(unittest.TestCase):
    """_required_decel against closed-form answers."""
    DT = 1 / 30

    def test_constant_closing(self):
        ts = np.arange(0, 12, self.DT)
        ev, gap, ip = np.full_like(ts, 15.0), 60 - 10 * ts, np.ones_like(ts, bool)
        i0 = int(np.flatnonzero(gap / 10 < 3)[0])
        expected = 10 ** 2 / (2 * (gap[i0] - 10 * 0.5))       # v_rel^2 / (2 * gap after reaction)
        self.assertAlmostEqual(R._required_decel(ts, ev, gap, ip, i0, 0.5), expected, delta=0.05)

    def test_lead_brakes_to_stop(self):
        ts = np.arange(0, 12, self.DT)
        ev = np.full_like(ts, 15.0)
        vl = np.maximum(15 - 6 * np.maximum(ts - 1, 0), 0)
        gap = 15 + np.cumsum(vl * self.DT) - np.cumsum(ev * self.DT)
        closing = -np.gradient(gap, self.DT)
        ttc = np.where(closing > 0.2, gap / np.maximum(closing, 1e-6), np.inf)
        i0 = int(np.flatnonzero(ttc < 3)[0])
        tb = ts[i0] + 0.5
        lead_stop = 15 + 15 * 1 + 15 ** 2 / 12            # lead stop point (ego frame at t=0)
        expected = 15 ** 2 / (2 * (lead_stop - 15 * tb))
        self.assertAlmostEqual(R._required_decel(ts, ev, gap, np.ones_like(ts, bool), i0, 0.5), expected, delta=0.1)

    def test_no_threat_needs_nothing(self):
        ts = np.arange(0, 5, self.DT)
        gap = 30 + ts                                       # opening gap
        self.assertEqual(R._required_decel(ts, np.full_like(ts, 10.0), gap, np.ones_like(ts, bool), 0, 0.5), 0.0)


class PlanClipping(unittest.TestCase):
    def test_llm_values_are_clipped_and_reported(self):
        combos, adj = V.expand({'family': 'lead_brake', 'params': {'brake_decel': [3.0, 99.0]}})
        lo, hi = V.FAMILIES['lead_brake']['params']['brake_decel']
        self.assertTrue(all(lo <= c['brake_decel'] <= hi for c in combos))
        self.assertTrue(any('brake_decel' in a for a in adj))


class SeverityLadder(unittest.TestCase):
    def test_tier_boundaries(self):
        c = lambda ttc, coll=False, gap=5.0: {'min_ttc': ttc, 'collision': coll, 'min_gap': gap}
        self.assertEqual(V.tier(c(None, gap=None)), 'safe')
        self.assertEqual(V.tier(c(3.0)), 'safe')
        self.assertEqual(V.tier(c(2.9)), 'mild')
        self.assertEqual(V.tier(c(1.49)), 'near_miss')
        self.assertEqual(V.tier(c(0.5)), 'near_miss')
        self.assertEqual(V.tier(c(0.49)), 'too_severe')
        self.assertEqual(V.tier(c(1.0, coll=True)), 'too_severe')
        self.assertEqual(V.tier(c(1.0, gap=0.0)), 'too_severe')

    @staticmethod
    def _v(decel, t):
        return {'params': {'brake_decel': decel, 'time_offset_s': 0.0, 'speed_drop': 0.5}, 'valid': True, 'tier': t,
                'metrics': {'min_ttc': {'safe': 4.0, 'mild': 2.0, 'near_miss': 1.0, 'too_severe': 0.2}[t]}, 'checks': {}}

    def test_bracket_and_feedback_use_measured_boundary(self):
        pool = [self._v(3.0, 'mild'), self._v(6.0, 'too_severe')]
        br = A.bracket('lead_brake', pool, 'near_miss')
        self.assertEqual((br['milder']['params']['brake_decel'], br['severer']['params']['brake_decel']), (3.0, 6.0))
        self.assertEqual([p['brake_decel'] for p in br['points']], [4.0, 5.0])
        sug = A.suggestion_from('lead_brake', pool, ['near_miss'])
        self.assertEqual(sug['brake_decel'], [4.0, 5.0])
        st = A.ladder_status(pool)
        self.assertEqual(st['missing'], ['safe', 'near_miss'])
        fb = A.make_feedback(1, {'family': 'lead_brake'}, pool, [], pool, st)
        self.assertIn('Ranh giới', fb)
        self.assertIn('2,00 s', fb)            # measured TTC of the milder side is quoted, not invented

    def test_all_too_mild_asks_for_more_severity(self):
        pool = [self._v(2.0, 'safe'), self._v(3.0, 'safe')]
        st = A.ladder_status(pool)
        fb = A.make_feedback(1, {'family': 'lead_brake'}, pool, [], pool, st)
        self.assertIn(A.HINT['lead_brake'], fb)
        self.assertEqual(len(A.suggestion_from('lead_brake', pool, st['missing'])['brake_decel']), 4)

    def test_critical_actor_ranking(self):
        seeds = [{'id': 'a', 'role': 'lead', 'class_vi': 'Ô tô', 'track_id': 1, 'quality': 'ok', 'recorded': {'min_ttc': 6.0, 'min_thw': 2.0, 'min_gap': 20.0}},
                 {'id': 'b', 'role': 'lead', 'class_vi': 'Ô tô', 'track_id': 2, 'quality': 'ok', 'recorded': {'min_ttc': 2.0, 'min_thw': 0.7, 'min_gap': 4.0}},
                 {'id': 'c', 'role': 'lead', 'class_vi': 'Ô tô', 'track_id': 3, 'quality': 'rejected', 'recorded': {'min_ttc': 0.5, 'min_thw': 0.2, 'min_gap': 1.0}}]
        ranked = A.critical_actors(seeds)
        self.assertEqual([r['seed_id'] for r in ranked], ['b', 'a'])      # rejected seed never ranked
        self.assertAlmostEqual(ranked[0]['score'], 1.0)


@unittest.skipUnless(HAS_DATA, 'labelled demo video not present')
class Timing(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.scene = R.load_scene(VID)
        cls.seeds = V.qualify_seeds(cls.scene, V.mine_seeds(cls.scene))

    def _speed_gap_seed(self):
        return next(s for s in self.seeds if s.get('quality') == 'ok' and 'speed_gap' in V.seed_families(s))

    def test_baked_vertices_reproduce_retimed_target(self):
        """Timing is baked into vertex times (Timing written as identity): linear playback of the baked
        vertices must equal the retimed analytic trajectory."""
        sc, _ = V.build_variant(self.scene, self._speed_gap_seed(), 'speed_gap', {'speed_scale': 1.3, 'time_offset_s': -0.4})
        R.assign_vertices(sc, 'all')
        tgt = next(e for e in sc.actors if e.name == sc.target)
        rows = np.asarray(R.baked_vertices(tgt))
        ts = np.linspace(max(tgt.t_on, rows[0, 0]), min(tgt.t_off, rows[-1, 0]), 200)
        x, y, _ = tgt.sim_at(ts)
        err = np.hypot(np.interp(ts, rows[:, 0], rows[:, 1]) - x, np.interp(ts, rows[:, 0], rows[:, 2]) - y)
        self.assertLess(err.max(), 1e-3)

    def test_lead_brake_speed_drop(self):
        seed = next((s for s in self.seeds if s.get('quality') == 'ok' and s['role'] == 'lead'), None)
        if seed is None:
            self.skipTest('no lead seed')
        sc, why = V.build_variant(self.scene, seed, 'lead_brake', {'brake_decel': 5.0, 'time_offset_s': 0.0, 'speed_drop': 0.5})
        if sc is None:
            self.skipTest(why)
        tgt = next(e for e in sc.actors if e.name == sc.target)
        s = V._arclength(tgt.traj)
        v = np.gradient(s, tgt.traj.t)
        tb = seed['interaction_s'][0] - seed['window_s'][0] + 1.5
        vb = float(np.interp(tb, tgt.traj.t, v))
        late = tgt.traj.t > tb + 0.5 * vb / 5.0 + 0.3        # after the braking phase
        if late.sum() > 5:
            self.assertAlmostEqual(float(np.median(v[late])), 0.5 * vb, delta=0.15 * vb)

    def test_offline_agent_loop(self):
        """The self-refinement loop runs without an LLM: rounds <= 3, feedback carries measured numbers,
        every ladder step is a valid variant of the announced tier."""
        writes = []

        def fake_write(sc, path, lines, out_dir, keep=None):
            writes.append(path.name)
            return {'file': path.name, 'xsd_valid': True}
        run = A.run_agent(self.scene, self.seeds, A.PRESETS['auto']['request'], Path('.'), fake_write, allow_llm=False, prefix='t')
        self.assertLessEqual(len(run['rounds']), 3)
        self.assertTrue(all(r['provider'] == 'offline-rules' for r in run['rounds']))
        for step in run['ladder']:
            self.assertEqual(V.tier(step['after']), step['tier'])
        self.assertEqual(len(writes), len(run['ladder']))
        if run['status'] != 'complete':
            self.assertTrue(run['rounds'][0]['feedback_vi'])

    def test_sed_beats_uniform_keyframes(self):
        import export_scenarios as ES
        sc = ES.replay_scenario(self.scene)
        sed = R.trajectory_error(R.assign_vertices(copy.deepcopy(sc), 'sed', 0.05), R.linear_playback)['ade']
        uni = R.trajectory_error(R.assign_vertices(copy.deepcopy(sc), 'uniform', period=1.0), R.linear_playback)['ade']
        self.assertLess(sed, 0.05)
        self.assertLess(sed * 3, uni)


@unittest.skipUnless(HAS_DATA and HAS_ESMINI and HAS_XSD, 'needs labelled video + tools/sim (esmini, XSD)')
class EsminiRoundTrip(unittest.TestCase):
    """Write -> ASAM XSD -> esmini headless -> measured error, plus a negative control."""

    @classmethod
    def setUpClass(cls):
        import export_scenarios as ES
        cls.scene = R.load_scene(VID)
        cls.tmp = tempfile.TemporaryDirectory()
        cls.dir = Path(cls.tmp.name)
        xodr = R.xodr_document(cls.scene)
        ok, errs = R.xsd_validate(xodr, 'xodr')
        assert ok, errs
        (cls.dir / f'{VID}.xodr').write_text(xodr, encoding='utf-8')
        cls.sc = R.assign_vertices(ES.replay_scenario(cls.scene), 'sed', 0.05)
        path = cls.dir / 'replay.xosc'
        text = R.xosc_document(cls.sc)
        path.write_text(text, encoding='utf-8')
        cls.xsd = R.xsd_validate(text)
        cls.played, cls.msg = R.esmini_replay(path)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_xsd_valid(self):
        self.assertTrue(self.xsd[0], self.xsd[1][:3])

    def test_replay_error_small(self):
        self.assertIsNotNone(self.played, self.msg)
        err = R.trajectory_error(self.sc, self.played)
        self.assertEqual(err['missing'], [])
        self.assertLess(err['ade'], MAX_REPLAY_ADE)

    def test_negative_control_detects_wrong_scenario(self):
        """The metric must not be trivially small: compare the playback with the scene shifted by 1 s."""
        shifted = copy.deepcopy(self.sc)
        for e in shifted.entities:
            e.offset += 1.0
        self.assertGreater(R.trajectory_error(shifted, self.played)['ade'], 10 * MAX_REPLAY_ADE)

    def test_variant_replays(self):
        seeds = V.qualify_seeds(self.scene, V.mine_seeds(self.scene))
        seed = next(s for s in seeds if s.get('quality') == 'ok' and 'speed_gap' in V.seed_families(s))
        sc, _ = V.build_variant(self.scene, seed, 'speed_gap', {'speed_scale': 1.3, 'time_offset_s': -0.4})
        valid, checks, _, xml = V.validate(self.scene, sc)
        R.assign_vertices(sc, 'sed', 0.05)
        path = self.dir / 'variant.xosc'
        text = R.xosc_document(sc)
        path.write_text(text, encoding='utf-8')
        self.assertTrue(R.xsd_validate(text)[0])
        played, msg = R.esmini_replay(path)
        self.assertIsNotNone(played, msg)
        self.assertLess(R.trajectory_error(sc, played)['ade'], MAX_REPLAY_ADE)


RERUN_PY = next((p for p in (ROOT / '.rerun-venv/Scripts/python.exe', Path('D:/detected/.rerun-venv/Scripts/python.exe')) if p.exists()), None)


@unittest.skipUnless(RERUN_PY, '.rerun-venv (rerun-sdk 0.28.2) not installed')
class RerunOverlay(unittest.TestCase):
    def test_compare_rrd_builds(self):
        import json
        import subprocess
        tr = lambda x0: {'t': [0.0, 1.0, 2.0], 'xy': [[x0, 0.0], [x0 + 10, 0.0], [x0 + 20, 0.0]]}
        data = {'video_id': 't', 'title': 'test', 'duration_s': 2.0, 'road': {'lines': [[[0, -2], [30, -2]]], 'ego_lane_center': [[0, 0], [30, 0]]},
                'real': {'Ego': {'cls': -1, **tr(0)}, 'car_1': {'cls': 2, **tr(15)}}, 'replay': {'Ego': tr(0), 'car_1': tr(15)},
                'error': {'pilot_sed5cm': {'t': [0.0, 1.0], 'mean_m': [0.01, 0.02]}, 'baseline_1hz': {'t': [0.0, 1.0], 'mean_m': [0.2, 0.3]}},
                'variants': [{'name': 'auto_near_miss', 'tier': 'near_miss', 'label': 'x', 't0': 0.0, **tr(12),
                              'ttc': {'t': [0.0, 1.0, 2.0], 'after': [3.0, 1.2, None], 'before': [5.0, 4.0, None]}}]}
        with tempfile.TemporaryDirectory() as tmp:
            src, dst = Path(tmp) / 'c.json', Path(tmp) / 'c.rrd'
            src.write_text(json.dumps(data), encoding='utf-8')
            run = subprocess.run([str(RERUN_PY), str(ROOT / 'backend' / 'scenario_rerun.py'), str(src), str(dst)], capture_output=True, text=True, timeout=120)
            self.assertEqual(run.returncode, 0, run.stderr[-400:])
            self.assertGreater(dst.stat().st_size, 1000)


if __name__ == '__main__':
    unittest.main()
