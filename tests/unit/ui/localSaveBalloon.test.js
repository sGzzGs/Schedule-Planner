// Created at: 2026-11-30 09:16
import { describe, it, expect, beforeEach, vi } from "vitest";
import { StorageService, STORAGE_KEYS } from "../../../src/services/storage/StorageService.js";
import { formatLocalSaveTime, updateLocalSaveTimestampUI, initLocalSaveBalloon, showLocalSaveBalloonTemporarily, hideLocalSaveBalloon } from "../../../src/ui/storage/LocalSaveBalloon.js";

describe("Sistema de Salvamento Local & Balão de Backup", () => {
  let service;

  beforeEach(() => {
    localStorage.clear();
    service = new StorageService(localStorage);
  });

  it("deve registrar o timestamp do último salvamento local ao gravar dados", () => {
    expect(service.getLastLocalSave()).toBeNull();
    service.set(STORAGE_KEYS.PARECER, "Teste de parecer");
    const lastSave = service.getLastLocalSave();
    expect(lastSave).toBeTruthy();
    expect(Number.isNaN(new Date(lastSave).getTime())).toBe(false);
  });

  it("deve delegar baixarBackupLocal e restaurarBackupLocal para a engine unificada de perfil", async () => {
    const exportMock = vi.fn();
    const importMock = vi.fn().mockResolvedValue({ ok: true, message: "Perfil restaurado!" });
    const toastMock = vi.fn();
    window.exportProfile = exportMock;
    window.importProfileFromFile = importMock;
    window.showToast = toastMock;

    initLocalSaveBalloon();

    window.baixarBackupLocal();
    expect(exportMock).toHaveBeenCalledTimes(1);

    const fakeFile = new File(["{}"], "perfil.json", { type: "application/json" });
    const fakeInput = { files: [fakeFile], value: "perfil.json" };
    await window.restaurarBackupLocal(fakeInput);

    expect(importMock).toHaveBeenCalledWith(fakeFile);
    expect(fakeInput.value).toBe("");
    expect(toastMock).toHaveBeenCalledWith("Perfil restaurado!", "success");
  });

  it("deve formatar corretamente o horário de salvamento local e atualizar o DOM", () => {
    document.body.innerHTML = `<strong id="local-save-timestamp">Ainda não registrado</strong>`;
    const iso = "2026-11-30T09:15:30.000Z";
    const formatted = formatLocalSaveTime(iso);
    expect(formatted).toContain("às");
    updateLocalSaveTimestampUI(iso);
    expect(document.getElementById("local-save-timestamp").textContent).toBe(formatted);
  });

  it("deve fechar o balão de salvamento local ao clicar no botão X ou clicar fora", () => {
    document.body.innerHTML = `
      <div id="outside-area">Fora</div>
      <div class="pixel-balloon-wrap">
        <button id="btn-local-sync-status" type="button"></button>
        <div class="pixel-balloon">
          <button id="btn-close-local-save-balloon" type="button">✕</button>
          <strong id="local-save-timestamp">Ainda não registrado</strong>
        </div>
      </div>
    `;

    initLocalSaveBalloon();

    const wrap = document.querySelector(".pixel-balloon-wrap");
    const balloon = document.querySelector(".pixel-balloon");
    const closeBtn = document.getElementById("btn-close-local-save-balloon");
    const outside = document.getElementById("outside-area");

    showLocalSaveBalloonTemporarily(4000);
    expect(wrap.classList.contains("is-balloon-visible")).toBe(true);
    expect(balloon.classList.contains("is-auto-visible")).toBe(true);

    closeBtn.click();
    expect(wrap.classList.contains("is-balloon-visible")).toBe(false);
    expect(balloon.classList.contains("is-auto-visible")).toBe(false);
    expect(wrap.classList.contains("is-balloon-dismissed")).toBe(true);

    wrap.dispatchEvent(new MouseEvent("mouseleave"));
    expect(wrap.classList.contains("is-balloon-dismissed")).toBe(false);

    showLocalSaveBalloonTemporarily(4000);
    expect(wrap.classList.contains("is-balloon-visible")).toBe(true);

    outside.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(wrap.classList.contains("is-balloon-visible")).toBe(false);
    expect(balloon.classList.contains("is-auto-visible")).toBe(false);

    hideLocalSaveBalloon();
  });
});
