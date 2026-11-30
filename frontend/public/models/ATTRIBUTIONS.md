# 3D Model Attribution — Phase 5E

- **Title:** Small robot crowd (animated)
- **Author:** Jungle Jim (`https://sketchfab.com/jungle_jim`)
- **Source:** `https://sketchfab.com/3d-models/small-robot-crowd-animated-4e5a434a726c4d61948ee91fc8c603a7`
- **License:** Creative Commons Attribution 4.0 International (`CC-BY-4.0` — `http://creativecommons.org/licenses/by/4.0/`)
- **Pipeline Optimization (`robot-crowd.glb`):**
  - Source raw asset (`88.42 MB`, `950,132` tris, `2,620,864` keyframes) was optimized via `scripts/optimize-crowd-glb.mjs` (`Variant E`: `dedup`, `weld`, `simplify` `0.20` preserving `Skin 0` / `932` joints, `resample` `0.001` preserving `"Crowd cheering"` `44.967s`, and `EXT_meshopt_compression` `FILTER` with 100% offline local `MeshoptDecoder`).
  - Final bundled size: **`7.88 MB` (`8,267,440 bytes`, `-91.1%`)**, `190,132` triangles, `1` Skin / `932` joints intact.
