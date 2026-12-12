# Shop guide and Platform perspectives

The landing FAQ leads to the getting-started guide at `/help`. Merchant chapters cover setup and stock. Buyer chapters cover shopping and checkout. Each chapter has its own URL, document title, table of contents and adjacent-chapter links. An unknown chapter serves a readable HTTP 404 with a link to the guide index.

Two firsthand team reviews use illustrated avatars and native radio pagination. The buttons support keyboard arrows and work without JavaScript. Both the page turn and chapter entrance respect reduced motion. Theme preferences apply across the guide.

| Render | Product team reviews | Help center |
| --- | --- | --- |
| Desktop light | [Reviews](reviews-1440.jpg) | [Guide](help-1440.jpg) |
| Phone dark | [Reviews](reviews-390.jpg) | [Guide](help-390.jpg) |

Playwright CLI covered 320, 390 and 1440 px, both review pages, keyboard pagination, the landing FAQ link, all four chapters, previous navigation and a separate JavaScript-disabled session. Axe scanned the desktop light and phone dark guide. The Studio smoke additionally checked five widths, reduced motion, keyboard menus and delayed Store navigation.

At the order-study/reviews, reviews/FAQ and FAQ/footer boundaries, adjacent screenshot rows at three horizontal positions differed by at most one level per RGB channel in both themes at 1440 px. The full landing canvas paints the gradients, so the folds do not depend on section heights.

Independent review prompted two corrections. The native pagination inputs now cover their actual visible labels, and the 404 response includes the help recovery link in the initial HTML. The browser and public-copy regressions cover those cases.
