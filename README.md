# CORE — Living Arks of the Shattered Frontier

A 3D turn-based space strategy game built in TypeScript, Vite, and Three.js where your cities **are** colossal, modular **World-Arks** wrapped in autonomous **Intelligent Minefields**.

## Core Pillars

* **3D Visuals, 2.5D Tactical Clarity:** Full WebGL Three.js rendering with selective bloom (`EffectComposer` + `UnrealBloomPass`) across an animated clickable 3D Title Screen, a 2.5D shallow-relief Jump Lane star map, a live 3D Ark Engineering Bay, and a 2.5D Hex Tactical Combat Arena.
* **Slow Fortress Arks & Smart Minefields:** Arks are heavily armored, weak on direct offense, slow along Jump Lanes, and protected by autonomous intelligent mine swarms (*Hunter-Seeker*, *EMP*, *Flak*, *Mimic*). Early skirmishes cannot cheaply knock out an Ark; taking one down requires combined-arms sieges.
* **Modular Ark Hull Grid:** Balance **Economy** (adjacency bonuses), **Armor** (Bow/Port/Starboard/Stern directional protection), and **Mass** (Ark strategic crawl speed) on the exact same hull grid.
* **Combined-Arms Strike Fleets:** 6 specialized hull classes (*Interceptor, Frigate, Aegis Sweeper, Trench Siege Cruiser, Vanguard Carrier, Ghost Runner*) with 3 swappable tech slots.
* **Physical Stealth Espionage & Hyperspace Comms:** Pilot cloaked **Ghost Runners** directly into enemy systems to map rival Ark layouts, siphon skipped tech branches, tap harvesters, or jam smart minefields before a siege—and negotiate treaties or swap blueprints over Hyperspace Comms.
* **Original Audio, 3D Models & Art:** Generated faction portraits, World-Ark hero artwork, and PBR hull textures, high-poly sculpted GLB models (`scripts/build_blender_assets.py`), custom **Google Lyria** frontier & siege soundtracks, and trimmed **ByteDance Seed Audio** SFX (audio manifest in `public/assets/MANIFEST.json`).

## Development & Self-Hosting

```bash
npm ci           # Install locked dependencies (or npm install)
npm run dev      # Local dev server (http://localhost:5173)
npm run build    # Type-checks (tsc) and outputs static bundle to dist/
npm run preview  # Serve dist/ locally to verify the production build
```

Because `vite.config.ts` uses `base: './'`, the compiled `dist/` directory is completely self-contained (relative asset URLs, no backend required) and can be hosted directly from any static web server or subpath (Nginx, Apache, Caddy, GitHub Pages, etc.).

A standalone, self-contained illustrated field manual is also included at `docs/manual.html` (it is not copied into `dist/` automatically and can be opened directly or published alongside the game if desired).

## Controls

* **Star Map:** Left-click star to inspect; Right-click star to plot Strike Fleet route; Drag to orbit, Scroll to zoom; `Space` to End Turn; `1` Star Map / `2` Ark Bay / `M` Mute.
* **Ark Bay:** Select a module and click either a highlighted **2D Blueprint slot** or directly on the **3D Ark hull socket** to weld it in real time.
* **Tactical Combat:** Click your ship -> click cyan hexes to move -> click hostile targets in amber range to fire -> use **Aegis Sweepers** for **ECM Mine-Sweep Pulses** -> click **End Round** to resolve AI & the autonomous **Smart-Mine Swarm Phase**.
