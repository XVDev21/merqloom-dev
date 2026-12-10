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

The first Tab focused Skip to content. Escape closed the mobile menu. Search reached the empty-results recovery and the Walnut selector revealed its recorded price. Changing the emulated OS palette updated System in place. An explicit override survived reload. The finish crossfade measured 230 ms normally and 0 ms under reduced motion. A head script reads the saved override before the body is parsed.

The hero image arrives over 300 ms and the apricot arc over 360 ms. Browser inspection measured both at 0 ms under reduced motion. The heading stayed fully opaque in both conditions. The standalone missing-product page returned HTTP 404, honored the saved override, and followed the system palette with JavaScript disabled. In all four combinations the first Tab reached the recovery link and Enter returned to the catalog.

A separate browser completed one Natural tray order inside the unpublished review network using a fresh PostgreSQL volume, Redis volume and test signing secret. The populated review showed PHP 460.00. Axe reported zero text-contrast violations in the six captures below.

| Order state at 390 px | Light | Dark |
| --- | --- | --- |
| Form validation | [Light](validation-light-390.jpg) | [Dark](validation-dark-390.jpg) |
| Order review | [Light](checkout-light-390.jpg) | [Dark](checkout-dark-390.jpg) |
| Confirmed receipt | [Light](confirmation-light-390.jpg) | [Dark](confirmation-dark-390.jpg) |

The total and selected finish stay visible at the decision to place an order. Baymard's checkout research supports keeping order details accessible for final review. The contrast checks use WCAG 2.2 thresholds. [Baymard payment research](https://baymard.com/blog/payment-ux) · [WCAG 2.2](https://www.w3.org/TR/WCAG22/)

The retained development storefront lacks the signing configuration needed for placement. Its local runbook covers applying the shared secret after acceptance. All order writes above used the isolated environment.
