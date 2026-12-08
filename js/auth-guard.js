// js/auth-guard.js
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { auth } from "./firebase-config.js";
import { getUserProfile, createUserProfile } from "./data.js";

export const FLASH_ERROR_KEY = "labtrack_flash_error";

export function consumeFlashError() {
  const msg = sessionStorage.getItem(FLASH_ERROR_KEY);
  if (msg) sessionStorage.removeItem(FLASH_ERROR_KEY);
  return msg;
}

function redirectWithNotice(targetHref, message) {
  if (message) {
    sessionStorage.setItem(FLASH_ERROR_KEY, message);
  }
  window.location.href = targetHref;
}

/**
 * Garante que existe um usuário logado e retorna o perfil dele (de users/{uid}).
 * Se não houver sessão, redireciona para login.html.
 * Se options.requireAdmin for true e o papel não for ADMIN, redireciona para index.html.
 * Se options.requireFaculty for true e o papel não for ADMIN ou DOCENTE, redireciona para index.html.
 * Se options.requireWrite for true e o papel for VISITANTE, redireciona para index.html.
 */
export function requireAuth(options = {}) {
  return new Promise((resolve) => {
    onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) {
        window.location.href = "login.html";
        return;
      }

      let profile = await loadUserProfile(firebaseUser.uid);

      if (!profile) {
        // Primeiro login após cadastro: cria o perfil com papel padrão VISITANTE via camada data.js.
        const defaultName =
          firebaseUser.displayName ||
          (firebaseUser.email ? firebaseUser.email.split("@")[0] : "Usuário");
        profile = await createUserProfile(firebaseUser.uid, {
          name: defaultName,
          email: firebaseUser.email || "",
          role: "VISITANTE",
          active: true,
        });
      }

      if (profile.active === false) {
        await signOut(auth);
        redirectWithNotice(
          "login.html",
          "Sua conta foi desativada. Fale com um administrador do laboratório."
        );
        return;
      }

      if (options.requireAdmin && profile.role !== "ADMIN") {
        redirectWithNotice("index.html", "Apenas administradores podem acessar esta página.");
        return;
      }

      if (options.requireFaculty && !["ADMIN", "DOCENTE"].includes(profile.role)) {
        redirectWithNotice(
          "index.html",
          "Apenas docentes e administradores têm permissão para esta operação."
        );
        return;
      }

      if (options.requireWrite && profile.role === "VISITANTE") {
        redirectWithNotice(
          "index.html",
          "Sua conta está em modo somente consulta (Visitante). Peça a um administrador para liberar seu perfil."
        );
        return;
      }

      resolve({ uid: firebaseUser.uid, ...profile });
    });
  });
}

export async function loadUserProfile(uid) {
  return getUserProfile(uid);
}

export async function logout() {
  await signOut(auth);
  window.location.href = "login.html";
}
