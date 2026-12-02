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
}

export const storageService = new StorageService();
