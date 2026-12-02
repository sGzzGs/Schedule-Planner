// Created at: 2026-11-30 09:16
import { describe, it, expect, beforeEach, vi } from "vitest";
import { StorageService, STORAGE_KEYS } from "../../../src/services/storage/StorageService.js";
import { formatLocalSaveTime, updateLocalSaveTimestampUI, initLocalSaveBalloon } from "../../../src/ui/storage/LocalSaveBalloon.js";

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
});
