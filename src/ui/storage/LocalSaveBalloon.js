// Created at: 2026-11-30 09:15
/**
 * @fileoverview Gerencia o balão de salvamento local (cache do navegador),
 * exibindo o horário do último salvamento e os botões de download/restauração de backup.
 */
import { storageService } from "../../services/storage/StorageService.js";

let autoHideTimer = null;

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
  const tsEl = document.getElementById("local-save-timestamp");
  const balloon = tsEl?.closest(".pixel-balloon");
  if (!balloon) return;

  balloon.classList.add("is-auto-visible");
  balloon.style.opacity = "1";
  balloon.style.visibility = "visible";
  balloon.style.pointerEvents = "auto";

  if (autoHideTimer) clearTimeout(autoHideTimer);
  autoHideTimer = setTimeout(() => {
    if (!balloon.matches(":hover")) {
      balloon.classList.remove("is-auto-visible");
      balloon.style.opacity = "";
      balloon.style.visibility = "";
      balloon.style.pointerEvents = "";
    }
  }, durationMs);
}

/**
 * Inicializa os listeners de salvamento local e expõe os handlers de backup no window.
 */
export function initLocalSaveBalloon() {
  if (typeof window === "undefined") return;

  updateLocalSaveTimestampUI();

  window.addEventListener("senai:local-save", (ev) => {
    const savedAt = ev?.detail?.savedAt || storageService.getLastLocalSave();
    updateLocalSaveTimestampUI(savedAt);
    showLocalSaveBalloonTemporarily(4000);
  });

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
