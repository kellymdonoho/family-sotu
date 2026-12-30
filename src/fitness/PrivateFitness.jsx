import { useEffect, useState } from "react";
import { deleteApp, getApp, initializeApp } from "firebase/app";
import { initializeAuth, inMemoryPersistence, updateCurrentUser } from "firebase/auth";
import { connectFirestoreEmulator, initializeFirestore, memoryLocalCache, terminate } from "firebase/firestore";
import FitnessTab from "./FitnessTab";

export default function PrivateFitness({ user }) {
  const [client, setClient] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    const app = initializeApp(getApp().options, `fitness-${crypto.randomUUID()}`);
    const auth = initializeAuth(app, { persistence: inMemoryPersistence });
    const db = initializeFirestore(app, { localCache: memoryLocalCache() });
    if (import.meta.env.DEV && import.meta.env.VITE_USE_EMULATORS === "true") {
      connectFirestoreEmulator(db, "127.0.0.1", 8080);
    }
    updateCurrentUser(auth, user).then(() => {
      if (active) setClient({ db, uid: user.uid, getToken: () => auth.currentUser.getIdToken() });
    }).catch(() => { if (active) setFailed(true); });
    return () => {
      active = false;
      // Discard the private SDK instance, including its memory cache and pending
      // writes. The shared family database must keep its own connection.
      void terminate(db).finally(() => deleteApp(app)).catch(() => {});
    };
  }, [user.uid]);

  if (failed) return <p role="alert">Could not open Fitness. Please try again.</p>;
  if (!client) return <p className="text-sm text-stone-500 py-8 text-center">Opening Fitness...</p>;
  return <FitnessTab {...client} />;
}
