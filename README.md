# ClayMates — 3D Character Maker with Animations

**Live:** https://claymates.fun/

A browser-based maker for cute, chunky 3D characters. Pick a shape, material, face, emotion, limbs and accessories, and the character comes alive with ready-made animations.

![three.js](https://img.shields.io/badge/three.js-r170-black) ![vite](https://img.shields.io/badge/vite-5-646cff)

## Features

- **10 body shapes**: ball, drop, bean, cube, triangle, pin, heart, cloud, star, ghost. Every shape is an SDF (signed distance field), so it can be reshaped smoothly: width, height, depth and taper.
- **4 materials**: matte, glossy, glow (two-colour gradient with a soft halo) and plush (real fur via shell rendering).
- **Soft shadow** under the character that follows its steps and jumps; it can be switched off and is kept in exports.
- **Arms and legs** are single smooth shapes that lie along the body; both can be moved away from it so they float, and each can have its own material (smooth arms on a plush body, for example).
- **Face**: 5 eye styles, brows, mouth, blush, eye shine; the eyes follow the cursor and blink. Eyes, brows and the mouth can each be raised (3D) or drawn flat on the body.
- **11 emotions** with smooth transitions, from happy and silly to sleepy and dizzy.
- **16 animations**: idle, bounce, wave, dance, walk, spin, nod, nope, look around, talk, cheer, six seven, jelly, shy, float, sleep.
- **Accessories**: beret, cap, party hat, crown, halo, bow, sprout, antenna, bunny and cat ears; three kinds of glasses; tie, bow tie, scarf. Ears, antennas and sprouts sway with inertia.
- **Export**: square PNG 2048×2048 with a transparent background, seamless looping video 1440×1440 at 60 fps as WebM (transparent) or MP4, a shareable link (the whole character lives in the URL) and **Export code**: a ready-to-paste HTML `<iframe>` or React component that puts the animated character on any website (fluid: it fills the width of its container), plus the raw settings as JSON.
- 9 ready-made characters and a "Random" button.

## Run locally

```bash
npm install
npm run dev
```

Open http://localhost:5173.

Saved changes show up in the open page on their own, without refreshing:

- CSS is swapped live.
- Changes to the character code (`character.js`, `limbs.js`, `face.js`, `sdf.js`, `mesher.js`, `materials.js`, `animations.js`), the settings panel (`ui.js`), the presets, the glow halo, the shadow (`shadow.js`), the roadmap (`roadmap.js`) and the «i» badge (`about.js`) are swapped into the running page. The character rebuilds in place and keeps its settings, the camera angle and the panel.
- Any other file reloads the page by itself, and it comes back as it was: same character, camera angle, panel tab and scroll, the roadmap still open if it was, and no intro animation.

- Production build: `npm run build` (output in `dist/`).
- Publish to GitHub Pages: `npm run deploy` (builds and pushes `dist/` to the `gh-pages` branch).

## How it works

| File | What's inside |
|---|---|
| `src/sdf.js` | SDF primitives, shape catalogue, deformations, surface tracing to place the face and accessories |
| `src/mesher.js` | Surface Nets: turns the SDF into a smooth mesh, gradient normals, baked ambient occlusion |
| `src/materials.js` | Shader materials: matte, glossy, glow, plush fur |
| `src/halo.js` | Screen-space glow halo for the glow material |
| `src/face.js` | Flat eyes and brows that bend with the body, the flat and the raised mouth |
| `src/character.js` | Character assembly: body, eyes, mouth, arms, legs, accessories, blinking, particles |
| `src/animations.js` | Emotions and pose generators for the animations |
| `src/ui.js`, `src/presets.js` | Settings panel and ready-made characters |
| `src/main.js` | Renderer, camera, exports, URL state |
| `src/roadmap.js`, `src/roadmap.css` | Roadmap (opens from the «i» badge). Edit `DONE` to change the steps (oldest first, add new ones at the end; the «Your ideas» block always comes first); each step can show a character: a preset name, a share link from the site or a settings object |
| `src/embedmodal.js` | “Export code” dialog: HTML / React embed code and JSON settings, with line numbers and syntax highlighting |
