(() => {
  "use strict";
  const storageKey = "pormenor.auth.session.v2";
  const allowedRoles = new Set(["admin", "operator", "observer"]);

  function getSession() {
    try {
      const session = JSON.parse(sessionStorage.getItem(storageKey) || "null");
      if (!session || typeof session.accessToken !== "string" || !/^[a-f0-9]{64}$/i.test(session.accessToken) ||
          !allowedRoles.has(session.role) || !Number.isFinite(session.expiresAt) || session.expiresAt <= Date.now()) {
        sessionStorage.removeItem(storageKey);
        return null;
      }
      return session;
    } catch {
      sessionStorage.removeItem(storageKey);
      return null;
    }
  }

  function startSession(payload) {
    const user = payload && payload.user;
    const expiresAt = Date.parse(payload && payload.expires_at);
    if (!payload || typeof payload.access_token !== "string" || !/^[a-f0-9]{64}$/i.test(payload.access_token) ||
        !user || !allowedRoles.has(user.role) || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      throw new Error("A central retornou uma sessão inválida. Tente entrar novamente.");
    }
    const session = {
      accessToken: payload.access_token,
      userId: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      roleLabel: user.roleLabel,
      initials: user.initials,
      expiresAt,
    };
    sessionStorage.setItem(storageKey, JSON.stringify(session));
    return session;
  }

  function getAccessToken() {
    const session = getSession();
    return session ? session.accessToken : "";
  }

  function endSession() {
    sessionStorage.removeItem(storageKey);
  }

  window.PormenorAuth = { getSession, getAccessToken, startSession, endSession };

  if (document.documentElement.dataset.requiresAuth === "true" && !getSession()) {
    window.location.replace("/login.html");
  }
})();
