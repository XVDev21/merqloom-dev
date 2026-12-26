# VIS-02 · local review galleries and progress index

`scripts/visual-progress.mjs` turns manifests into a private, static review page per pull request and one progress index. No dependencies, no script in the pages, nothing uploaded.

## Use

```
node scripts/visual-progress.mjs --captures <captures folder> --out <new folder> <manifest.json>...
```

Example, from the primary checkout's handoffs folder:

```
node ~/merqloom-vis02/scripts/visual-progress.mjs --captures . \
  --out vis-02-sample-20261226/gallery \
  vis-02-sample-20261226/manifests/dx-p-supplier.json \
  vis-02-sample-20261226/manifests/dx-2-store.json \
  vis-02-sample-20261226/manifests/ci-t.json
```

Open `<out>/index.html` from disk. The folder is self-contained and can be moved.

## Manifest

```json
{
  "id": "dx-2-store", "title": "Storefront", "pr": 171,
  "base": "84fe1ef", "tested": "9e48fbd", "status": "merged",
  "environment": "Disposable stack", "data": "Synthetic catalog and carts",
  "outcome": "What someone can now see or do.",
  "limits": ["What was not checked."],
  "decision": "What is needed from the owner.",
  "pages": [{ "id": "catalog", "label": "Catalog",
    "before": "dx-2-shots-before-x/{width}-{theme}-catalog.png",
    "after": "dx-2-shots-after-y/{width}-{theme}-catalog.png" }],
  "states": [{ "label": "200% text", "after": "folder/name.png" }],
  "measures": [{ "label": "Test files run", "before": "16", "after": "52", "source": "CI-OFFLINE.md" }]
}
```

- Optional: `density`, `pr`, `head`, `pages`, `states`, `measures`, and `before`. At least one of the last three lists must have something.
- `status` is `proposed`, `captured`, `verified`, `merged` or `live`, and is shown as the manifest's claim. There is no `approved`.
- A page path must contain both `{width}` (320, 390, 768, 1280, 1440) and `{theme}` (light, dark, system), in any order, which fits the DX naming. Page ids are unique, and no file is named twice across pages and sides.
- A single picture goes under `states`, without placeholders. A declared `before` or `after` that is empty is refused, never dropped.
- A page picture must be exactly as wide as its width. For captures at 2 or 3 device pixels per CSS pixel, set `density` to 2 or 3; the page says so. States have no declared width and are not checked.
- A picture that is not there is listed as missing, per page and side, with the path it was expected at (also printed by the command). A page without `before` says it is a new screen. A `head` that differs from `tested` asks for recapture.

## What it refuses

Nothing is written when any of these is found: a path that is absolute or leaves the captures folder, a symbolic link anywhere on the way to a picture or to the output folder (give real paths), a page picture of the wrong width, a file that is not a `.png` with a PNG signature or is over 20 MB, an unknown field, a bad id, status or SHA, text or a picture path that looks like a key, token, session value, password or email address, two manifests with one id, an existing output folder, or output inside a git work tree (under `.git` is allowed).

## Limits

- It cannot see what a picture shows. Whoever writes the manifest looks at the pictures first.
- The secret check is a last catch for pasted text, not a guarantee.
- It records no approval and checks nothing about the revisions or results a manifest states.
- The index holds the manifests named in that run. To add a review, run again with all of them into a new folder.
- The filters use CSS `:has`, so they need a current browser; without it every picture shows.

## Checks

- `scripts/visual-progress.test.mjs`, 11 tests on synthetic pictures: the first 6 failed first (no builder), and the 5 added after review failed first too. The offline step added by CI-T picks it up by itself.
- Sample built from earlier synthetic captures: 138 pictures, three reviews, under `.git/merqloom-handoffs/vis-02-sample-20261226/` (`gallery` from the first version, `gallery-r1` after the review fixes, same counts).
- Chromium in a throwaway container without network, on that sample: no page overflow at 320, 390, 768, 1280 and 1440; width, appearance and status filters work, by keyboard too, with a visible focus ring; 0 of 90 storefront images broken; no console errors after fixing the empty favicon being blocked by the page's own policy. File access was allowed in that container's browser only.
- Seen and fixed: the index table broke words letter by letter at 320 px; it now keeps words and scrolls.
- Not checked: dark appearance of the gallery pages themselves (they are light only), 200% text on these pages, other browsers.

## Rollback

Revert the pull request. Delete any gallery folder you no longer want; nothing else refers to it.
