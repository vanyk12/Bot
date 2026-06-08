---
name: VK Bot Admin Panel
description: Key decisions and credentials for the VK Bot Helper admin panel project
---

## Default credentials
- Admin login password: `admin123` (override with `ADMIN_SECRET` env var)
- JWT signed with `SESSION_SECRET` env var (already set) falling back to `vkbot-admin-secret`

## Required env vars for full VK bot functionality
- `VK_GROUP_TOKEN` — VK group API token (for sending messages via webhook)
- `VK_GROUP_ID` — VK group ID
- `VK_CONFIRMATION_CODE` — VK callback confirmation string
- `VK_SECRET_KEY` — optional webhook secret
- `ADMIN_SECRET` — admin panel password (defaults to `admin123`)

## Auth pattern
- JWT stored in localStorage as `admin_token`
- `setAuthTokenGetter` called in main.tsx to attach Bearer tokens to all API calls
- All admin routes protected by `requireAdmin` middleware in `artifacts/api-server/src/middleware/auth.ts`

**Why:** VK bot webhook must respond with the confirmation code to validate with VK's servers. Without VK_GROUP_TOKEN the bot receives messages but can't reply.

## DB tables
users, transactions, withdrawals, promocodes, promocode_users, shop_items, purchases
