// js/firebase-config.js
//
// Configuração central do Firebase.
//
// Nenhuma configuração de produção fica versionada: no deploy ela vem do
// endpoint /api/firebase-config, alimentado pelas variáveis de ambiente da
// Vercel. Para desenvolvimento local sem Vercel, o modo emulador utiliza uma
// configuração local fictícia (demo-labtrack) antes da chamada HTTP.

import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  connectAuthEmulator,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore,
  connectFirestoreEmulator,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const isLocalhost = ["localhost", "127.0.0.1"].includes(window.location.hostname);
if (isLocalhost && new URLSearchParams(window.location.search).get("emulator") === "1") {
  localStorage.setItem("USE_FIREBASE_EMULATOR", "true");
}

const useEmulator =
  Boolean(window.USE_FIREBASE_EMULATOR) ||
  localStorage.getItem("USE_FIREBASE_EMULATOR") === "true";

async function resolveFirebaseConfig() {
  if (useEmulator) {
    return {
      apiKey: "demo-labtrack-local-key",
      authDomain: "localhost",
      projectId: window.FIREBASE_EMULATOR_PROJECT_ID || "demo-labtrack",
      storageBucket: "demo-labtrack.appspot.com",
      messagingSenderId: "000000000000",
      appId: "1:000000000000:web:demolabtrack",
    };
  }

  const response = await fetch("/api/firebase-config", { cache: "no-store" });
  if (!response.ok) {
    throw new Error("Não foi possível carregar a configuração do Firebase.");
  }

  const config = await response.json();
  const requiredConfigKeys = [
    "apiKey",
    "authDomain",
    "projectId",
    "storageBucket",
    "messagingSenderId",
    "appId",
  ];
  if (!requiredConfigKeys.every((key) => typeof config[key] === "string" && config[key])) {
    throw new Error("A configuração do Firebase está incompleta.");
  }

  return config;
}

export const firebaseConfig = await resolveFirebaseConfig();

// Segundo app do Firebase, usado apenas para o admin criar novos usuários
// sem perder a própria sessão logada (ver js/admin-users.js).
const SECONDARY_APP_NAME = "labtrack-secondary";

export const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const secondaryApp = getApps().some((a) => a.name === SECONDARY_APP_NAME)
  ? getApp(SECONDARY_APP_NAME)
  : initializeApp(firebaseConfig, SECONDARY_APP_NAME);

export const auth = getAuth(app);
export const secondaryAuth = getAuth(secondaryApp);
export const db = getFirestore(app);

if (useEmulator) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectAuthEmulator(secondaryAuth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
}
