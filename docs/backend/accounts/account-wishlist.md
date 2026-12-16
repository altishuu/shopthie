# Customer saved items

The browser wishlist and demo bag still use their original local storage. With account saves
enabled, storefront hearts, `/wishlist` and Settings → Saved items use the same account list
for a verified, provisioned Customer with a live session. Private saves never enter browser
storage. Only guests edit the browser list in this mode. Pending MFA, denied access and failed
reads disable saving rather than silently switching to local storage. With the web gate off,
the shop stays browser-only and the account editor is unavailable.

Nothing copies on sign-in. **Import browser wishlist** copies up to 20 visible product IDs in a
single request, without changing the browser list or the bag. Review each group separately;
there is no automatic follow-up write. The database ignores duplicate,
unknown and hidden IDs; previously removed account items stay removed on import. A deliberate
individual save can add one back. A saved item that becomes hidden stays in the account but is not
returned while hidden. Writes use the observed book revision and session; a conflict or session
change refreshes the view without retrying the write.

The forward migration leaves `account_wishlist` disabled. The web slice also requires managed
catalog mode and `SHOPTHIE_ACCOUNT_WISHLIST=1`. This change does not enable either gate.
The private response is not cached or included in storefront HTML. The JavaScript client checks
again on pathname changes, focus, visibility return and history restoration. Entering or leaving
the sign-in form also asks other tabs to recheck via BroadcastChannel where available. No account
information is sent over that channel. The client does not poll
for background session or wishlist changes. Settings edits bind to the current subject and
revision. Returning through history reloads private settings rather than restoring old drafts.

Local synthetic verification:

```sh
node --test tests/backend/database-wishlist.test.ts tests/unit/wishlist-model.test.ts
SHOPTHIE_WORKSPACE_BROWSER_TEST=1 SHOPTHIE_WISHLIST_BROWSER_TEST=1 npx --no-install playwright test --config playwright.catalog.config.ts settings.spec.ts account-wishlist.spec.ts workspaces.spec.ts
```
