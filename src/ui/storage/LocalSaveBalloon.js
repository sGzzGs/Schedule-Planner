// Created at: 2026-11-30 09:15
/**
 * @fileoverview Gerencia o balão de salvamento local (cache do navegador),
 * exibindo o horário do último salvamento e os botões de download/restauração de backup.
 */
import { storageService } from "../../services/storage/StorageService.js";

let autoHideTimer = null;
let listenersBound = false;

function getLocalSaveElements() {
  if (typeof document === "undefined") return { wrap: null, balloon: null };
  const tsEl = document.getElementById("local-save-timestamp");
  const btnEl = document.getElementById("btn-local-sync-status");
  const balloon = tsEl?.closest(".pixel-balloon") || btnEl?.closest(".pixel-balloon-wrap")?.querySelector(".pixel-balloon") || null;
  const wrap = balloon?.closest(".pixel-balloon-wrap") || btnEl?.closest(".pixel-balloon-wrap") || null;
  return { wrap, balloon };
}

/**
 * Fecha o balão de salvamento local imediatamente, limpando foco e timers pendentes.
 * @param {{ suppressHover?: boolean }} [options]
 */
export function hideLocalSaveBalloon({ suppressHover = false } = {}) {
  if (autoHideTimer) {
    clearTimeout(autoHideTimer);
    autoHideTimer = null;
  }
  if (typeof document === "undefined") return;
  const { wrap, balloon } = getLocalSaveElements();
  if (balloon) {
    balloon.classList.remove("is-auto-visible");
    balloon.style.opacity = "";
    balloon.style.visibility = "";
    balloon.style.pointerEvents = "";
  }
  if (wrap) {
    wrap.classList.remove("is-balloon-visible");
    if (document.activeElement && wrap.contains(document.activeElement) && typeof document.activeElement.blur === "function") {
      document.activeElement.blur();
    }
    if (suppressHover) {
      wrap.classList.add("is-balloon-dismissed");
      wrap.addEventListener("mouseleave", () => {
        wrap.classList.remove("is-balloon-dismissed");
      }, { once: true });
    }
  }
}

/**
 * Formata um timestamp ISO para exibição amigável em pt-BR.
 * @param {string|null} isoString
 * @returns {string}
 */
export function formatLocalSaveTime(isoString) {
  if (!isoString) return "Ainda não registrado";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "Ainda não registrado";
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} às ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * Atualiza o texto do último salvamento local no rodapé do balão.
 * @param {string|null} [isoString]
 */
export function updateLocalSaveTimestampUI(isoString = storageService.getLastLocalSave()) {
  if (typeof document === "undefined") return;
  const el = document.getElementById("local-save-timestamp");
  if (el) {
    el.textContent = formatLocalSaveTime(isoString);
  }
}

/**
 * Exibe temporariamente o balão de salvamento local como notificação (toast)
 * e o recolhe automaticamente após alguns segundos.
 * @param {number} [durationMs=4000]
 */
export function showLocalSaveBalloonTemporarily(durationMs = 4000) {
  if (typeof document === "undefined") return;
  const { wrap, balloon } = getLocalSaveElements();
  if (!balloon) return;

  if (wrap) {
    wrap.classList.remove("is-balloon-dismissed");
    wrap.classList.add("is-balloon-visible");
  }
  balloon.classList.add("is-auto-visible");

  if (autoHideTimer) clearTimeout(autoHideTimer);
  autoHideTimer = setTimeout(() => {
    autoHideTimer = null;
    const isHovered = typeof balloon.matches === "function" && balloon.matches(":hover");
    if (isHovered && wrap) {
      wrap.addEventListener("mouseleave", () => hideLocalSaveBalloon(), { once: true });
      return;
    }
    hideLocalSaveBalloon();
  }, durationMs);
}

/**
 * Inicializa os listeners de salvamento local e expõe os handlers de backup no window.
 */
export function initLocalSaveBalloon() {
  if (typeof window === "undefined") return;

  updateLocalSaveTimestampUI();

  if (typeof document !== "undefined") {
    const closeBtn = document.getElementById("btn-close-local-save-balloon");
    if (closeBtn && !closeBtn.dataset.boundClose) {
      closeBtn.dataset.boundClose = "1";
      closeBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        hideLocalSaveBalloon({ suppressHover: true });
      });
    }
  }

  if (!listenersBound) {
    listenersBound = true;

    window.addEventListener("senai:local-save", (ev) => {
      const savedAt = ev?.detail?.savedAt || storageService.getLastLocalSave();
      updateLocalSaveTimestampUI(savedAt);
      showLocalSaveBalloonTemporarily(4000);
    });

    if (typeof document !== "undefined") {
      document.addEventListener("pointerdown", (ev) => {
        const { wrap, balloon } = getLocalSaveElements();
        if (!wrap || !balloon) return;
        const isOpen =
          wrap.classList.contains("is-balloon-visible") ||
          balloon.classList.contains("is-auto-visible") ||
          (typeof wrap.matches === "function" && (wrap.matches(":focus-within") || wrap.matches(":hover")));
        if (isOpen && !wrap.contains(ev.target)) {
          hideLocalSaveBalloon({ suppressHover: true });
        }
      });

      document.addEventListener("keydown", (ev) => {
        if (ev.key === "Escape") {
          hideLocalSaveBalloon({ suppressHover: true });
        }
      });
    }
  }

  window.hideLocalSaveBalloon = hideLocalSaveBalloon;
  window.recordLocalSave = () => storageService.recordLocalSave();

  window.baixarBackupLocal = () => {
    if (typeof window.exportProfile === "function") {
      window.exportProfile();
    }
  };

  window.restaurarBackupLocal = async (inputEl) => {
    const file = inputEl?.files?.[0];
    if (!file) return;
    const result = typeof window.importProfileFromFile === "function"
      ? await window.importProfileFromFile(file)
      : { ok: false, message: "Importador de perfil indisponível." };
    if (inputEl) inputEl.value = "";
    if (typeof window.showToast === "function") {
      window.showToast(result.message, result.ok ? "success" : "error");
    } else if (!result.ok) {
      alert(result.message);
    }
    if (result.ok) {
      storageService.recordLocalSave();
      updateLocalSaveTimestampUI();
      setTimeout(() => window.location.reload(), 1200);
    }
  };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initLocalSaveBalloon);
  } else {
    initLocalSaveBalloon();
  }
}
