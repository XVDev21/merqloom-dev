# UX-003 Desk Tray · isolated review proof

Open the [Desk Tray 3D study](http://localhost:18000/review/desk-tray-3d/index.html) through the existing Merqloom development Compose stack. The storefront mounts this directory read-only at that path. The Natural/Walnut radios and static angles work without JavaScript. The browser loads the viewer script and model on activation of **View in 3D**. The interactive study provides pointer and touch orbit, keyboard arrows and buttons, reset, loading feedback, poster fallback and disposal on close or navigation. The camera moves only in response to input.

The [editable Blender source](desk-tray.blend) and [GLB](desk-tray.glb) use one original tray mesh with an open interior, rounded rim and exact 0.240 × 0.160 × 0.025 m exterior dimensions. The GLB is 47,200 bytes and includes Natural and Walnut material variants on the same geometry. The static posters are Blender renders of the same mesh and materials. Surfaces in the GLB are simple PBR colors; unlike the 2D catalog illustration, they do not attempt a wood-grain texture.

Regenerate the Blender source, renders and unmodified GLB with `blender -b --factory-startup --python scripts/ux003-render.py`; then run `python3 scripts/ux003-encode-media.py` to create WebP files and add the standard glTF material variants. The script uses Pillow with WebP support. The bundled spike uses Three.js 0.187.0 and GLTFLoader, bundled with esbuild 0.28.2 from an isolated installation; its [MIT license](THREE-LICENSE.txt) is included. To rebuild the review-only module without changing the application lockfile:

```bash
npm install --prefix .cache/ux003/viewer --no-save --no-package-lock --ignore-scripts three@0.187.0 esbuild@0.28.2
NODE_PATH="$PWD/.cache/ux003/viewer/node_modules" .cache/ux003/viewer/node_modules/.bin/esbuild docs/design/ux003-3d/viewer-source.js --bundle --format=esm --minify --outfile=docs/design/ux003-3d/viewer.bundle.js
python3 scripts/ux003-clean-viewer.py
```

The static alternatives cost far less transfer and retain their value without WebGL. The spike demonstrates continuous inspection at a measurable download and GPU cost; it is not evidence that adding it to production is worthwhile. Sol owns any live dependency and interaction decision. Measurements, limitations and screenshots are in [UX-003 verification](../../verification/UX-003.md).
