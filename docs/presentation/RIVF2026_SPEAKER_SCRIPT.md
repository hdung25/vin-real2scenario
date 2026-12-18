# Vin-Real2Scenario — RIVF 2026 Speaker Script

**Venue:** RIVF 2026 Poster Session · Room P202 · **Language:** English
**Deck:** 12 slides · **Target length:** about 7 minutes, then Q&A and live demo
**Deck link:** https://claude.ai/artifact/LxFVCkKLm8fyZBKRYQZwDT (the same text is in each slide's speaker notes)

> Ghi chú cho đội: kịch bản viết bằng tiếng Anh đơn giản, câu ngắn, dễ nói. Số liệu trên slide khớp với README và `docs/TESTING.md`. Không cần học thuộc từng chữ: nắm ý chính in đậm của mỗi slide là đủ.

## Timing plan

| # | Slide | Time | Key message |
|---|---|---|---|
| 1 | Cover | 0:40 | Recorded traffic or a sentence → validated OpenSCENARIO |
| 2 | Motivation | 0:45 | Rare, local, error-prone scenarios |
| 3 | Contribution | 0:35 | Three inputs, one validated output |
| 4 | Pipeline | 0:45 | Five stages, runs on a 16 GB laptop GPU |
| 5 | Perception | 0:35 | 73.6% mAP@0.5, honest about weak classes |
| 6 | 3D reconstruction | 0:40 | One camera → lane-accurate 3D |
| 7 | Scenario variants | 0:45 | LLM plans, code writes XML |
| 8 | Text-to-scenario | 0:30 | Sentence → .xosc in under a second |
| 9 | Results | 0:45 | ≈1 cm, >12×, 85%, 5× |
| 10 | 3D quality | 0:30 | 4–12 px re-projection error |
| 11 | Live demo | 0:25 | Invite people to try it |
| 12 | Conclusion | 0:35 | Takeaways, next steps, thanks |
| | **Total** | **≈ 7:10** | |

---

## Slide 1 — Cover (0:40)

Good morning, everyone. We are Team SUNDAYs, and our project is **Vin-Real2Scenario**.

In one sentence: we take traffic we have already recorded — a Vietnamese dashcam video, a nuScenes driving log, or even a sentence an engineer types — and turn it into a **validated, industry-standard simulation scenario** in ASAM OpenSCENARIO 1.2.

The two pictures show the idea. On the left is a real frame from an expressway approach road in Hanoi; on the right is the same moment, rebuilt automatically as a 3D scene: the car ahead, about nine meters away, and the bus further down the road. A simulator can replay this scene, and change it.

## Slide 2 — Motivation (0:45)

Why does this matter? To prove that an ADAS or self-driving system is safe, engineers need a large library of **rare, dangerous edge cases**: a motorbike cutting in, a lead car braking hard, a pedestrian stepping out.

There are three problems. First, these events are **rare** — you drive thousands of kilometers to catch a handful. Second, public datasets are mostly Western and **do not reflect Vietnamese traffic**: dense motorcycles, mixed lanes, roundabouts. Third, writing OpenSCENARIO files **by hand** is slow and error-prone.

So our question is the one at the bottom: can we turn what we already record, and what engineers already write, into validated scenarios automatically?

## Slide 3 — Contribution (0:35)

Our contribution is one end-to-end platform with **three entry points**: international driving logs from nuScenes-mini, Vietnamese dashcam video from one ordinary camera, or simply a sentence in Vietnamese or English.

All three go through the same engine and come out in the same format: **OpenSCENARIO 1.2 with an OpenDRIVE 1.6 road**. Nothing leaves the system unless it passes three checks: the official XSD schemas, physical plausibility, and a headless replay in the esmini simulator.

## Slide 4 — Pipeline (0:45)

Here is the pipeline in five stages.
**One, perceive:** a YOLO11s detector fine-tuned for Vietnamese traffic, combined with a larger YOLO11l model, and ByteTrack to keep stable IDs.
**Two, reconstruct:** we lift the 2D detections into 3D from a single camera.
**Three, export** the trajectories to OpenSCENARIO and OpenDRIVE.
**Four, direct:** an LLM proposes new variants of the scene — I will explain how we keep that safe.
**Five, validate** every single file before release.

One practical point: all of this runs on a **consumer laptop with a 16-gigabyte GPU**.

## Slide 5 — Perception (0:35)

We fine-tuned the small YOLO11s model on Vietnamese street frames. To label efficiently, a larger YOLO11l model auto-labeled the frames, and the team reviewed them to CVAT standard.

The result is **73.6% mAP at 0.5** over seven classes. The classes that matter most for safety — people, cars, motorcycles and buses — are all **above 83%**. In orange are our weak spots, trucks and traffic lights; they are next on our labeling list.

## Slide 6 — 3D reconstruction (0:40)

The hardest part is going from one ordinary camera to a believable 3D scene. On the left is the real frame; on the right, the scene our engine rebuilt for the same moment.

Four ideas make this work. We **calibrate the camera automatically** from the width of vehicles and the horizon. We **smooth every track** with a Kalman filter and RTS smoother in road-aligned Frenet coordinates. We keep each 3D box **on the camera ray** that observed it. And we separate overlapping vehicles and play everything back smoothly at 60 hertz.

## Slide 7 — Scenario variants (0:45)

From one recorded scene we want many variants, especially dangerous ones. We use an LLM, but with a **strict division of labour**.

The LLM — Gemini 3.5 Flash — only returns a small **JSON plan with bounded parameters**. It never writes XML. **Deterministic code** turns that plan into OpenSCENARIO, and the validation gate measures the result. The measured time-to-collision goes back to the LLM, for up to three rounds.

Every variant is graded **safe, mild, or near-miss**. A valid near-miss has a time-to-collision between 0.5 and 1.5 seconds, no collision at the start, and must still be avoidable with at most 8 meters per second squared of braking.

## Slide 8 — Text-to-scenario (0:30)

The third input is plain language. An engineer types a sentence — in English, or in Vietnamese with or without accents — like "a motorbike cuts in at 40 kilometers per hour".

The studio turns it into structured parameters, shows a 3D preview, and exports the OpenSCENARIO, OpenDRIVE and JSON files — **in the browser, in 170 to 500 milliseconds**. **100%** of the outputs pass the XSD schemas and the esmini replay.

## Slide 9 — Results (0:45)

All numbers here were measured by replaying the scenarios headless in esmini.

On **nuScenes-mini**, the replay error is about **one centimeter**, on all ten scenes. On **Vietnamese video**, replay error drops by **more than twelve times**, from over twenty centimeters to about two. Through the same validation gate, valid scenarios rise from **39% to 85%**. And the LLM director gives **five times more valid near-misses** than random sampling — 55 versus 11.

In a closed-loop test with a reference ADAS — adaptive cruise, collision warning and emergency braking — there were **zero collisions caused by the system under test**.

## Slide 10 — 3D quality (0:30)

We also measured the 3D scene itself, at 60 hertz on three Hanoi videos. Overlapping vehicles went from about a quarter of the time to **almost zero**. Vehicles suddenly popping up nearby: from around thirty per video to **none**. Jitter is now physically realistic.

And the key check: when we project each 3D box back onto the video, the median error is only **four to twelve pixels**.

## Slide 11 — Live demo (0:25)

Everything is live at **vin-real2scenario.vercel.app**, and it is running here at the poster. Please try three things: watch a real drive next to its 3D twin, type your own scenario and download the file, and browse the risk-graded variants. It works in any browser, even on your phone.

## Slide 12 — Conclusion (0:35)

Three takeaways. **One pipeline** turns logs, Vietnamese video and plain text into standard scenarios. **The LLM only plans**; code and a validation gate guarantee every file. And we reach **centimeter-level replay and pixel-level 3D fidelity** on an ordinary laptop.

Next, we will add learned depth for long-range accuracy, closed-loop testing in CARLA and Autoware, and more Vietnam-specific cases such as wrong-way motorbikes and sudden U-turns.

**Thank you very much.** We are happy to take your questions and show you the demo.

---

## 60-second version (for visitors walking past the poster)

> Hi! We turn real traffic into simulation tests. You give us a dashcam video from Vietnam, a nuScenes log, or just a sentence like "a motorbike cuts in at 40 km/h". We detect and track every vehicle, rebuild the scene in 3D from a single camera, and export it as an ASAM OpenSCENARIO file. An LLM then creates safe, risky and near-miss variants — but it only plans in JSON; our code writes the XML, and every file is checked against the official schema and replayed in the esmini simulator. Replay error is about one centimeter on nuScenes, and 85% of generated scenarios pass validation. Would you like to try it?

## Q&A preparation

**Q1. Why not let the LLM write the OpenSCENARIO XML directly?**
Free-form XML from an LLM often breaks the XSD schema or produces impossible motion. Our LLM returns only a bounded JSON plan; deterministic code writes the XML, so every output is reproducible and validated. The LLM is used where it is strong: choosing meaningful variations.

**Q2. How do you get 3D distance from a single camera?**
We calibrate the camera from known vehicle widths and the horizon line (Hoiem-style IRLS), fuse several range cues, smooth tracks with Kalman + RTS in Frenet coordinates, and constrain each box to its camera ray. We check the result by projecting the 3D boxes back onto the video: median error is 3.7–11.9 px.

**Q3. What does "≈1 cm ADE" mean?**
Average displacement error between the original nuScenes trajectories and the trajectories replayed by esmini from our exported file. It measures how faithfully the scenario file reproduces the recorded motion, not detection accuracy.

**Q4. Why is truck and traffic-light accuracy low?**
Those classes are underrepresented in our 530 training frames. They matter less for our current scenario families, and they are the next priority for labeling.

**Q5. How do you define a near-miss?**
Time-to-collision between 0.5 and 1.5 s, no collision at t = 0, and the conflict must be avoidable with deceleration of at most 8 m/s². Variants outside these bounds are rejected or regraded.

**Q6. Is the system real-time?**
The web studio plays scenes at 60 Hz, and text-to-scenario takes 170–500 ms per scenario. Video processing is offline, but it runs on a consumer laptop (RTX 5080, 16 GB).

**Q7. How do you validate the scenarios?**
Three gates: the official ASAM XSD schemas (OpenSCENARIO 1.2, OpenDRIVE 1.6), kinematic plausibility checks, and a headless replay in esmini 3.12.1.

**Q8. What is the closed-loop result?**
We replayed the variants against a reference system under test with IDM-ACC, forward-collision warning and AEB. It caused zero collisions; 125 of 175 variants (71%) on the 5×5 grid were valid.

**Q9. Can it work with CARLA or other simulators?**
Yes, in principle: OpenSCENARIO 1.2 and OpenDRIVE 1.6 are the industry standards these simulators read. Closed-loop testing in CARLA and Autoware is our next step.

**Q10. What is specific to Vietnam?**
The detector is fine-tuned on Vietnamese streets with dense motorcycles; the text studio understands Vietnamese with or without accents; and our next variant families target local behavior: wrong-way motorbikes, lane splitting, sudden U-turns.

## Delivery tips

- Slides: open `RIVF2026_slides.html` (offline, in any browser) or https://vin-real2scenario.vercel.app/submission/rivf2026-slides.html. Keys: arrows to move, F full screen, N speaker notes. `RIVF2026_slides.pdf` is the backup.
- Point at the slide when you say a number: "about one centimeter — here".
- Slow down on slides 7 and 9; these are the ones reviewers remember.
- If time is short, skip slide 10 and say "details are on the poster".
- Keep the demo open on `#/nl-scenario` so a visitor can type a sentence immediately.
- Open the studio in English: `vin-real2scenario.vercel.app/?lang=en` (or click **EN** in the top bar; the choice is remembered). The whole studio, the report texts and the exported entity names switch to English.
- A sentence that always works for the demo: *"Two motorbikes cut in from the right lane while the ego drives at 40 km/h on a three-lane road in the rain."* It builds the same scene as its Vietnamese twin, *"Hai xe máy tạt đầu từ làn phải khi xe chủ chạy 40 km/h trên đường 3 làn, trời mưa."*
- The English demo video (https://vin-real2scenario.vercel.app/submission/demo-en.mp4, 2 min 55 s) can loop on a second screen at the poster.
