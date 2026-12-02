# 3D Model Attribution — Phase 5E

- **Title:** Small robot crowd (animated)
- **Author:** Jungle Jim (`https://sketchfab.com/jungle_jim`)
- **Source:** `https://sketchfab.com/3d-models/small-robot-crowd-animated-4e5a434a726c4d61948ee91fc8c603a7`
- **License:** Creative Commons Attribution 4.0 International (`CC-BY-4.0` — `http://creativecommons.org/licenses/by/4.0/`)
- **Pipeline Optimization (`robot-crowd.glb`):**
  - Source raw asset (`88.42 MB`, `950,132` tris, `2,620,864` keyframes) was optimized via `scripts/optimize-crowd-glb.mjs` (`Variant E`: `dedup`, `weld`, `simplify` `0.20` preserving `Skin 0` / `932` joints, `resample` `0.001` preserving `"Crowd cheering"` `44.967s`, and `EXT_meshopt_compression` `FILTER` with 100% offline local `MeshoptDecoder`).
  - Final bundled size: **`7.88 MB` (`8,267,440 bytes`, `-91.1%`)**, `190,132` triangles, `1` Skin / `932` joints intact.

---

# 3D Model Attributions — Phase P6 (Standby CPTM)

## CPTM TUE Série 9000 (`cptm-serie-9000.glb`)
- **Title:** TUE Série 9000 (CPTM)
- **Author:** lael.eugenio (`https://sketchfab.com/lael.eugenio`)
- **Source:** `https://sketchfab.com/3d-models/tue-serie-9000-cptm-94708ba5e4464f4db9825042354bbc44`
- **License:** Creative Commons Attribution 4.0 International (`CC-BY-4.0` — `http://creativecommons.org/licenses/by/4.0/`)
- **Pipeline Optimization (`cptm-serie-9000.glb`):**
  - Optimized via `scripts/optimize-standby-glbs.mjs`: deterministic removal of 16 auxiliary Blender modeling nodes (`Cubo.009`, `Cubo.010`, `Plano`, `Plano.001`, `corte porta`, `Cubo.001`..`Cubo.016`), downsampling `4096×2048` → `1024×512` & `1024×1024` → `512×512` PNG (`69.25 MB` → `5.00 MB` VRAM, `-92.8%`), wheel base aligned at `Y=0`, semantic `light_whit`/`red_light` emissives preserved, and `EXT_meshopt_compression` (`FILTER`).
  - Final bundled size: **`0.74 MB` (`778,392 bytes`, `-86.3%`)**, `18` meshes, `13` materials, `48,150` triangles, `2.207m × 3.207m × 16.038m`.

## Train Station (`train-station.glb`)
- **Title:** Train Station
- **Author:** suveer__10 (`https://sketchfab.com/suveer__10`)
- **Source:** `https://sketchfab.com/3d-models/train-station-de048b5333964927adc7609a8e9a832b`
- **License:** Creative Commons Attribution 4.0 International (`CC-BY-4.0` — `http://creativecommons.org/licenses/by/4.0/`)
- **Pipeline Optimization (`train-station.glb`):**
  - Optimized via `scripts/optimize-standby-glbs.mjs`: scale calibration `11.5789×` matching track gauge (`0.114` → `1.32m` CPTM wheel spacing), Track 2 centered at `X=0` with rail top at `Y=0`, `flatten()` + `join()` by material reducing `745` meshes/draw calls → `5`, and `EXT_meshopt_compression` (`FILTER`).
  - Final bundled size: **`0.71 MB` (`742,400 bytes`, `-82.1%`)**, `5` meshes, `5` materials, `64,000` triangles, `33.362m × 8.808m × 52.742m`.
