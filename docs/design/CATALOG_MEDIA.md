# Catalog media provenance

Sol created three original raster illustrations for Merqloom on November 22, 2026. Each image was drawn from project-authored polygon geometry and textured procedurally with Python and Pillow, then encoded as WebP at 960 × 720 pixels. They depict fictional fixtures at illustrative scale. The product pages disclose that the visuals are illustrations and reserve the image aspect ratio. No external source imagery, fonts, logos, generative model output, or third-party artwork went into the files. The illustrations are included under the repository’s [MIT license](../../LICENSE).

| File | Fixture | Accessible description |
| --- | --- | --- |
| [tray-natural.webp](../../apps/storefront/public/catalog/tray-natural.webp) | MQ-DIRECT-TRAY | Illustration of a pale birch desk tray with a shallow raised rim |
| [tray-walnut.webp](../../apps/storefront/public/catalog/tray-walnut.webp) | MQ-DIRECT-TRAY-WALNUT | Illustration of a dark Walnut-finish desk tray with a shallow raised rim |
| [pouch-natural.webp](../../apps/storefront/public/catalog/pouch-natural.webp) | MQ-SUPPLIER-POUCH | Illustration of a natural canvas organizer pouch with a zip closure |

The variant SKU selects the matching authored tray finish. Native product and variant records supply the displayed specifications, price and stock.

Astra approved the MQ-102 image-count and motion exceptions for the two-product catalog. Catalog cards use the representative product illustration. A product detail page uses only a known variant’s illustration and reserves the same space for a neutral placeholder when no matching asset exists.

## UX-003 workspace renders

Terra authored four original product renders with Blender 5.3 using project-created geometry, procedural materials and a common 960 × 720 studio scene. No external imagery was used. The renders are illustrative, not photographs of physical inventory; product details and prices remain native Medusa values. Recreate them with `blender -b --factory-startup --python scripts/ux003-render.py` followed by `python3 scripts/ux003-encode-media.py` (Pillow with WebP support). Source and outputs are covered by the repository's MIT license.

| File | Fixture SKU | Description | Bytes |
| --- | --- | --- | ---: |
| [cable-keeper.webp](../../apps/storefront/public/catalog/cable-keeper.webp) | MQ-UX003-CABLE-KEEPER | Natural ash keeper with three grooves | 5,220 |
| [felt-desk-mat.webp](../../apps/storefront/public/catalog/felt-desk-mat.webp) | MQ-UX003-DESK-MAT | Charcoal felt mat | 5,486 |
| [pen-rest.webp](../../apps/storefront/public/catalog/pen-rest.webp) | MQ-UX003-PEN-REST | Walnut-finish birch pen rest with a long groove | 4,762 |
| [monitor-riser.webp](../../apps/storefront/public/catalog/monitor-riser.webp) | MQ-UX003-MONITOR-RISER | Natural birch riser with two supports | 5,376 |

The [isolated Desk Tray 3D study](ux003-3d/README.md) includes an original editable Blender scene, a single-mesh GLB and static Natural/Walnut renders. It is a review artifact and is not loaded by the Store.
