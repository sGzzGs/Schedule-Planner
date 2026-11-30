// Created at: 2026-10-16 02:14
/**
 * @fileoverview Serviço unificado de persistência, sanitização e backup (LocalStorage / Memória).
 * Isola o acesso a armazenamento de toda a aplicação.
 */

export const STORAGE_KEYS = {
  MODELS: "SENAI_SAVED_MODELS",
  HORARIOS: "SENAI_CUSTOM_HORARIOS",
  TURMAS: "SENAI_COMP_TURMAS_DATA",
  PARECER: "SENAI_COMP_COORD_PARECER",
  CONTEUDO: "SENAI_COMP_CONTEUDO_DATA",
  COL_WIDTH: "SENAI_COMP_COL_ALUNO_WIDTH",
  HOLIDAYS: "senai_custom_holidays_v1",
  THEME: "theme",
  SIDEBAR_WIDTH: "senai_panels_sidebar_width",
  LAST_LOCAL_SAVE: "senai_last_local_save_at"
};

export class StorageService {
  /**
   * @param {Storage|null} [storage] - Objeto storage (padrão: window.localStorage ou fallback em memória).
   */
  constructor(storage = (typeof window !== "undefined" ? window.localStorage : null)) {
    this.memoryStore = new Map();
    this.storage = storage;
  }

  /**
   * Recupera um item parseado de JSON com fallback seguro.
   * @template T
   * @param {string} key
   * @param {T} [defaultValue=null]
   * @returns {T}
   */
  get(key, defaultValue = null) {
    try {
      if (this.storage) {
        const item = this.storage.getItem(key);
        return item !== null ? JSON.parse(item) : defaultValue;
      }
    } catch (_) {}
    return this.memoryStore.has(key) ? this.memoryStore.get(key) : defaultValue;
  }

  /**
   * Grava um valor serializado em JSON com proteção contra falhas.
   * @param {string} key
   * @param {any} value
   * @returns {boolean}
   */
  set(key, value) {
    let saved = false;
    try {
      if (this.storage) {
        this.storage.setItem(key, JSON.stringify(value));
        saved = true;
      }
    } catch (_) {}
    if (!saved) {
      this.memoryStore.set(key, value);
    }
    if (key !== STORAGE_KEYS.LAST_LOCAL_SAVE) {
      this.recordLocalSave();
    }
    return true;
  }

  /**
   * Registra o timestamp do último salvamento local no cache do navegador.
   * @param {string} [isoTimestamp]
   * @returns {string}
   */
  recordLocalSave(isoTimestamp = new Date().toISOString()) {
    try {
      if (this.storage) {
        this.storage.setItem(STORAGE_KEYS.LAST_LOCAL_SAVE, JSON.stringify(isoTimestamp));
      } else {
        this.memoryStore.set(STORAGE_KEYS.LAST_LOCAL_SAVE, isoTimestamp);
      }
    } catch (_) {
      this.memoryStore.set(STORAGE_KEYS.LAST_LOCAL_SAVE, isoTimestamp);
    }
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      try {
        window.dispatchEvent(new CustomEvent("senai:local-save", { detail: { savedAt: isoTimestamp } }));
      } catch (_) {}
    }
    return isoTimestamp;
  }

  /**
   * Retorna o timestamp ISO do último salvamento local, ou null se não houver.
   * @returns {string|null}
   */
  getLastLocalSave() {
    const raw = this.get(STORAGE_KEYS.LAST_LOCAL_SAVE, null);
    return typeof raw === "string" && raw.length > 0 ? raw : null;
  }

  /**
   * Remove uma chave do armazenamento.
   * @param {string} key
   */
  remove(key) {
    try {
      if (this.storage) {
        this.storage.removeItem(key);
      }
    } catch (_) {}
    this.memoryStore.delete(key);
  }

  // ==========================================================================
  // OPERAÇÕES DE MODELOS / PRESETS
  // ==========================================================================

  getSavedModels() {
    return this.get(STORAGE_KEYS.MODELS, {});
  }

  saveModel(name, modelData) {
    if (!name || typeof name !== "string") return false;
    const models = this.getSavedModels();
    models[name.trim()] = { ...modelData, _salvoEm: new Date().toISOString() };
    return this.set(STORAGE_KEYS.MODELS, models);
  }

  deleteModel(name) {
    if (!name) return false;
    const models = this.getSavedModels();
    if (models[name]) {
      delete models[name];
      return this.set(STORAGE_KEYS.MODELS, models);
    }
    return false;
  }

  // ==========================================================================
  // OPERAÇÕES DE TURMAS E COMPENSAÇÃO
  // ==========================================================================

  getTurmasData() {
    return this.get(STORAGE_KEYS.TURMAS, {});
  }

  saveTurmaData(turmaCode, turmaData) {
    if (!turmaCode) return false;
    const turmas = this.getTurmasData();
    turmas[turmaCode] = {
      ...turmaData,
      _atualizadoEm: new Date().toISOString()
    };
    return this.set(STORAGE_KEYS.TURMAS, turmas);
  }

  getColAlunoWidth() {
    const raw = this.get(STORAGE_KEYS.COL_WIDTH, 200);
    const num = parseInt(raw, 10);
    return (!isNaN(num) && num >= 75 && num <= 450) ? num : 200;
  }

  saveColAlunoWidth(width) {
    const num = Math.max(75, Math.min(450, parseInt(width, 10) || 200));
    return this.set(STORAGE_KEYS.COL_WIDTH, num);
  }

  // ==========================================================================
  // BACKUP CONSOLIDADO & RESTAURAÇÃO RESILIENTE
  // ==========================================================================

  exportCompleteBackup() {
    return {
      version: "3.0",
      exportedAt: new Date().toISOString(),
      savedModels: this.getSavedModels(),
      customHorarios: this.get(STORAGE_KEYS.HORARIOS, []),
      turmasCompensacao: this.getTurmasData(),
      parecerCoordenacao: this.get(STORAGE_KEYS.PARECER, ""),
      conteudoProgramatico: this.get(STORAGE_KEYS.CONTEUDO, {}),
      colAlunoWidth: this.getColAlunoWidth(),
      holidayCustomizations: this.get(STORAGE_KEYS.HOLIDAYS, { itensAdicionais: [], itensRemovidos: [] }),
      theme: this.get(STORAGE_KEYS.THEME, "solarized"),
      sidebarWidth: this.get(STORAGE_KEYS.SIDEBAR_WIDTH, 400)
    };
  }

  /**
   * Importa e mescla com resiliência um backup completo JSON sem apagar dados pré-existentes.
   * @param {Object} backupData
   * @returns {boolean}
   */
  importCompleteBackup(backupData) {
    if (!backupData || typeof backupData !== "object") return false;

    // 1. Mesclar turmas sem sobrescrever outras não conflitantes
    const novasTurmas = backupData.turmasCompensacao || backupData.turmas;
    if (novasTurmas && typeof novasTurmas === "object") {
      const turmasAtuais = this.getTurmasData();
      const mescladas = { ...turmasAtuais, ...novasTurmas };
      this.set(STORAGE_KEYS.TURMAS, mescladas);
    }

    // 2. Mesclar modelos de cronograma
    if (backupData.savedModels && typeof backupData.savedModels === "object") {
      const modelosAtuais = this.getSavedModels();
      const modelosMesclados = { ...modelosAtuais, ...backupData.savedModels };
      this.set(STORAGE_KEYS.MODELS, modelosMesclados);
    }

    // 3. Atualizar parecer da coordenação se fornecido
    if (typeof backupData.parecerCoordenacao === "string") {
      this.set(STORAGE_KEYS.PARECER, backupData.parecerCoordenacao);
    }

    // 4. Atualizar largura da coluna se fornecida
    if (backupData.colAlunoWidth) {
      this.saveColAlunoWidth(backupData.colAlunoWidth);
    }

    // 5. Atualizar customizações de feriados se fornecidas
    if (backupData.holidayCustomizations && typeof backupData.holidayCustomizations === "object") {
      this.set(STORAGE_KEYS.HOLIDAYS, backupData.holidayCustomizations);
    }

    // 6. Atualizar horários customizados se fornecidos
    if (Array.isArray(backupData.customHorarios)) {
      this.set(STORAGE_KEYS.HORARIOS, backupData.customHorarios);
    }

    // 7. Mesclar conteúdo programático se fornecido
    if (backupData.conteudoProgramatico && typeof backupData.conteudoProgramatico === "object") {
      const conteudoAtual = this.get(STORAGE_KEYS.CONTEUDO, {});
      this.set(STORAGE_KEYS.CONTEUDO, { ...conteudoAtual, ...backupData.conteudoProgramatico });
    }

    return true;
  }

  /**
   * Gera e dispara o download de um arquivo .json com o backup completo do app.
   * @returns {boolean}
   */
  downloadCompleteBackupFile() {
    if (typeof document === "undefined") return false;
    const payload = this.exportCompleteBackup();
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}`;
    const a = document.createElement("a");
    a.href = url;
    a.download = `senai-backup-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  }

  /**
   * Lê um arquivo .json selecionado pelo usuário e restaura os dados via importCompleteBackup.
   * @param {File} file
   * @returns {Promise<{ok: boolean, message: string}>}
   */
  async restoreBackupFromFile(file) {
    if (!file) return { ok: false, message: "Nenhum arquivo selecionado." };
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const ok = this.importCompleteBackup(parsed);
      if (!ok) {
        return { ok: false, message: "Arquivo de backup inválido ou incompatível." };
      }
      return { ok: true, message: "Backup restaurado com sucesso! Recarregando..." };
    } catch (err) {
      return { ok: false, message: "Erro ao ler o arquivo JSON de backup." };
    }
  }
}

export const storageService = new StorageService();
