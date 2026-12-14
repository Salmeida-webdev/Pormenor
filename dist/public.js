(() => {
  "use strict";
  const accessProfiles = {
    admin: { email: "admin@pormenor.test", password: "Admin@Pormenor26" },
    operator: { email: "operacao@pormenor.test", password: "Operacao@Pormenor26" },
    observer: { email: "observador@pormenor.test", password: "Observador@Pormenor26" },
  };
  const API = window.PORMENOR_API_BASE || "";
  const menuButton = document.querySelector("#menu-toggle");
  const nav = document.querySelector("#primary-nav");
  if (menuButton && nav) {
    menuButton.addEventListener("click", () => {
      const open = menuButton.getAttribute("aria-expanded") !== "true";
      menuButton.setAttribute("aria-expanded", String(open));
      menuButton.setAttribute("aria-label", open ? "Fechar menu" : "Abrir menu");
      nav.classList.toggle("is-open", open);
    });
    nav.querySelectorAll("a").forEach((link) => link.addEventListener("click", () => {
      menuButton.setAttribute("aria-expanded", "false");
      menuButton.setAttribute("aria-label", "Abrir menu");
      nav.classList.remove("is-open");
    }));
  }

  const passwordButton = document.querySelector("#password-toggle");
  const password = document.querySelector("#login-password");
  if (passwordButton && password) {
    passwordButton.addEventListener("click", () => {
      const show = password.type === "password";
      password.type = show ? "text" : "password";
      passwordButton.textContent = show ? "Ocultar" : "Mostrar";
      passwordButton.setAttribute("aria-label", show ? "Ocultar senha" : "Mostrar senha");
      passwordButton.setAttribute("aria-pressed", String(show));
    });
  }

  const form = document.querySelector("#login-form");
  if (!form) return;
  const emailInput = document.querySelector("#login-email");
  const passwordInput = document.querySelector("#login-password");
  const feedback = document.querySelector("#login-feedback");
  const submitButton = form.querySelector('[type="submit"]');
  const profileButtons = [...document.querySelectorAll("[data-profile]")];
  const clearFeedback = () => {
    feedback.hidden = true;
    feedback.textContent = "";
  };
  const clearSelectedProfile = () => profileButtons.forEach((button) => button.setAttribute("aria-pressed", "false"));
  const clearInvalidState = () => {
    emailInput.removeAttribute("aria-invalid");
    passwordInput.removeAttribute("aria-invalid");
  };

  profileButtons.forEach((button) => button.addEventListener("click", () => {
    const profile = accessProfiles[button.dataset.profile];
    if (!profile) return;
    clearSelectedProfile();
    button.setAttribute("aria-pressed", "true");
    emailInput.value = profile.email;
    passwordInput.value = profile.password;
    passwordInput.type = "password";
    if (passwordButton) {
      passwordButton.textContent = "Mostrar";
      passwordButton.setAttribute("aria-label", "Mostrar senha");
      passwordButton.setAttribute("aria-pressed", "false");
    }
    clearInvalidState();
    clearFeedback();
  }));

  [emailInput, passwordInput].forEach((input) => input.addEventListener("input", () => {
    clearSelectedProfile();
    clearFeedback();
    clearInvalidState();
  }));

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity() || submitButton.disabled) return;
    const email = emailInput.value.trim().toLowerCase();
    const passwordValue = passwordInput.value;
    clearFeedback();
    clearInvalidState();
    submitButton.disabled = true;
    submitButton.setAttribute("aria-busy", "true");
    const originalLabel = submitButton.textContent;
    submitButton.textContent = "Entrando…";
    try {
      const response = await fetch(API + "/api/sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password: passwordValue }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok !== true) {
        const message = response.status === 429
          ? "Muitas tentativas seguidas. Aguarde um pouco antes de tentar novamente."
          : response.status === 401
            ? "E-mail ou senha inválidos. Confira os dados e tente novamente."
            : payload.error || "Não foi possível entrar. Tente novamente.";
        feedback.textContent = message;
        feedback.hidden = false;
        if (response.status === 401) {
          emailInput.setAttribute("aria-invalid", "true");
          passwordInput.setAttribute("aria-invalid", "true");
        }
        return;
      }
      window.PormenorAuth.startSession(payload);
      window.location.assign("/painel.html");
    } catch {
      feedback.textContent = "Não foi possível conectar à central. Verifique sua conexão e tente novamente.";
      feedback.hidden = false;
    } finally {
      submitButton.disabled = false;
      submitButton.removeAttribute("aria-busy");
      submitButton.textContent = originalLabel;
    }
  });
})();
