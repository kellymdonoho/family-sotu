// Shared server-side login check. Files prefixed with "_" are not exposed as routes.
// Verifies the Firebase ID token sent by the app and maps the account ID to a role.

import { createRemoteJWKSet, jwtVerify } from "jose";

const PROJECT_ID = "family-sotu";

// Account IDs are fixed per Firebase account, unlike email addresses.
// Keep in sync with firestore.rules.
const ROLE_BY_UID = {
  "8FIUQTF9d7MQFa855oNpiTfwwCz1": "parent",   // Kelly
  "J5wNTDQhHlNvXe7Y5HSUg2V44bd2": "parent",   // Kevin
  "Kxq3pJjydkestKZcNOP71JXk2eT2": "calendar", // Nana
};

const JWKS = createRemoteJWKSet(new URL(
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"
));

export async function verifyRequest(req) {
  const header = req.headers?.authorization || "";
  const match = header.match(/^Bearer (.+)$/);
  if (!match) return null;
  try {
    const { payload } = await jwtVerify(match[1], JWKS, {
      issuer: `https://securetoken.google.com/${PROJECT_ID}`,
      audience: PROJECT_ID,
      algorithms: ["RS256"],
    });
    const role = typeof payload.sub === "string" ? ROLE_BY_UID[payload.sub] : undefined;
    if (!role || payload.email_verified !== true) return null;
    return { uid: payload.sub, role };
  } catch {
    return null;
  }
}

// Returns the caller ({ uid, role }) or sends 401/403 and returns null.
// allowedRoles: e.g. ["parent"] or ["parent", "calendar"].
export async function requireUser(req, res, allowedRoles) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Vary", "Authorization");
  const user = await verifyRequest(req);
  if (!user) {
    res.status(401).json({ error: "Not authorized" });
    return null;
  }
  if (!allowedRoles.includes(user.role)) {
    res.status(403).json({ error: "Not authorized" });
    return null;
  }
  return user;
}

export const ALL_FAMILY = ["parent", "calendar"];
export const PARENTS_ONLY = ["parent"];
