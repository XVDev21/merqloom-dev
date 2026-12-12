# Platform stories and section navigation

The page opens on the fulfillment sheet and adds a photographed walkthrough before the product use cases. Clay and sage gradients connect the chapters. The large footer offers assisted merchant setup, the catalog and links back into the page. The striped M and serif wordmark carry through the shared header and browser icons.

The perspectives section includes two labeled fictional samples and one separately attributed internal account approved by Sol. Its underlying [supplier order rehearsal](../MQ-302.md) used simulated checkout and fulfillment.

| Width | Light | Dark |
| --- | --- | --- |
| Desktop, 1440 px | [Page](1440-light.jpg) | [Page](1440-dark.jpg) |
| Phone, 390 px | [Page](390-light.jpg) | [Page](390-dark.jpg) |

Playwright CLI checked both navigation links across these sizes, palettes and motion preferences. Each link reached its named section, updated the URL fragment, and used smooth scrolling or immediate positioning according to the browser preference. Axe reported no color-contrast violations at these four combinations. The existing five-width smoke covers keyboard navigation, reduced motion, delayed Store navigation and the no-JavaScript path.
