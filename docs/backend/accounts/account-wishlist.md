# Controlled-account wishlist (B6)

The browser wishlist and demo bag still use their original local storage. Storefront hearts
always edit the browser wishlist, even while signed in. The separate account wishlist lets a
verified, provisioned Customer with a live session save or remove visible catalog products.
Opening, refocusing, or refreshing the account wishlist checks both the account and the current
catalog without changing the browser wishlist or bag.

Nothing copies on sign-in. **Import browser wishlist** copies up to 20 visible product IDs in a
single request, without changing the browser list or the bag. The database ignores duplicate,
unknown and hidden IDs; previously removed account items stay removed on import. A deliberate
individual save can add one back. A saved item that becomes hidden stays in the account but is not
returned while hidden. Writes use the observed book revision and session; a conflict or session
change refreshes the view without retrying the write.

The forward migration leaves `account_wishlist` disabled. The web slice also requires managed
catalog mode and `SHOPTHIE_ACCOUNT_WISHLIST=1`; the local browser fixture is the only place this
card opts into either wishlist gate. The private response is not cached or included in storefront
HTML. This slice uses JavaScript and does not poll for background session or wishlist changes.
No hosted migration, configuration change, public signup or live-provider acceptance is part of B6.

Local synthetic verification:

```sh
node --test tests/backend/database-wishlist.test.ts tests/unit/wishlist-model.test.ts
SHOPTHIE_WISHLIST_BROWSER_TEST=1 npx --no-install playwright test --config playwright.catalog.config.ts account-wishlist.spec.ts
```
