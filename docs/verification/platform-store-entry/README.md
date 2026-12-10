# Platform and Store visual review

Full-page captures from the shared Docker storefront at localhost:18000. Both entries use the project's own product artwork. The Platform pairs the recorded receipt with the merchant fulfillment record. The Store links into the current catalog.

| View | Light | Dark |
| --- | --- | --- |
| Platform, phone | [390 px](platform-light-390.jpg) | [390 px](platform-dark-390.jpg) |
| Platform, desktop | [1440 px](platform-light-1440.jpg) | [1440 px](platform-dark-1440.jpg) |
| Store, phone | [390 px](store-light-390.jpg) | [390 px](store-dark-390.jpg) |
| Store, desktop | [1440 px](store-light-1440.jpg) | [1440 px](store-dark-1440.jpg) |

Playwright drove Chrome at 320, 390 and 1440 px. On Platform, Store, Desk tray and the cart recovery URL, axe reported zero color-contrast violations at all 24 combinations of viewport and palette. Each document fit the viewport horizontally. These checks used the retained stack and did not place an order.

| Search field measurement at 390 px | Light | Dark |
| --- | ---: | ---: |
| Border against field | 4.25 | 5.10 |
| Focus ring against field | 8.50 | 9.39 |
| Placeholder against field | 7.73 | 9.13 |

The first Tab focused Skip to content. Escape closed the mobile menu. Search reached the empty-results recovery and the Walnut selector revealed its recorded price. Changing the emulated OS palette updated System in place. An explicit override survived reload. The finish crossfade measured 230 ms normally and 0 ms under reduced motion. A head script reads the saved override before the body is parsed. Checkout and confirmation with a populated order were outside this visual matrix.
