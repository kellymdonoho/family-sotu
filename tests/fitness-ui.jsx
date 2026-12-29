import React from "react";
import { createRoot } from "react-dom/client";
import { signInWithCustomToken, signOut } from "firebase/auth";
import { auth } from "../src/firebase";
import App from "../src/App";
import "../src/index.css";

if (!import.meta.env.DEV || import.meta.env.VITE_USE_EMULATORS !== "true"
  || auth.app.options.projectId !== "demo-sotu-rules") throw new Error("Emulator-only test entry");

const accounts = {
  Owner: "8FIUQTF9d7MQFa855oNpiTfwwCz1",
  Partner: "J5wNTDQhHlNvXe7Y5HSUg2V44bd2",
  Calendar: "Kxq3pJjydkestKZcNOP71JXk2eT2",
};
const b64 = (value) => btoa(JSON.stringify(value)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
for (const [label, uid] of Object.entries(accounts)) {
  const button = document.createElement("button");
  button.textContent = `Emulator: ${label}`;
  button.style.cssText = "padding:8px;border:1px solid #ccc;font-size:12px";
  button.onclick = () => signInWithCustomToken(auth, `${b64({ alg: "none", typ: "JWT" })}.${b64({
    iss: "emulator@example.invalid", sub: "emulator@example.invalid",
    aud: "https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit",
    uid, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600,
  })}.`);
  document.getElementById("test-auth").appendChild(button);
}
const signOutButton = document.createElement("button");
signOutButton.textContent = "Emulator: Sign out";
signOutButton.style.cssText = "padding:8px;border:1px solid #ccc;font-size:12px";
signOutButton.onclick = () => signOut(auth);
document.getElementById("test-auth").appendChild(signOutButton);
createRoot(document.getElementById("root")).render(<App />);
