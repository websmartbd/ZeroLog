# Security Policy

## Reporting a vulnerability

Please do not open a public issue. Use **Security → Report a vulnerability** on
this GitHub repository. Include the steps to reproduce, the affected version and
the impact. Please test only with your own accounts and data, and allow time for
a fix before disclosing.

## Supported versions

Only the latest version on the main branch receives security fixes.

## What is protected

- Messages, photos, files and calls go device to device over encrypted WebRTC.
  The application server does not store them.
- Before accepting data, each side signs a random challenge with its ECDSA P-256
  device key. Connections from people who are not contacts are refused.
- Passwords and sessions are managed by Neon Auth. The server rate limits
  sign-in, sign-up and reset. A sign-out elsewhere can take up to 30 seconds to
  apply because sessions are cached.
- The server re-checks session, role and ban state on API operations.
- Linking a phone needs the one-time QR key, the same local network and approval
  on the computer. Unlinking revokes the phone.
- The server sends a Content Security Policy and other security headers. The
  policy only lets pages connect to this site and the PeerJS cloud.

## Known limitations

- **Changed identity keys are accepted silently.** If the server reports a new
  key for a contact, the app trusts it without warning. Users therefore rely on
  the server being honest and not compromised.
- **Signalling uses the public PeerJS cloud.** It does not check ZeroLog's
  accounts or bans. Its operator can see IP addresses and who connects to whom.
  Someone who knows a user's ID could claim it there and block that user from
  connecting; without the device key they cannot pass the identity check.
- **Restored history is not verified.** When you log in again, your contact's device supplies
  the chat history. It can only contain messages between the two of you, but a contact who
  wants to could present messages you never sent. Anyone who is your accepted contact and
  has the chat can also request it again after you log out.
- Direct connections reveal each person's IP address to the other.
- Chats on the device are unencrypted unless app lock is turned on.
- No independent security audit has been done.

## For operators

Keep `.env` out of Git, use long random secrets, serve only over HTTPS, keep
dependencies updated, and register the admin account before sharing the site.
