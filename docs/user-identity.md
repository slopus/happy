# User Identity Across Systems

How a single Happy user is identified across every external service.

## Primary ID: Happy Account CUID

- **Type:** CUID (collision-resistant unique ID, string)
- **Created:** On first auth via public-key signature verification (`Account.upsert` by `publicKey`)
- **Stored:** `Account.id` in Prisma, JWT payload (`{ user: CUID }`)
- **In code:** `request.userId` on server, `sync.serverID` on mobile
- **Visible in app:** Settings > Developer > Purchases page shows `sync.serverID`

## Identity Map

```
Happy Account CUID (e.g. cm4x7k2...)
│
├─► ElevenLabs ── u_{base64url(HMAC-SHA256(CUID, MASTER_SECRET))}
│                 Derived on every request, never stored.
│                 voiceRoutes.ts:deriveElevenUserId()
│
├─✗ RevenueCat ── Not linked. Native apps use a random per-install
│                 $RCAnonymousID, kept on the phone and shared only through
│                 the store purchase (appAccountToken / obfuscatedAccountId).
│                 The server never asks RevenueCat about anyone. Happy Cloud
│                 meets the id inside the store's record when a purchase is
│                 linked (below) and discards it.
│
├─► GitHub ────── External GitHub integer ID → stored in Account.githubUserId
│                 Linked via OAuth in githubConnect.ts
│                 Also stores encrypted access token in GithubUser.token
│
└─► AI Vendors ── ServiceAccountToken { accountId: CUID, vendor, token }
   (OpenAI,       User's own API keys, encrypted at rest.
    Anthropic,    connectRoutes.ts: POST /v1/connect/:vendor/register
    Gemini)
```

## Store purchases and the Happy Cloud account

A Happy Cloud account is not the relay CUID above: it is the account behind
the person's memberships of Happy Cloud servers. An App Store or Google Play
subscription can be linked to it, so its monthly credits reach one server:

```
App Store / Google Play purchase
│
├─► RevenueCat ── the random $RCAnonymousID and the receipt. Decides `pro` and
│                 the voice hours. No Happy account of either kind.
│
└─► Happy Cloud ─ the signed transaction or purchase token, sent by the phone
                  to POST /v0/store-subscriptions/link as the signed-in member
                  │
                  ├─ kept with the account: the store's identifiers, dates
                  │  and status needed to verify, grant and refund, and the
                  │  server chosen
                  └─ discarded: appAccountToken / obfuscatedAccountId, which
                     is the $RCAnonymousID; never stored, logged or returned
```

- Until this, no Happy server knew who had bought anything. Now Happy Cloud
  knows it for a linked purchase. RevenueCat still knows no Happy account, and
  no stored record joins its customer to one.
- One subscription belongs to one Happy account. Another gets
  `409 linked_elsewhere`, which never says whose it is.
- The relay, self-hosted servers and paired computers are never sent a
  purchase.
- On the phone, what was sent is remembered only as hashes of the account and
  the store transaction.
- The phones' side: [agent-voice-call.md](agent-voice-call.md#linking-it-to-a-happy-account).

## Auth Flow

```
Client keypair (libsodium/NaCl)
  │
  ├─ sign challenge with private key
  │
  ▼
POST /v1/auth { publicKey, challenge, signature }
  │
  ├─ server verifies signature (tweetnacl)
  ├─ Account.upsert({ where: { publicKey } })  →  CUID
  ├─ auth.createToken(CUID)  →  JWT (signed with HANDY_MASTER_SECRET)
  │
  ▼
Client stores JWT, sends as Authorization header on all requests
Server extracts CUID from JWT via app.authenticate decorator
```

## Key Design Decisions

| System | ID Type | Why |
|--------|---------|-----|
| ElevenLabs | HMAC-derived | Privacy — raw Happy ID never sent to ElevenLabs |
| RevenueCat | Not linked (random per-install id) | `pro` is decided on the phone; the id is never stored beside a Happy account |
| App Store, Google Play | The store's subscription and payment ids, kept by Happy Cloud with the linked account | Monthly credits need an account to go to, once per payment, and must be refundable |
| GitHub | Stored foreign key | Enables profile linking and account recovery via OAuth |
| AI vendors | Stored encrypted | User-owned keys, need to be retrievable |

## Local Scripting

To derive an ElevenLabs user ID from a Happy CUID locally:

```python
import hmac, hashlib, base64
digest = hmac.new(MASTER_SECRET.encode(), happy_cuid.encode(), hashlib.sha256).digest()
eleven_id = "u_" + base64.b64encode(digest).decode().replace("+","-").replace("/","_").rstrip("=")
```
