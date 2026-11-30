// Created at: 2026-11-30 09:16
import { describe, it, expect, beforeEach } from "vitest";
import { StorageService, STORAGE_KEYS } from "../../../src/services/storage/StorageService.js";
import { formatLocalSaveTime, updateLocalSaveTimestampUI } from "../../../src/ui/storage/LocalSaveBalloon.js";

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

  it("deve restaurar também customHorarios e conteudoProgramatico no importCompleteBackup", () => {
    const ok = service.importCompleteBackup({
      customHorarios: ["08:00 - 12:00"],
      conteudoProgramatico: { T1: "Conteúdo A" }
    });
    expect(ok).toBe(true);
    expect(service.get(STORAGE_KEYS.HORARIOS)).toEqual(["08:00 - 12:00"]);
    expect(service.get(STORAGE_KEYS.CONTEUDO)).toEqual({ T1: "Conteúdo A" });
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
