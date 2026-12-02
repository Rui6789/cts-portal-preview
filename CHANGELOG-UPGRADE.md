# Upgrade changelog

## Multi-user workflow
- Added admin-provisioned user accounts (no self-registration).
- Added ordinary-user sign-in and account page at `/account`.
- Added per-tool owner metadata and pending/approved/rejected review state.
- Added owner-scoped tool submission, editing, deletion and PDF attachment endpoints.
- Added admin account activation controls and pending-submission review UI.
- Added multiple PDF attachments per tool and public attachment links on published tool pages.
- Existing tools are migrated as approved so the original public library remains visible.

## Deployment caveat
This is an application-layer upgrade on the original Flask runtime. It is not yet a native Cloudflare Workers/D1/R2 port. See `UPGRADE-README.md` before deployment.
