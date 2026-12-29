# Snow Rally

A rally game that runs in the browser. You drive one snowy stage at a time against the clock, or against a ghost: a recording of your best run or of someone else's. Everything you see and hear is made by code when the game starts. There are no image or sound files.

## What you need

- A browser with WebGPU: current Chrome or Edge on Windows, macOS, ChromeOS and Android, Safari 26 or later, or Firefox 141 or later on Windows. It has mostly been tested in Chrome on a Mac.
- A keyboard or a gamepad. There are no touch controls, so a phone or tablet needs one connected.
- A reasonably recent graphics card. Laptops with built-in graphics should use the Low or Medium quality setting.
- Node.js 22.12 or later, to run it from this folder or to build it.

## Run it

```
npm install
npm run dev
```

Open the address it prints. `npm test` runs the tests.

## Build it

```
npm run build
npx vite preview
```

The build goes into `dist`. Any web server can serve that folder, from any path. Opening `index.html` as a file does not work, and browsers only allow WebGPU on `https` or `localhost`.

## Controls

| Action | Keyboard | Gamepad |
| --- | --- | --- |
| Accelerate, brake and reverse | W S, or up and down | RT LT |
| Steer | A D, or left and right | Left stick |
| Handbrake | Space | A |
| Back to the road, 3 seconds added | R | Y |
| Restart | Backspace | Back |
| Camera | C | X |
| Pause | Esc | Start |
| Mute | M | |
| Hide the interface | H | |

For a hairpin, brake first, turn in with a tap of the handbrake, then get back on the power and steer the slide out.

## Pace notes

The signs at the top of the screen tell you about the next bends. The number is how tight the bend is: 1 is a hairpin and 6 is nearly flat out.

## Stage codes

Each stage is made from its code. Pick one of the three on the menu, or type any word of up to 24 characters. The same code always gives the same stage, on every computer, so you can send a friend a word to race on. Capitals and extra spaces make no difference.

A link with `?stage=your-code` on the end opens the game on that stage.

## Swap ghosts

1. Finish a stage, then choose Export best on the menu or Export ghost on the results screen. You get a small `.json` file.
2. Send it to someone.
3. They choose Import ghost on the menu and pick the file, then race against you. If the ghost is for another stage, the menu offers to take them there.

Best times, ghosts and settings are kept in the browser. Clearing its site data deletes them.

## Sunset

The sun starts to set 30 seconds into a run, and by 70 seconds it is night, with a moon and headlights. A restart brings back the day. It makes no difference to times or ghosts. To keep the daylight, turn off Sunset during the run on the menu.

## Quality

Low, Medium and High are on the menu. They change the resolution, the number of particles, and how fine the shadows, reflections and light shafts are. Low leaves out ambient occlusion and light shafts. If the frame rate drops, the game lowers its resolution until it recovers.

These keys turn single effects on and off while you drive:

| Key | Effect |
| --- | --- |
| 1 | Procedural noise |
| 2 | Normal maps |
| 3 | Roughness maps |
| 4 | Ambient occlusion |
| 5 | HDRI sky |
| 6 | Soft shadows |
| 7 | Planar reflection |
| 8 | Subsurface scattering |
| 9 | Particles |
| 0 | Volumetric lighting |
| - | Motion blur |
| = | Colour grade |

Add `?lab` to the address for a page that shows the materials on their own.
