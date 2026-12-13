# Shopthie documentation

[Run Shopthie locally](../README.md) · [Contributor rules](../AGENTS.md) · [Original frontend plan](../PLAN.md)

## Find a guide

| Task | Start here |
| --- | --- |
| Understand the product | [Project brief](project/project-brief.md) · [Decisions](project/decisions.md) · [Design direction](project/design-direction.md) |
| Configure the backend | [Supabase](setup/backend-supabase-setup.md) · [Vercel](setup/backend-vercel-setup.md) · [Database foundation](backend/backend-database-foundation.md) |
| Work on the catalog | [Catalog modes and publishing](catalog/product-catalog.md) · [Draft delegation](catalog/catalog-draft-delegation.md) · [Outage and recovery](catalog/catalog-operations.md) |
| Verify product claims and credits | [Specifications](catalog/specification-sources.md) · [Source data](catalog/catalog-sources.json) · [Asset licenses](catalog/asset-manifest.md) |
| Work on Settings | [Identity](backend/accounts/backend-identity-contract.md) · [Profiles](backend/accounts/backend-profile-contract.md) · [Addresses](backend/accounts/backend-address-contract.md) · [Wishlist](backend/accounts/account-wishlist.md) |
| Understand sign-in | [Password setup](backend/accounts/password-setup.md) · [Authenticator verification](backend/accounts/backend-mfa-contract.md) · [Public signup proposal](backend/accounts/b8-public-account-candidate.md) |
| Work on Operations | [Staff entry](backend/operations/backend-staff-entry-contract.md) · [Customer lookup](backend/operations/backend-customer-lookup-contract.md) · [Access status](backend/operations/backend-customer-status-contract.md) · [Audit history](backend/operations/backend-audit-view-contract.md) |
| Review Owner controls | [Safety](backend/owner/backend-owner-safety-contract.md) · [First-Owner setup](backend/owner/backend-owner-bootstrap-implementation-contract.md) · [Freeze rules](backend/owner/backend-owner-freeze-database.md) |

## Where documents belong

- **[Project](project/)** holds the original brief and design decisions. **[Setup](setup/)** holds environment guides. Setup instructions do not authorize hosted changes.
- **[Catalog](catalog/)** holds product guides, sources and licensing. **[Backend](backend/)** holds the [architecture](backend/backend-blueprint.md) and [plan](backend/backend-plan.md), with contracts and database notes grouped by [accounts](backend/accounts/), [operations](backend/operations/) and [Owner controls](backend/owner/).
- **[History](history/)** holds dated milestones, not current deployment status. See the [storefront handoff](history/storefront/HANDOFF.md), [phase reports](history/storefront/) and [backend progress log](history/backend/backend-progress.md).
- **[Reports](reports/)** contains machine-readable [storefront checks](reports/storefront/) and [backend reviews and results](reports/backend/). Paths embedded in old reports describe the original run. [Screenshots](screenshots/) and [motion recordings](phase-3-media/) remain in their original directories.

When moving a document, update its links and any scripts or tests that read or write it. Keep historical evidence separate from current setup instructions.
