# Platform landing page and Appearance review

The public landing page now pairs a merchant value proposition with an illustrated fulfillment sheet, three shoppable use cases, a recorded shopper and merchant order study, assisted setup and a short FAQ. The study uses a simulated transaction. No customer endorsement was supplied.

| Render | Light | Dark | Appearance open |
| --- | --- | --- | --- |
| Desktop, 1890 px | [Page](1890-light.jpg) | [Page](1890-dark.jpg) | [Light](1890-light-appearance.jpg) · [Dark](1890-dark-appearance.jpg) |
| Phone, 390 px | [Page](390-light.jpg) | [Page](390-dark.jpg) | [Light](390-light-appearance.jpg) · [Dark](390-dark-appearance.jpg) |

The frontend designer ran axe contrast checks at both sizes and verified keyboard dismissal, outside clicks, saved choices and live system appearance across the Platform, Store and merchant entry forms. The five-width browser smoke covered reduced motion, keyboard navigation, the FAQ without JavaScript, and delayed and failed Store navigation. Astra independently checked phone theme persistence, switching across routes, system preference changes and Escape focus restoration.

Against the retained development server, five of six public-copy HTTP tests passed. The checkout response used the development cache header `no-cache, must-revalidate`. The production cache-header assertion remains in the hosted Foundation suite.

Sol's independent phone review identified overlapping header disclosures and a Store link that widened the open menu during navigation. The shared native disclosure group now keeps one panel open. The menu reserves space for its pending text. The browser smoke reproduced the overlap before the fix and passed after both corrections, including both opening orders, hit-testing, Escape focus and stable menu bounds during delayed navigation.
