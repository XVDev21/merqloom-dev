# Merchant sales landing review

Released from `f9aa6d13251e74b9b7c2ca8472135e920aa1175e`. The expansion answers what merchants can do after registration, how the saved name works and where shoppers can explore the Store. The final signup or resume action sits above a separate footer for merchant, shopper and help routes.

## Design decisions

PartStack's live page gives one primary action clear priority and keeps utility destinations separate. FAMEConnect uses a deep field, large serif type and a horizontal carousel with adjacent and direct controls. Merqloom uses its own clay and sage palette, product photography and recorded order, with a forest invitation panel and a separate grouped footer. [PartStack](https://partstack.vercel.app/) · [FAMEConnect](https://fameconnect.onrender.com/)

The design draw informed the editorial spacing, large quotation and inverted invitation. The accepted hero remains the entry. The setup sequence comes from the verified workspace journey, and each person in the quote track is labeled an illustrative composite. The FAQ uses supported product and transaction behavior. [Claim register](../../conversion/CLAIMS_REGISTER.md) · [Merchant activation verification](../MERCHANT-ACTIVATION.md)

## Production verification

- Playwright checked 320, 390, 768, 1024 and 1440 CSS px for page overflow and pager targets. It verified all 18 distinct links and anchors in the signed-out landing markup, then exercised the separate signed-in Resume destination.
- Previous and Next moved the quote track horizontally, wrapped and announced the current position. Direct selection and native Arrow keys reached all three perspectives. The browser exposed only the active figure. The track kept its height across changes. Reduced-motion and keyboard changes were instant. Without JavaScript, numbered controls and native arrow navigation still worked.
- All five FAQ answers opened by pointer. Enter and Space exercised the native disclosure, and reduced motion removed the reveal animation. The minimum bottom inset was **23.4 CSS px** at 320, 390 and 1440 px. The measurement used the distance from the bottom of the final answer content box to the open card's outside bottom edge, with animations disabled. The card includes 22.4 CSS px of bottom padding and a 1 px border.
- Back to top restored `scrollY < 1` and brought the header back into view with and without JavaScript. The signed-out invitation opened registration. A signed-in synthetic applicant saw Resume shop setup in the invitation and merchant footer and reached onboarding.
- The isolated production storefront passed lint, strict type checking and build. The seven public-copy checks passed in the disposable production configuration. The retained development lint also scans a mounted, generated 3D bundle. The production lint reports the existing shared Appearance warning.

Astra's review caught stale tab-order and FAQ expectations in the [Studio smoke](../../../scripts/browser-smoke.js). The updated smoke reproduced a second failure under normal motion in its no-JavaScript context. Autofocusing the footer link could begin scrolling down just before Enter selected the top fragment. Smooth scrolling now applies only to scripting-enabled browsing without visible keyboard focus. The complete Studio smoke passed with setup-guide focus, all three perspectives, five FAQs, Back to top, delayed Store requests and failed-navigation recovery.

The taste inspector prompted a flat closing panel, removal of the FAQ kicker and tighter phone quote typography. The final inspection reported nine style failures and eight warnings, chiefly around the inherited editorial labels, type scale, continuous background and shadows. It also flagged outlined mobile FAQs and the absence of a scroll or video motion layer. The FAQ borders separate individually operable questions. New motion responds to visitor input.

## Rendered evidence

- [Desktop, light](desktop-light.jpg)
- Phone, dark · [Setup](phone-dark-setup.jpg) · [Perspectives](phone-dark-perspectives.jpg) · [FAQs](phone-dark-faq.jpg) · [Signup invitation](phone-dark-invitation.jpg) · [Grouped footer](phone-dark-footer.jpg)
- [Phone, signed-in Resume invitation](phone-resume.jpg)
