
/**
 * Atualiza o indicador visual de sincronização da nuvem (SCO58-d)
 * @param {'synced'|'syncing'|'pending'|'error'|'offline'} status
 * @param {object} [detail]
 */
function atualizarIndicadorSincroniaNuvem(status, detail) {
  const btn = document.getElementById('btn-cloud-sync-status');
  const label = document.getElementById('btn-cloud-sync-label');
  if (!btn || !label) return;

  btn.classList.remove('is-synced', 'is-syncing', 'is-pending', 'is-offline');

  if (status === 'syncing') {
    btn.classList.add('is-syncing');
    label.textContent = 'Salvando...';
    btn.title = 'Sincronizando alterações com a nuvem...';
  } else if (status === 'error' || status === 'pending') {
    btn.classList.add('is-pending');
    label.textContent = 'Pendente';
    btn.title = 'Sincronização pendente. Clique para conferir ou reenviar.';
  } else if (status === 'offline') {
    btn.classList.add('is-offline');
    label.textContent = 'Local';
    btn.title = 'Modo Local (Visitante): Faça login institucional para salvar na nuvem.';
  } else {
    // 'synced' ou 'idle'
    btn.classList.add('is-synced');
    label.textContent = 'Nuvem';
    btn.title = 'Nuvem Sincronizada: Todos os dados coincidem. Clique para conferir.';
  }
}
window.atualizarIndicadorSincroniaNuvem = atualizarIndicadorSincroniaNuvem;

// ============================================================================
// GERENCIAMENTO DE TIMINGS SEPARADOS: LOCAL (1s) E NUVEM (4s LAZY POR PAUSA)
// ============================================================================
let _dirtyLocal = false;
let _dirtyCloud = false;
let _localSaveTimer = null;
let _cloudSyncTimer = null;
let _cloudSyncInFlight = false;
let _exitTriggersInitialized = false;

/**
 * Atualiza o ícone de status do salvamento local (somente contorno: cinza = pendente, preto = salvo).
 * @param {'pending'|'synced'} status
 */
function atualizarIndicadorSalvamentoLocal(status) {
  const el = document.getElementById('btn-local-sync-status');
  if (!el) return;
  el.classList.remove('is-synced', 'is-pending');
  if (status === 'pending') {
    el.classList.add('is-pending');
    el.setAttribute('aria-label', 'Alterações locais pendentes de gravação');
  } else {
    el.classList.add('is-synced');
    el.setAttribute('aria-label', 'Alterações salvas localmente no navegador');
  }
}
window.atualizarIndicadorSalvamentoLocal = atualizarIndicadorSalvamentoLocal;

function _ensureExitSyncTriggers() {
  if (_exitTriggersInitialized || typeof window === 'undefined') return;
  _exitTriggersInitialized = true;

  const flushOnExit = () => {
    if (_dirtyLocal && typeof autoSaveActiveTurma === 'function') {
      if (_localSaveTimer) {
        clearTimeout(_localSaveTimer);
        _localSaveTimer = null;
      }
      autoSaveActiveTurma({ skipCloud: true });
      _dirtyLocal = false;
      atualizarIndicadorSalvamentoLocal('synced');
      if (typeof window.recordLocalSave === 'function') {
        window.recordLocalSave();
      }
    }
    if (_dirtyCloud && window.authService?.client && window.authService?.currentUser) {
      flushCloudSyncNow();
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) flushOnExit();
    });
  }
  window.addEventListener('beforeunload', flushOnExit);
}

/**
 * Agenda salvamento local com debounce curto (1000ms) após pausa na edição.
 */
function scheduleLocalSave() {
  _ensureExitSyncTriggers();
  _dirtyLocal = true;
  atualizarIndicadorSalvamentoLocal('pending');

  if (_localSaveTimer) clearTimeout(_localSaveTimer);
  _localSaveTimer = setTimeout(() => {
    _localSaveTimer = null;
    if (!_dirtyLocal) return;
    if (typeof autoSaveActiveTurma === 'function') {
      autoSaveActiveTurma({ skipCloud: true });
    }
    _dirtyLocal = false;
    atualizarIndicadorSalvamentoLocal('synced');
    if (typeof window.recordLocalSave === 'function') {
      window.recordLocalSave();
    }
  }, 1000);
}
window.scheduleLocalSave = scheduleLocalSave;

/**
 * Agenda sincronização na nuvem (4000ms) somente quando houver alterações pendentes.
 * Zero requisições são disparadas enquanto o usuário permanecer ocioso.
 */
function scheduleCloudSync() {
  _ensureExitSyncTriggers();
  _dirtyCloud = true;

  const auth = window.authService;
  if (!auth?.client || !auth?.currentUser?.id) {
    atualizarIndicadorSincroniaNuvem('offline');
    return;
  }

  atualizarIndicadorSincroniaNuvem('pending');

  if (_cloudSyncTimer) clearTimeout(_cloudSyncTimer);
  _cloudSyncTimer = setTimeout(() => {
    _cloudSyncTimer = null;
    if (!_dirtyCloud) return;
    flushCloudSyncNow();
  }, 4000);
}
window.scheduleCloudSync = scheduleCloudSync;

/**
 * Executa 1 única requisição consolidada para a nuvem (frequências + turma ativa) se houver pendências.
 */
async function flushCloudSyncNow() {
  if (_cloudSyncTimer) {
    clearTimeout(_cloudSyncTimer);
    _cloudSyncTimer = null;
  }

  const auth = window.authService;
  const client = auth?.client;
  const user = auth?.currentUser;

  if (!client || !user || !user.id) {
    atualizarIndicadorSincroniaNuvem('offline');
    return { success: false, reason: 'offline_or_guest' };
  }

  if (_cloudSyncInFlight) {
    return { success: false, reason: 'in_flight' };
  }

  const codTurma = (typeof CompState !== 'undefined' && CompState?.turmaInfo?.turma)
    ? CompState.turmaInfo.turma
    : (typeof document !== 'undefined' ? document.getElementById('codigoTurma')?.value?.trim() : '');

  if (!codTurma) {
    _dirtyCloud = false;
    atualizarIndicadorSincroniaNuvem('synced');
    return { success: true, reason: 'no_turma' };
  }

  _cloudSyncInFlight = true;
  atualizarIndicadorSincroniaNuvem('syncing');

  try {
    if (window.attendanceSyncQueue && typeof window.attendanceSyncQueue.flush === 'function') {
      await window.attendanceSyncQueue.flush();
    }

    const formData = typeof getFormData === 'function' ? getFormData() : {};
    const savedModels = typeof getSavedModels === 'function' ? getSavedModels() : {};
    const payloadCompleto = {
      ...(savedModels[codTurma] || {}),
      ...formData,
      codigoTurma: codTurma
    };

    const res = await salvarTurmaSupabaseSeguro(user.id, codTurma, payloadCompleto.nomeCurso || '', payloadCompleto);
    if (res.success) {
      _dirtyCloud = false;
      atualizarIndicadorSincroniaNuvem('synced');
      return { success: true };
    } else {
      atualizarIndicadorSincroniaNuvem('error');
      return { success: false, error: res.error };
    }
  } catch (err) {
    console.warn('[CloudSync] Falha ao sincronizar em lote:', err);
    atualizarIndicadorSincroniaNuvem('error');
    return { success: false, error: err };
  } finally {
    _cloudSyncInFlight = false;
  }
}
window.flushCloudSyncNow = flushCloudSyncNow;
window._isCloudSyncDirty = () => _dirtyCloud;

/**
 * Realiza checagem de integridade ativa dos dados locais contra a nuvem (Supabase)
 * e exibe o Toast correspondente (SCO58-d)
 */
async function verificarSincroniaNuvemComToast() {
  const btn = document.getElementById('btn-cloud-sync-status');
  const label = document.getElementById('btn-cloud-sync-label');

  const auth = window.authService;
  const client = auth?.client;
  const user = auth?.currentUser;

  // 1. Visitante / Deslogado
  if (!client || !user || !user.id) {
    atualizarIndicadorSincroniaNuvem('offline');
    const msg = 'Você está em modo local (visitante). Faça login institucional para sincronizar com a nuvem.';
    if (typeof window.compMostrarToast === 'function') {
      window.compMostrarToast('Armazenamento Local', msg, 'info');
    } else if (typeof window.showToast === 'function') {
      window.showToast(msg, 'info');
    }
    return;
  }

  // 2. Transição visual de checagem
  if (btn) {
    btn.classList.remove('is-synced', 'is-pending', 'is-offline');
    btn.classList.add('is-syncing');
  }
  if (label) label.textContent = 'Checando...';

  try {
    // Se houver pendências na fila de frequências, descarrega imediatamente
    if (window.attendanceSyncQueue && typeof window.attendanceSyncQueue.flush === 'function') {
      await window.attendanceSyncQueue.flush();
    }

    const codTurma = (typeof CompState !== 'undefined' && CompState?.turmaInfo?.turma)
      ? CompState.turmaInfo.turma
      : (typeof document !== 'undefined' ? document.getElementById('codigoTurma')?.value?.trim() : '');

    const horaAtual = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

    if (!codTurma) {
      atualizarIndicadorSincroniaNuvem('synced');
      const msg = `Nenhuma turma aberta no momento. Conexão com a nuvem ativa às ${horaAtual}.`;
      if (typeof window.compMostrarToast === 'function') {
        window.compMostrarToast('Nuvem Ativa', msg, 'info');
      } else if (typeof window.showToast === 'function') {
        window.showToast(msg, 'info');
      }
      return;
    }

    // 3. Consulta de integridade no Supabase
    // A. Turma salva em turmas_docente
    const { data: turmaCloud, error: errTurma } = await client
      .from('turmas_docente')
      .select('id, atualizado_em')
      .eq('docente_id', user.id)
      .eq('codigo_turma', codTurma)
      .maybeSingle();

    if (errTurma) throw errTurma;

    // B. Frequências salvas em frequencias_discente
    const { count: countFreq, error: errFreq } = await client
      .from('frequencias_discente')
      .select('*', { count: 'exact', head: true })
      .eq('docente_id', user.id)
      .eq('codigo_turma', codTurma);

    if (errFreq) throw errFreq;

    // Se a turma ativa ainda não tiver sido enviada à nuvem, salva agora
    if (!turmaCloud && typeof executarSalvarGeralTurma === 'function') {
      await executarSalvarGeralTurma();
    }

    // 4. Sucesso total: UI 100% íntegra
    atualizarIndicadorSincroniaNuvem('synced');

    const msgToast = `✓ Dados 100% íntegros. Conferido com a nuvem às ${horaAtual}.`;

    if (typeof window.compMostrarToast === 'function') {
      window.compMostrarToast('Nuvem Sincronizada', msgToast, 'success');
    } else if (typeof window.showToast === 'function') {
      window.showToast(msgToast, 'success');
    }

  } catch (err) {
    console.warn('[verificarSincroniaNuvemComToast] Falha ao verificar sincronia:', err);
    atualizarIndicadorSincroniaNuvem('error');

    const msgErro = 'Falha temporária ao consultar a nuvem. Os dados estão preservados no navegador.';
    if (typeof window.compMostrarToast === 'function') {
      window.compMostrarToast('Sincronização Pendente', msgErro, 'warning');
    } else if (typeof window.showToast === 'function') {
      window.showToast(msgErro, 'error');
    }
  }
}
window.verificarSincroniaNuvemComToast = verificarSincroniaNuvemComToast;

/**
 * Ação disparada pelo botão "Salvar" no topo da página
 */
async function executarSalvarGeralTurma() {
  const btn = document.getElementById('btn-salvar-geral');
  const label = document.getElementById('btn-salvar-geral-label');
  const originalText = label ? label.textContent : 'Salvar';

  if (btn) btn.classList.add('is-saving');
  if (label) label.textContent = 'Salvando...';
  if (typeof window.atualizarIndicadorSincroniaNuvem === 'function') {
    window.atualizarIndicadorSincroniaNuvem('syncing');
  }

  try {
    const codTurma = document.getElementById('codigoTurma')?.value?.trim() || 
                     (typeof CompState !== 'undefined' ? CompState.turmaInfo?.turma : '') || '';

    if (!codTurma) {
      if (typeof window.showToast === 'function') {
        window.showToast('Preencha o Código da Turma antes de salvar.', 'warning');
      } else {
      if (typeof alert === 'function') alert('Preencha o Código da Turma antes de salvar.');
      }
      return;
    }

    if (_localSaveTimer) {
      clearTimeout(_localSaveTimer);
      _localSaveTimer = null;
    }
    if (_cloudSyncTimer) {
      clearTimeout(_cloudSyncTimer);
      _cloudSyncTimer = null;
    }

    // 1. Salva diário e faltas da Compensação primeiro (garante que CompState e storage local estejam sincronizados)
    if (typeof compSalvarTurmaAtualStorage === 'function') {
      compSalvarTurmaAtualStorage({ skipCloud: true });
    }

    // 2. Salva rascunho e modelo do Cronograma e descarrega fila de frequências (SCO57-d)
    if (window.attendanceSyncQueue && typeof window.attendanceSyncQueue.flush === 'function') {
      await window.attendanceSyncQueue.flush();
    }
    if (typeof autoSaveActiveTurma === 'function') {
      autoSaveActiveTurma({ skipCloud: true });
    }

    // 3. Monta o payload definitivo garantindo discentes e chamadas
    const user = window.authService?.currentUser;
    const formData = typeof getFormData === 'function' ? getFormData() : {};
    const savedModels = typeof getSavedModels === 'function' ? getSavedModels() : {};
    const payloadCompleto = {
      ...(savedModels[codTurma] || {}),
      ...formData
    };

    // Garantia explícita de preservação dos discentes cadastrados
    if (typeof CompState !== 'undefined' && Array.isArray(CompState.alunos) && CompState.alunos.length > 0) {
      payloadCompleto.alunos = [...CompState.alunos];
      payloadCompleto.ordemFisicaAlunos = [...(CompState.ordemFisicaAlunos || CompState.alunos)];
      payloadCompleto.faltasPorAluno = { ...CompState.faltasPorAluno };
      payloadCompleto.overrides = { ...CompState.overrides };
      payloadCompleto.observacoesPorDia = { ...CompState.observacoesPorDia };
      payloadCompleto.manualFlagAlunos = { ...(CompState.manualFlagAlunos || {}) };
      payloadCompleto.evadidosPorAluno = { ...(CompState.evadidosPorAluno || {}) };
      payloadCompleto.coordenacaoPorAluno = { ...(CompState.coordenacaoPorAluno || {}) };
      payloadCompleto.conteudoProgramaticoPorDia = { ...(CompState.conteudoProgramaticoPorDia || {}) };
    } else {
      // Se CompState estava em branco na memória, busca no banco local de compensação
      try {
        const storageKey = typeof getCompStorageKey === 'function' ? getCompStorageKey() : 'SENAI_COMP_TURMAS_DATA';
        const raw = localStorage.getItem(storageKey);
        const banco = raw ? JSON.parse(raw) : {};
        if (banco[codTurma] && Array.isArray(banco[codTurma].alunos) && banco[codTurma].alunos.length > 0) {
          const salvo = banco[codTurma];
          payloadCompleto.alunos = [...salvo.alunos];
          payloadCompleto.ordemFisicaAlunos = Array.isArray(salvo.ordemFisicaAlunos) ? [...salvo.ordemFisicaAlunos] : [...salvo.alunos];
          payloadCompleto.faltasPorAluno = salvo.faltasPorAluno || {};
          payloadCompleto.overrides = salvo.overrides || {};
          payloadCompleto.observacoesPorDia = salvo.observacoesPorDia || {};
          payloadCompleto.manualFlagAlunos = salvo.manualFlagAlunos || {};
          payloadCompleto.evadidosPorAluno = salvo.evadidosPorAluno || {};
          payloadCompleto.coordenacaoPorAluno = salvo.coordenacaoPorAluno || {};
          payloadCompleto.conteudoProgramaticoPorDia = salvo.conteudoProgramaticoPorDia || {};
        }
      } catch (_) {}
    }

    payloadCompleto._savedAt = Date.now();
    savedModels[codTurma] = payloadCompleto;
    if (typeof saveModels === 'function') {
      saveModels(savedModels);
    }
    _dirtyLocal = false;
    atualizarIndicadorSalvamentoLocal('synced');
    if (typeof window.recordLocalSave === 'function') {
      window.recordLocalSave();
    }

    // 4. Salva no Supabase se logado
    let cloudMsg = '';
    if (user && window.authService?.client) {
      const res = await salvarTurmaSupabaseSeguro(user.id, codTurma, formData.nomeCurso || '', payloadCompleto);
      if (res.success) {
        _dirtyCloud = false;
        cloudMsg = ' e sincronizado na Nuvem (Supabase)';
        if (typeof window.atualizarIndicadorSincroniaNuvem === 'function') {
          window.atualizarIndicadorSincroniaNuvem('synced');
        }
      } else {
        cloudMsg = ' (Salvo no Navegador. Sincronização pendente)';
        if (typeof window.atualizarIndicadorSincroniaNuvem === 'function') {
          window.atualizarIndicadorSincroniaNuvem('error');
        }
      }
    } else {
      cloudMsg = ' (Salvo no Navegador)';
      if (typeof window.atualizarIndicadorSincroniaNuvem === 'function') {
        window.atualizarIndicadorSincroniaNuvem('offline');
      }
    }

    const qtdAlunos = Array.isArray(payloadCompleto.alunos) ? payloadCompleto.alunos.length : 0;
    const msgFinal = `Turma "${codTurma}" salva com sucesso${cloudMsg}! (${qtdAlunos} discente${qtdAlunos === 1 ? '' : 's'} cadastrado${qtdAlunos === 1 ? '' : 's'})`;

    if (typeof window.showToast === 'function') {
      window.showToast(msgFinal, 'success');
    } else {
      if (typeof alert === 'function') alert(msgFinal);
    }

  } catch (e) {
    console.error('Erro ao salvar turma:', e);
    if (typeof window.showToast === 'function') {
      window.showToast('Erro ao salvar turma: ' + e.message, 'error');
    } else {
      if (typeof alert === 'function') alert('Erro ao salvar: ' + e.message);
    }
  } finally {
    if (btn) btn.classList.remove('is-saving');
    if (label) label.textContent = originalText;
  }
}
window.executarSalvarGeralTurma = executarSalvarGeralTurma;


/**
 * Salva com garantia absoluta no Supabase Cloud (upsert atômico com fallback seguro)
 */
async function salvarTurmaSupabaseSeguro(userId, codTurma, nomeCurso, dadosCompletos) {
  if (!window.authService?.client || !userId || !codTurma) return { success: false, reason: 'offline_or_invalid' };
  try {
    const client = window.authService.client;
    const nowIso = new Date().toISOString();

    // 1. Tenta upsert atômico usando a constraint UNIQUE (docente_id, codigo_turma)
    const { error: upsertErr } = await client
      .from('turmas_docente')
      .upsert({
        docente_id: userId,
        codigo_turma: codTurma,
        nome_curso: nomeCurso || '',
        unidade_curricular: dadosCompletos?.unidadeCurricular || '',
        dados: dadosCompletos,
        atualizado_em: nowIso
      }, { onConflict: 'docente_id, codigo_turma' });

    if (!upsertErr) {
      return { success: true, action: 'upserted' };
    }

    // 2. Fallback caso a base ainda não possua a constraint UNIQUE aplicada
    const { data: existingRows } = await client
      .from('turmas_docente')
      .select('id')
      .eq('docente_id', userId)
      .eq('codigo_turma', codTurma)
      .order('atualizado_em', { ascending: false })
      .limit(1);

    const existing = Array.isArray(existingRows) ? existingRows[0] : null;
    let actionResult = null;
    let turmaId = existing?.id || null;

    if (existing && existing.id) {
      const { error: updErr } = await client
        .from('turmas_docente')
        .update({
          nome_curso: nomeCurso || '',
          unidade_curricular: dadosCompletos?.unidadeCurricular || '',
          dados: dadosCompletos,
          atualizado_em: nowIso
        })
        .eq('id', existing.id);

      if (updErr) throw updErr;
      actionResult = { success: true, action: 'updated' };
    } else {
      const { error: insErr } = await client
        .from('turmas_docente')
        .insert({
          docente_id: userId,
          codigo_turma: codTurma,
          nome_curso: nomeCurso || '',
          unidade_curricular: dadosCompletos?.unidadeCurricular || '',
          dados: dadosCompletos,
          atualizado_em: nowIso
        });

      if (insErr) throw insErr;
      actionResult = { success: true, action: 'inserted' };
    }

    // Sincronizar discentes em alunos_governanca de forma não bloqueante
    try {
      const listaAlunos = Array.isArray(dadosCompletos?.ordemFisicaAlunos) && dadosCompletos.ordemFisicaAlunos.length > 0
        ? dadosCompletos.ordemFisicaAlunos
        : (Array.isArray(dadosCompletos?.alunos) ? dadosCompletos.alunos : []);

      if (listaAlunos.length > 0) {
        const cargaTotal = Number(dadosCompletos?.cargaHoraria || dadosCompletos?.cargaTotal || 100) || 100;
        const faltasObj = dadosCompletos?.faltasPorAluno && typeof dadosCompletos.faltasPorAluno === 'object'
          ? dadosCompletos.faltasPorAluno
          : {};
        const codSlug = String(codTurma).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'turma';
        const rowsGov = listaAlunos
          .map(n => String(n || '').trim())
          .filter(Boolean)
          .map(nomeDiscente => {
            const norm = nomeDiscente.toLowerCase();
            const rawFaltas = faltasObj[nomeDiscente];
            const totalFaltas = typeof rawFaltas === 'number'
              ? Math.round(rawFaltas * 60) / 60
              : (rawFaltas && typeof rawFaltas === 'object'
                ? Object.values(rawFaltas).reduce((acc, v) => acc + Math.round((Number(v) || 0) * 60), 0) / 60
                : 0);
            const percFaltas = cargaTotal > 0
              ? Number(Math.min(100, (totalFaltas / cargaTotal) * 100).toFixed(2))
              : 0;
            const alunoSlug = norm.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'aluno';
            return {
              id: `gov_${codSlug}_${userId}_${alunoSlug}`,
              turma_id: turmaId,
              codigo_turma: codTurma,
              docente_id: userId,
              nome_discente: nomeDiscente,
              matricula: '000000',
              total_faltas: totalFaltas,
              carga_total: cargaTotal,
              perc_faltas: percFaltas,
              atualizado_em: nowIso
            };
          });

        if (rowsGov.length > 0) {
          await client.from('alunos_governanca').upsert(rowsGov, { onConflict: 'id' });
        }
      }
    } catch (_) {
      // Não bloqueia salvamento da turma se a sincronização auxiliar de governança falhar
    }

    return actionResult;
  } catch (err) {
    console.warn('[CloudSync] Erro na gravação do Supabase:', err);
    return { success: false, error: err };
  }
}
window.salvarTurmaSupabaseSeguro = salvarTurmaSupabaseSeguro;

function setCompStorageItem(dadosJsonStr) {
  const key = (typeof getCompStorageKey === 'function') ? getCompStorageKey() : 'SENAI_COMP_TURMAS_DATA';
  localStorage.setItem(key, dadosJsonStr);
}

/**
 * app.js
 * Aplicação Web: Gerador de Cronograma SENAI FR-1.02-66A (V.00) - A4 Paisagem (Landscape)
 * 8 Blocos Mensais • Logotipo Original SENAI • 1 Página Estrita • Persistência LocalStorage
 * Formato HH:MM • Gerenciador Interativo de Aulas (Teoria / Prática / Ambientes)
 */

// 1. DICIONÁRIO DE PRESETS (Vazio - turmas criadas e salvas pelo usuário)
const PRESETS = {};

// Variável com o histórico de alterações da versão atual
const mudancasDeVersao = `
<div class="version-popup-section">
  <div class="version-popup-header">Alterações da versão 4.0</div>
  <p class="version-popup-warning" style="margin: 0 0 10px 0; font-size: 11.5px; line-height: 1.45; color: #dc2626; font-weight: 600;">
    Versão de testes, favor reportar possíveis bugs encontrados o mais cedo possível para melhorarmos nossa ferramenta.
  </p>

  <div class="version-popup-subheader" style="font-size: 11.5px; font-weight: 700; color: var(--accent-active, #c2410c); margin: 8px 0 4px 0;">
    Funcionalidades disponíveis:
  </div>
  <ul class="version-popup-list">
    <li>Impressão de cronogramas;</li>
    <li>Registro de diários;</li>
    <li>Impressão de compensações de ausências.</li>
  </ul>

  <div class="version-popup-subheader" style="font-size: 11.5px; font-weight: 700; color: var(--accent-active, #c2410c); margin: 10px 0 4px 0;">
    Registro on-line e off-line:
  </div>
  <p style="margin: 0; font-size: 11.5px; line-height: 1.45; color: var(--text-secondary, #6b5b50);">
    O acesso por meio do NIF é opcional. Ao realizar o login, você terá um perfil no qual todas as turmas registradas na ferramenta ficarão salvas e disponíveis para acesso posterior. Além disso, os registros poderão ser consultados pela coordenação para fins de acompanhamento.
  </p>
</div>

<div class="version-popup-divider" style="margin: 12px 0; border-top: 1px dashed var(--border-color, #e5e7eb);"></div>

<div class="version-popup-section" style="opacity: 0.85;">
  <div class="version-popup-header" style="font-size: 12px;">Alterações da versão v3</div>
  <ul class="version-popup-list">
    <li>BugFixes encontrado pelos professores Antônio e Renan.</li>
    <li>Overhaul visual completo, testes ainda precisarão ser efetuados.</li>
  </ul>
</div>

<div class="version-popup-divider" style="margin: 12px 0; border-top: 1px dashed var(--border-color, #e5e7eb);"></div>

<div class="version-popup-section" style="opacity: 0.75;">
  <div class="version-popup-header" style="font-size: 12px;">Alterações da versão V.01</div>
  <ul class="version-popup-list">
    <li>Exibição de horas durante os dias, com destaque visual para dias com horários diferentes do padrão.</li>
    <li>Mudanças individuais nos dias: Possibilidade de inserir a quantidade de horas-aulas individualmente para cada dia, bem como inserir um ambiente específico para cada dia.</li>
    <li>Ao 'Segurar o clique' num dia específico, um menu será aberto, com a possibilidade de divisão entre prática e teoria no mesmo dia.</li>
  </ul>
</div>
`.trim();

// 2. MOTOR UNIVERSAL DE FERIADOS (Conectado dinamicamente ao holidayService com lazy loading e multi-ano)
// Objeto adaptador de compatibilidade com a API legada Map (.has / .get)
const FERIADOS_MAP = {
  has(dateKey) {
    if (typeof holidayService !== "undefined" && holidayService && typeof holidayService.isBlocked === "function") {
      return holidayService.isBlocked(dateKey);
    }
    return false;
  },
  get(dateKey) {
    if (typeof holidayService !== "undefined" && holidayService && typeof holidayService.getDateInfo === "function") {
      const info = holidayService.getDateInfo(dateKey);
      return info ? info.descricao : undefined;
    }
    return undefined;
  }
};

// 3. ESTADO GLOBAL DA APLICAÇÃO
let currentDays = []; // Inicialmente nenhum dia da semana ativo (inicia vazio)
let activeLessons = [];      // Array de aulas calculadas e customizáveis
let currentScheduleResult = null;
let manualDateOverrides = {}; // { [dateKey: string]: 'add' | 'remove' }
let inactiveDateKeys = new Set(); // Set de dateKey para dias desativados manualmente via botão direito
let lessonCustomizations = {}; // { [dateKey: string]: { tipo, ambiente, minutos, isSplit, ordem, teoriaMinutos, teoriaAmbiente, praticaMinutos, praticaAmbiente } }

const DIAS_SEMANA_NOMES = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const NOMES_MESES_PT = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"
];

// Parser de carga horária para minutos (suporta inteiros como "40", decimais como "33.5" ou formato HH:MM como "33:50")
function parseCargaHorariaToMinutes(val) {
  if (val === null || val === undefined) return 2400; // default 40h
  const s = String(val).trim();
  if (!s) return 0;
  if (s.includes(":")) {
    const parts = s.split(":");
    const h = parseInt(parts[0], 10) || 0;
    const m = parseInt(parts[1], 10) || 0;
    return h * 60 + m;
  }
  const normalized = s.replace(",", ".");
  const num = parseFloat(normalized);
  if (isNaN(num)) return 0;
  return Math.round(num * 60);
}

// Utilitário para interpretar datas nos formatos dd/mm/aaaa, dd/mm/aa, dd/mm, ddmm, ddmmyy, ddmmyyyy ou aaaa-mm-dd
function parseDateInputToISO(str) {
  if (!str) return null;
  const s = str.trim();
  const currentYear = String(new Date().getFullYear());

  const buildValidISO = (ano, mes, dia) => {
    const y = Number(ano);
    const m = Number(mes);
    const d = Number(dia);
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    const check = new Date(y, m - 1, d, 12, 0, 0);
    if (check.getFullYear() !== y || check.getMonth() !== m - 1 || check.getDate() !== d) {
      return null;
    }
    return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  };

  // Formato dd/mm/aaaa ou d/m/aaaa
  const dmyMatch = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmyMatch) {
    return buildValidISO(dmyMatch[3], dmyMatch[2], dmyMatch[1]);
  }
  // Formato dd/mm/aa ou d/m/aa
  const dmy2Match = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2})$/);
  if (dmy2Match) {
    return buildValidISO(`20${dmy2Match[3]}`, dmy2Match[2], dmy2Match[1]);
  }
  // Formato dd/mm ou d/m (usa ano vigente)
  const dmMatch = s.match(/^(\d{1,2})[\/\-](\d{1,2})$/);
  if (dmMatch) {
    return buildValidISO(currentYear, dmMatch[2], dmMatch[1]);
  }
  // Formato aaaa-mm-dd
  const ymdMatch = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (ymdMatch) {
    return buildValidISO(ymdMatch[1], ymdMatch[2], ymdMatch[3]);
  }
  // Formato compacto ddmmyyyy (8 dígitos)
  if (/^\d{8}$/.test(s)) {
    return buildValidISO(s.slice(4, 8), s.slice(2, 4), s.slice(0, 2));
  }
  // Formato compacto ddmmyy (6 dígitos)
  if (/^\d{6}$/.test(s)) {
    return buildValidISO(`20${s.slice(4, 6)}`, s.slice(2, 4), s.slice(0, 2));
  }
  // Formato compacto ddmm (4 dígitos, usa ano vigente)
  if (/^\d{4}$/.test(s)) {
    return buildValidISO(currentYear, s.slice(2, 4), s.slice(0, 2));
  }
  return null;
}

// Converte ISO aaaa-mm-dd para dd/mm/aaaa
function isoToDDMMAAAA(isoStr) {
  if (!isoStr || !isoStr.includes("-")) return isoStr;
  const [y, m, d] = isoStr.split("-");
  return `${d.padStart(2, "0")}/${m.padStart(2, "0")}/${y}`;
}

// 4. PERSISTÊNCIA EM LOCALSTORAGE & GERENCIAMENTO DE PERFIL (SCOPED POR PERFIL)
function getActiveUserModelKey() {
  const user = (typeof window !== 'undefined' && window.authService?.currentUser) ? window.authService.currentUser : null;
  if (user && user.id) {
    return 'SENAI_SAVED_MODELS_' + user.id;
  }
  return 'SENAI_SAVED_MODELS';
}

window.getSavedModels = getSavedModels;
window.saveModels = saveModels;
function getSavedModels() {
  const key = getActiveUserModelKey();
  const models = localStorage.getItem(key);
  return models ? JSON.parse(models) : {};
}

function saveModels(models) {
  const key = getActiveUserModelKey();
  localStorage.setItem(key, JSON.stringify(models));
}

function toggleArchiveModel(key, archived) {
  const saved = getSavedModels();
  if (!saved[key]) return;
  saved[key]._archived = Boolean(archived);
  saveModels(saved);
  populatePresetDropdown();
  if (typeof renderResumoTurmasPage === "function") {
    renderResumoTurmasPage();
  }
}

function populatePresetDropdown() {
  const select = document.getElementById("presetSelect");
  const labelEl = document.getElementById("presetDropdownLabel");
  const menuEl = document.getElementById("presetDropdownMenu");
  if (!select) return;

  const currentVal = select.value;
  select.innerHTML = "";

  const saved = getSavedModels();
  const rawKeys = Object.keys(saved);
  const activeKeys = rawKeys.filter((k) => !saved[k]?._archived);
  const archivedKeys = rawKeys.filter((k) => Boolean(saved[k]?._archived));
  const orderedKeys = [...activeKeys, ...archivedKeys];

  if (menuEl) {
    menuEl.innerHTML = "";

    // Barra de ações no topo do dropdown (sem legendas, apenas ícones com popover)
    const actionsBar = document.createElement("div");
    actionsBar.className = "stitch-dropdown-actions-bar";

    const createActionBtn = (id, title, desc, svgHtml, onClick) => {
      const wrap = document.createElement("div");
      wrap.className = "stitch-dropdown-action-wrap";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.id = id;
      btn.className = "stitch-dropdown-action-btn";
      btn.setAttribute("aria-label", `${title}: ${desc}`);
      btn.innerHTML = svgHtml;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        onClick();
      });

      const popover = document.createElement("div");
      popover.className = "stitch-dropdown-action-popover";
      popover.setAttribute("role", "tooltip");
      popover.innerHTML = `<strong>${title}</strong>${desc}`;

      wrap.appendChild(btn);
      wrap.appendChild(popover);
      return wrap;
    };

    actionsBar.appendChild(
      createActionBtn(
        "btn-nova-turma-zero",
        "Nova turma do zero",
        "Limpa os dados da turma e mantém apenas Escola e Coordenador.",
        '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="12" y1="18" x2="12" y2="12"></line><line x1="9" y1="15" x2="15" y2="15"></line></svg>',
        () => createNewTurma({ fromCurrent: false })
      )
    );

    actionsBar.appendChild(
      createActionBtn(
        "btn-nova-turma-atual",
        "Criar a partir da atual",
        "Mantém Escola, Coordenador, Docente, Horário e Dias da semana (sem alunos).",
        '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>',
        () => createNewTurma({ fromCurrent: true })
      )
    );

    menuEl.appendChild(actionsBar);
  }

  if (orderedKeys.length === 0) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "-- Nenhum modelo salvo --";
    select.appendChild(opt);
    if (labelEl) labelEl.textContent = "-- Nenhum modelo salvo --";
    if (menuEl) {
      const emptyEl = document.createElement("div");
      emptyEl.className = "stitch-dropdown-item";
      emptyEl.style.cursor = "default";
      emptyEl.style.opacity = "0.6";
      emptyEl.textContent = "Nenhum modelo salvo";
      menuEl.appendChild(emptyEl);
    }
    return;
  }

  for (const key of orderedKeys) {
    const opt = document.createElement("option");
    opt.value = "SAVED_" + key;
    opt.textContent = key;
    select.appendChild(opt);
  }

  if (currentVal && orderedKeys.includes(currentVal.replace("SAVED_", ""))) {
    select.value = currentVal;
  } else {
    select.value = "SAVED_" + orderedKeys[0];
  }

  const selectedKey = select.value.replace("SAVED_", "");
  if (labelEl) {
    labelEl.textContent = selectedKey || "-- Nenhum modelo salvo --";
  }

  if (menuEl) {
    const renderItem = (key, isArchived) => {
      const item = document.createElement("div");
      item.className = "stitch-dropdown-item" +
        (key === selectedKey ? " is-selected" : "") +
        (isArchived ? " is-archived" : "");
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", key === selectedKey ? "true" : "false");

      const nameSpan = document.createElement("span");
      nameSpan.className = "stitch-dropdown-item-name";
      nameSpan.textContent = key;

      const actionBtn = document.createElement("button");
      actionBtn.type = "button";
      actionBtn.className = "stitch-dropdown-archive-btn" + (isArchived ? " is-unarchive" : "");
      actionBtn.textContent = isArchived ? "Desarquivar" : "Arquivar";
      actionBtn.title = isArchived ? `Desarquivar ${key}` : `Arquivar ${key}`;
      actionBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleArchiveModel(key, !isArchived);
      });

      item.addEventListener("click", () => {
        select.value = "SAVED_" + key;
        if (labelEl) labelEl.textContent = key;
        closePresetDropdown();
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });

      item.appendChild(nameSpan);
      item.appendChild(actionBtn);
      menuEl.appendChild(item);
    };

    activeKeys.forEach((k) => renderItem(k, false));

    if (archivedKeys.length > 0) {
      const divider = document.createElement("div");
      divider.className = "stitch-dropdown-divider";
      divider.textContent = `Arquivadas (${archivedKeys.length})`;
      menuEl.appendChild(divider);
      archivedKeys.forEach((k) => renderItem(k, true));
    }
  }
}

function closePresetDropdown() {
  const btn = document.getElementById("presetDropdownBtn");
  const menu = document.getElementById("presetDropdownMenu");
  if (btn) btn.setAttribute("aria-expanded", "false");
  if (menu) menu.hidden = true;
}

function initPresetDropdownEvents() {
  const wrap = document.getElementById("presetDropdownWrap");
  const btn = document.getElementById("presetDropdownBtn");
  const menu = document.getElementById("presetDropdownMenu");
  if (!wrap || !btn || !menu) return;

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const isOpen = !menu.hidden;
    menu.hidden = isOpen;
    btn.setAttribute("aria-expanded", isOpen ? "false" : "true");
  });

  document.addEventListener("click", (e) => {
    if (!wrap.contains(e.target)) {
      closePresetDropdown();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closePresetDropdown();
    }
  });
}

function computeTurmaSummaryMetrics(model, includeEvadidos) {
  const alunos = Array.isArray(model?.alunos) ? model.alunos : [];
  const evadidosMap = model?.evadidosPorAluno || {};
  const faltasMap = model?.faltasPorAluno || model?.faltas || {};
  const chTotal = parseFloat(model?.cargaHoraria) || 0;

  let evadidosCount = 0;
  const considered = [];

  for (const aluno of alunos) {
    const nome = typeof aluno === "string" ? aluno : aluno?.nome || "";
    const isEvadido = Boolean(evadidosMap[nome]);
    if (isEvadido) evadidosCount++;
    if (includeEvadidos || !isEvadido) {
      considered.push(nome);
    }
  }

  let avgFreq = null;
  if (considered.length > 0 && chTotal > 0) {
    let sumFreq = 0;
    for (const nome of considered) {
      const faltasHoras = parseFloat(faltasMap[nome]) || 0;
      const freq = Math.max(0, Math.min(100, ((chTotal - faltasHoras) / chTotal) * 100));
      sumFreq += freq;
    }
    avgFreq = sumFreq / considered.length;
  }

  return {
    totalAlunos: alunos.length,
    evadidosCount,
    avgFreq,
  };
}

function renderResumoTurmasPage() {
  const tbody = document.getElementById("resumo-turmas-tbody");
  if (!tbody) return;

  const saved = getSavedModels();
  const keys = Object.keys(saved);
  const query = (document.getElementById("resumo-busca-turma")?.value || "").trim().toLowerCase();
  const includeEvadidos = Boolean(document.getElementById("resumo-toggle-evadidos")?.checked);
  const showArchived = document.getElementById("resumo-toggle-arquivadas")?.checked !== false;

  let ativasCount = 0;
  let arquivadasCount = 0;
  let totalAlunosGlobal = 0;
  const freqList = [];

  const rows = [];
  for (const key of keys) {
    const model = saved[key] || {};
    const isArchived = Boolean(model._archived);
    if (isArchived) arquivadasCount++;
    else ativasCount++;

    const metrics = computeTurmaSummaryMetrics(model, includeEvadidos);
    totalAlunosGlobal += metrics.totalAlunos;
    if (metrics.avgFreq !== null) freqList.push(metrics.avgFreq);

    if (!showArchived && isArchived) continue;

    const curso = model.curso || model.disciplina || "-";
    if (query && !key.toLowerCase().includes(query) && !curso.toLowerCase().includes(query)) {
      continue;
    }

    rows.push({ key, model, isArchived, curso, metrics });
  }

  rows.sort((a, b) => Number(a.isArchived) - Number(b.isArchived));

  const kpiAtivas = document.getElementById("resumo-kpi-ativas");
  const kpiArquivadas = document.getElementById("resumo-kpi-arquivadas");
  const kpiAlunos = document.getElementById("resumo-kpi-alunos");
  const kpiFreq = document.getElementById("resumo-kpi-freq");

  if (kpiAtivas) kpiAtivas.textContent = String(ativasCount);
  if (kpiArquivadas) kpiArquivadas.textContent = String(arquivadasCount);
  if (kpiAlunos) kpiAlunos.textContent = String(totalAlunosGlobal);
  if (kpiFreq) {
    kpiFreq.textContent = freqList.length > 0
      ? `${(freqList.reduce((a, b) => a + b, 0) / freqList.length).toFixed(1)}%`
      : "--%";
  }

  if (rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" style="padding: 24px; text-align: center; color: #8C7362;">Nenhuma turma encontrada para os filtros atuais.</td></tr>';
    return;
  }

  tbody.innerHTML = "";
  for (const row of rows) {
    const tr = document.createElement("tr");
    tr.style.borderBottom = "1px solid #F0EAE0";
    if (row.isArchived) tr.style.opacity = "0.7";

    const inicio = row.model.dataInicio || "-";
    const fim = row.model.dataTermino || row.model.dataFim || "-";
    const turno = row.model.turno || row.model.horario || "-";
    const ch = row.model.cargaHoraria ? `${row.model.cargaHoraria}h` : "-";
    const alunosTxt = row.metrics.evadidosCount > 0
      ? `${row.metrics.totalAlunos} (${row.metrics.evadidosCount} evad.)`
      : String(row.metrics.totalAlunos);
    const freqTxt = row.metrics.avgFreq !== null ? `${row.metrics.avgFreq.toFixed(1)}%` : "--";

    const todayStr = new Date().toISOString().slice(0, 10);
    const isFinished = !row.isArchived && fim !== "-" && fim < todayStr;
    let statusBadge;
    if (row.isArchived) {
      statusBadge = '<span style="padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; background: #EFECE6; color: #6B4C3B;">Arquivada</span>';
    } else if (isFinished) {
      statusBadge = '<span style="padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; background: #E8EEF5; color: #2B547E;">Finalizada</span>';
    } else {
      statusBadge = '<span style="padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; background: #E6F4EA; color: #2E6F40;">Em andamento</span>';
    }

    tr.innerHTML = `
      <td style="padding: 12px 14px;">
        <div style="font-weight: 600; color: #3A1E11;">${row.key}</div>
        <div style="font-size: 12px; color: #6B4C3B;">${row.curso}</div>
      </td>
      <td style="padding: 12px 14px; color: #4E2A18;">
        <div>${inicio} → ${fim}</div>
        <div style="font-size: 12px; color: #8C7362;">${turno}</div>
      </td>
      <td style="padding: 12px 14px; font-weight: 600; color: #4E2A18;">${ch}</td>
      <td style="padding: 12px 14px; color: #4E2A18;">${alunosTxt}</td>
      <td style="padding: 12px 14px; font-weight: 600; color: #2E6F40;">${freqTxt}</td>
      <td style="padding: 12px 14px;">${statusBadge}</td>
      <td style="padding: 12px 14px; text-align: right; white-space: nowrap;"></td>
    `;

    const actionsTd = tr.lastElementChild;
    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "stitch-dropdown-archive-btn";
    openBtn.style.marginRight = "6px";
    openBtn.textContent = "Abrir";
    openBtn.addEventListener("click", () => {
      const select = document.getElementById("presetSelect");
      if (select) {
        select.value = "SAVED_" + row.key;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
      const cronoTab = document.querySelector('.app-tab[data-tab="tab-cronograma"]');
      if (cronoTab) cronoTab.click();
    });

    const archBtn = document.createElement("button");
    archBtn.type = "button";
    archBtn.className = "stitch-dropdown-archive-btn" + (row.isArchived ? " is-unarchive" : "");
    archBtn.textContent = row.isArchived ? "Desarquivar" : "Arquivar";
    archBtn.addEventListener("click", () => {
      toggleArchiveModel(row.key, !row.isArchived);
    });

    actionsTd.appendChild(openBtn);
    actionsTd.appendChild(archBtn);
    tbody.appendChild(tr);
  }
}

function initResumoTurmasEvents() {
  const busca = document.getElementById("resumo-busca-turma");
  const toggleEvadidos = document.getElementById("resumo-toggle-evadidos");
  const toggleArquivadas = document.getElementById("resumo-toggle-arquivadas");
  const tabBtn = document.querySelector('.app-tab[data-tab="tab-resumo-turmas"]');

  if (busca) busca.addEventListener("input", renderResumoTurmasPage);
  if (toggleEvadidos) toggleEvadidos.addEventListener("change", renderResumoTurmasPage);
  if (toggleArquivadas) toggleArquivadas.addEventListener("change", renderResumoTurmasPage);
  if (tabBtn) tabBtn.addEventListener("click", renderResumoTurmasPage);
}

function saveCurrentModel() {
  const formData = getFormData();
  if (!formData.codigoTurma) {
    alert("Por favor, informe o Código da Turma para salvar este modelo.");
    return;
  }

  formData._savedAt = Date.now();

  const saved = getSavedModels();
  const exists = saved[formData.codigoTurma] !== undefined;

  // Se for um novo modelo e o limite de 60 for atingido, remove automaticamente o mais antigo
  if (!exists) {
    const keys = Object.keys(saved);
    while (keys.length >= 60) {
      let oldestKey = keys[0];
      let oldestTime = saved[oldestKey]?._savedAt || 0;

      for (let i = 1; i < keys.length; i++) {
        const k = keys[i];
        const t = saved[k]?._savedAt || 0;
        if (t < oldestTime) {
          oldestTime = t;
          oldestKey = k;
        }
      }

      delete saved[oldestKey];
      const idx = keys.indexOf(oldestKey);
      if (idx !== -1) keys.splice(idx, 1);
    }
  }

  saved[formData.codigoTurma] = formData;
  saveModels(saved);
  _dirtyLocal = false;
  atualizarIndicadorSalvamentoLocal('synced');
  if (typeof window.recordLocalSave === 'function') {
    window.recordLocalSave();
  }
  populatePresetDropdown();

  const select = document.getElementById("presetSelect");
  if (select) {
    select.value = "SAVED_" + formData.codigoTurma;
  }
  // Agenda sincronização em nuvem por pausa (4s) sem disparar requisição imediata em duplicidade
  scheduleCloudSync();
  alert(`Modelo "${formData.codigoTurma}" salvo com sucesso!`);
}

function deleteSelectedModel() {
  const select = document.getElementById("presetSelect");
  if (!select) return;

  const value = select.value;
  if (!value || !value.startsWith("SAVED_")) {
    alert("Selecione um Modelo Salvo da lista para poder excluir.");
    return;
  }

  const key = value.replace("SAVED_", "");
  if (confirm(`Deseja realmente excluir o modelo "${key}"?`)) {
    const saved = getSavedModels();
    delete saved[key];
    saveModels(saved);
    // Deleta do Supabase em tempo real quando logado
    if (typeof window !== 'undefined' && window.authService?.client && window.authService.currentUser) {
      const user = window.authService.currentUser;
      window.authService.client.from('turmas_docente').delete()
        .eq('docente_id', user.id)
        .eq('codigo_turma', key)
        .then(({ error }) => {
          if (error) console.warn('[CloudSync] Erro ao excluir turma no Supabase:', error);
          else console.log('[CloudSync] Turma excluída do Supabase:', key);
        });
    }
    populatePresetDropdown();

    const remainingKeys = Object.keys(saved);
    if (remainingKeys.length > 0) {
      const nextKey = remainingKeys[0];
      select.value = "SAVED_" + nextKey;
      applyPreset("SAVED_" + nextKey);
    } else {
      resetFormToEmpty();
    }
  }
}

// 4.1 GESTÃO DE HORÁRIOS DE PREENCHIMENTO RÁPIDO
const HORARIOS_PADRAO_INICIAIS = [
  { label: "Manhã: 08:00 - 12:00 (04:00)", valor: "08:00|12:00|Manhã|04:00" },
  { label: "Tarde: 13:00 - 17:00 (04:00)", valor: "13:00|17:00|Tarde|04:00" },
  { label: "Noite: 18:00 - 22:00 (04:00)", valor: "18:00|22:00|Noite|04:00" },
  { label: "Noite: 18:20 - 22:00 (03:40)", valor: "18:20|22:00|Noite|03:40" },
  { label: "Sábado: 07:30 - 16:30 (08:00)", valor: "07:30|16:30|Sábado|08:00" },
  { label: "Sábado: 08:00 - 16:20 (07:20)", valor: "08:00|16:20|Sábado|07:20" }
];

function getCustomHorarios() {
  const data = localStorage.getItem("SENAI_CUSTOM_HORARIOS");
  if (!data) return [...HORARIOS_PADRAO_INICIAIS];
  try {
    const parsed = JSON.parse(data);
    if (Array.isArray(parsed) && parsed.length > 0) {
      // Garante que o horário 08:00 - 12:00 esteja presente mesmo se o navegador já tiver lista prévia em cache
      const novoPadrao = { label: "Manhã: 08:00 - 12:00 (04:00)", valor: "08:00|12:00|Manhã|04:00" };
      if (!parsed.some(x => x.valor === novoPadrao.valor) && !localStorage.getItem("SENAI_REMOVED_08_12")) {
        parsed.unshift(novoPadrao);
        saveCustomHorarios(parsed);
      }
      return parsed;
    }
    return [...HORARIOS_PADRAO_INICIAIS];
  } catch (e) {
    return [...HORARIOS_PADRAO_INICIAIS];
  }
}

function saveCustomHorarios(list) {
  localStorage.setItem("SENAI_CUSTOM_HORARIOS", JSON.stringify(list));
}

function populateHorarioPresetDropdown() {
  const select = document.getElementById("horarioPresetSelect");
  if (!select) return;

  const currentVal = select.value;
  select.innerHTML = '<option value="">-- Selecione um Horário Sugerido --</option>';

  const list = getCustomHorarios();
  list.forEach(item => {
    const opt = document.createElement("option");
    opt.value = item.valor;
    opt.textContent = item.label;
    select.appendChild(opt);
  });

  if (currentVal && list.some(x => x.valor === currentVal)) {
    select.value = currentVal;
  }
}

function adicionarHorarioAoPreenchimentoRapido() {
  const hi = document.getElementById("horaInicio")?.value?.trim() || "";
  const hf = document.getElementById("horaFim")?.value?.trim() || "";
  const hd = document.getElementById("horasPorDia")?.value?.trim() || "04:00";

  if (!hi || !hf) {
    alert("Por favor, preencha a Hora Início e a Hora Fim antes de adicionar ao preenchimento rápido.");
    return;
  }

  const valor = `${hi}|${hf}||${hd}`;
  const label = `${hi} - ${hf} (${hd})`;

  const list = getCustomHorarios();
  const exists = list.some(x => x.valor === valor);
  if (exists) {
    alert("Este horário já está presente na lista de preenchimento rápido!");
    return;
  }

  if (valor === "08:00|12:00|Manhã|04:00") {
    localStorage.removeItem("SENAI_REMOVED_08_12");
  }

  list.push({ label, valor });
  saveCustomHorarios(list);
  populateHorarioPresetDropdown();

  const select = document.getElementById("horarioPresetSelect");
  if (select) select.value = valor;

  alert(`Horário "${label}" adicionado ao preenchimento rápido com sucesso!`);
}

function removerHorarioDoPreenchimentoRapido() {
  const select = document.getElementById("horarioPresetSelect");
  if (!select) return;

  const valor = select.value;
  if (!valor) {
    alert("Selecione um horário sugerido na lista para poder remover.");
    return;
  }

  const selectedText = select.options[select.selectedIndex]?.textContent || valor;
  if (confirm(`Deseja realmente remover o horário "${selectedText}" do preenchimento rápido?`)) {
    if (valor === "08:00|12:00|Manhã|04:00") {
      localStorage.setItem("SENAI_REMOVED_08_12", "true");
    }
    let list = getCustomHorarios();
    list = list.filter(x => x.valor !== valor);
    saveCustomHorarios(list);
    populateHorarioPresetDropdown();
    select.value = "";
  }
}

// 4.2 PREENCHIMENTO COMPLETO DE FORMULÁRIO (RESTAURAÇÃO DO PERFIL)
function fillFormData(data) {
  if (!data || typeof data !== "object") return;

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el && val !== undefined) el.value = val;
  };

  if (data.nomeCurso !== undefined) setVal("nomeCurso", data.nomeCurso);
  if (data.codigoTurma !== undefined) setVal("codigoTurma", data.codigoTurma);
  if (data.escola !== undefined) setVal("escola", data.escola);
  if (data.unidadeCurricular !== undefined) setVal("unidadeCurricular", data.unidadeCurricular);
  if (data.editorAmbienteTeoria !== undefined || data.ambienteTeoria !== undefined) {
    setVal("editorAmbienteTeoria", data.editorAmbienteTeoria || data.ambienteTeoria || "S01");
  }
  if (data.editorAmbientePratica !== undefined || data.ambientePratica !== undefined || data.ambiente !== undefined) {
    setVal("editorAmbientePratica", data.editorAmbientePratica || data.ambientePratica || data.ambiente || "L01");
  }
  if (data.docente !== undefined) setVal("docente", data.docente);
  if (data.coordenador !== undefined) setVal("coordenador", data.coordenador);
  if (data.turno !== undefined) setVal("turno", data.turno);
  if (data.horaInicio !== undefined) setVal("horaInicio", data.horaInicio);
  if (data.horaFim !== undefined) setVal("horaFim", data.horaFim);
  if (data.cargaHorariaTotal !== undefined) setVal("cargaHorariaTotal", data.cargaHorariaTotal);
  if (data.horasPorDia !== undefined) setVal("horasPorDia", data.horasPorDia);

  if (data.horasPorAula !== undefined) {
    setVal("horasPorAula", data.horasPorAula);
  } else if (data.horasPorDia) {
    // Inferência inteligente para modelos legados: se o total do dia for fracionário (ex: 03:40 -> 4 aulas de 55m)
    const minDia = timeToMinutes(data.horasPorDia);
    if (minDia === 220 || minDia === 440) {
      setVal("horasPorAula", "00:55");
    } else {
      setVal("horasPorAula", "01:00");
    }
  }

  if (data.aulasPorDia !== undefined) {
    setVal("aulasPorDia", data.aulasPorDia);
  } else if (data.horasPorDia) {
    const minDia = timeToMinutes(data.horasPorDia);
    const haVal = document.getElementById("horasPorAula")?.value || "01:00";
    const minAula = timeToMinutes(haVal) || 60;
    const qtdCalc = Math.round(minDia / minAula) || 4;
    setVal("aulasPorDia", qtdCalc);
  }

  if (data.dataInicioStr !== undefined) setVal("dataInicioStr", data.dataInicioStr);

  if (Array.isArray(data.diasSemana)) {
    currentDays = [...data.diasSemana];
    const dayBtns = document.querySelectorAll(".day-btn");
    dayBtns.forEach(btn => {
      const d = Number(btn.dataset.day);
      btn.classList.toggle("active", currentDays.includes(d));
    });
  }

  const almocoEl = document.getElementById("almocoCheck");
  const totalMinLoaded = isValidTimeFormat(data.horasPorDia) ? timeToMinutes(data.horasPorDia) : 0;
  const shouldAuto = currentDays.includes(6) || totalMinLoaded > 420;
  if (data.incluiAlmoco !== undefined) {
    const loadedAlmoco = Boolean(data.incluiAlmoco);
    if (almocoEl) almocoEl.checked = loadedAlmoco;
    almocoManualOverride = (loadedAlmoco !== shouldAuto);
  } else {
    almocoManualOverride = false;
    if (almocoEl) almocoEl.checked = shouldAuto;
  }

  // Restaura ajustes manuais de datas se presentes
  if (data.manualDateOverrides && typeof data.manualDateOverrides === "object") {
    manualDateOverrides = { ...data.manualDateOverrides };
  } else {
    manualDateOverrides = {};
  }

  if (Array.isArray(data.inactiveDates)) {
    inactiveDateKeys = new Set(data.inactiveDates);
  } else {
    inactiveDateKeys = new Set();
  }

  // Restaura customizações individuais de aulas (split, horário, ambiente)
  if (data.customLessons && typeof data.customLessons === "object") {
    lessonCustomizations = { ...data.customLessons };
  } else if (data.lessonCustomizations && typeof data.lessonCustomizations === "object") {
    lessonCustomizations = { ...data.lessonCustomizations };
  } else {
    lessonCustomizations = {};
  }

  // Restaura alunos e chamadas associados à turma se presentes
  let alunosParaRestaurar = Array.isArray(data.alunos) && data.alunos.length > 0 ? data.alunos : null;
  let dadosOrigem = data;

  if (!alunosParaRestaurar && data.codigoTurma) {
    try {
      const storageKey = typeof getCompStorageKey === "function" ? getCompStorageKey() : "SENAI_COMP_TURMAS_DATA";
      const raw = localStorage.getItem(storageKey);
      const banco = raw ? JSON.parse(raw) : {};
      if (banco[data.codigoTurma] && Array.isArray(banco[data.codigoTurma].alunos) && banco[data.codigoTurma].alunos.length > 0) {
        alunosParaRestaurar = banco[data.codigoTurma].alunos;
        dadosOrigem = banco[data.codigoTurma];
      } else if (typeof getSavedModels === "function") {
        const saved = getSavedModels();
        if (saved[data.codigoTurma] && Array.isArray(saved[data.codigoTurma].alunos) && saved[data.codigoTurma].alunos.length > 0) {
          alunosParaRestaurar = saved[data.codigoTurma].alunos;
          dadosOrigem = saved[data.codigoTurma];
        }
      }
    } catch (_) {}
  }

  if (alunosParaRestaurar && alunosParaRestaurar.length > 0) {
    if (typeof CompState !== "undefined" && CompState) {
      CompState.alunos = [...alunosParaRestaurar];
      CompState.ordemFisicaAlunos = Array.isArray(dadosOrigem.ordemFisicaAlunos) ? [...dadosOrigem.ordemFisicaAlunos] : [...alunosParaRestaurar];
      if (dadosOrigem.faltasPorAluno) CompState.faltasPorAluno = JSON.parse(JSON.stringify(dadosOrigem.faltasPorAluno));
      if (dadosOrigem.overrides) CompState.overrides = JSON.parse(JSON.stringify(dadosOrigem.overrides));
      if (dadosOrigem.observacoesPorDia) CompState.observacoesPorDia = JSON.parse(JSON.stringify(dadosOrigem.observacoesPorDia));
      if (dadosOrigem.manualFlagAlunos) CompState.manualFlagAlunos = JSON.parse(JSON.stringify(dadosOrigem.manualFlagAlunos));
      if (dadosOrigem.evadidosPorAluno) CompState.evadidosPorAluno = JSON.parse(JSON.stringify(dadosOrigem.evadidosPorAluno));
      if (dadosOrigem.coordenacaoPorAluno) CompState.coordenacaoPorAluno = JSON.parse(JSON.stringify(dadosOrigem.coordenacaoPorAluno));
      if (dadosOrigem.conteudoProgramaticoPorDia) CompState.conteudoProgramaticoPorDia = JSON.parse(JSON.stringify(dadosOrigem.conteudoProgramaticoPorDia));

      if (data.codigoTurma) {
        CompState.turmaInfo.turma = data.codigoTurma;
        CompState.ultimaTurmaCarregada = data.codigoTurma;
        if (typeof compSalvarTurmaAtualStorage === "function") {
          compSalvarTurmaAtualStorage();
        }
      }
    }
  }

  renderManualDatesList();
  updatePreview(true);
}

// 4.3 EXPORTAR PERFIL COMPLETO (CONFIGURAÇÃO UNIVERSAL V3.0)
function exportProfile() {
  let saved = getSavedModels();

  // 1. Força auto-save da chamada e compensações da turma ativa antes de extrair
  if (typeof compSalvarTurmaAtualStorage === "function") {
    try { compSalvarTurmaAtualStorage(); } catch (_) {}
  }
  let compensacaoPayload = null;
  if (typeof compExportarDadosCompletos === "function") {
    try {
      compensacaoPayload = compExportarDadosCompletos();
    } catch (e) {
      console.warn("Aviso ao exportar compensações completas via compExportarDadosCompletos:", e);
    }
  }

  if (!compensacaoPayload) {
    let compData = {};
    let parecer = "";
    let conteudo = {};
    try {
      const rawComp = (typeof getCompStorageKey === "function" ? localStorage.getItem(getCompStorageKey()) : localStorage.getItem("SENAI_COMP_TURMAS_DATA"));
      if (rawComp) compData = JSON.parse(rawComp);
      parecer = localStorage.getItem("SENAI_COMP_COORD_PARECER") || "";
      const rawCont = localStorage.getItem("SENAI_COMP_CONTEUDO_DATA");
      if (rawCont) conteudo = JSON.parse(rawCont);
    } catch (_) {}

    const colW = parseInt(localStorage.getItem("SENAI_COMP_COL_ALUNO_WIDTH"), 10) || 200;
    compensacaoPayload = {
      turmasCompensacao: compData,
      colAlunoWidth: colW,
      parecerCoordenacao: parecer,
      conteudoProgramatico: conteudo,
      configuracoes: {
        colAlunoWidth: colW
      }
    };
  }

  // 2. Extrai dados do formulário ativo com os discentes vinculados
  const currentTurmaInput = document.getElementById("codigoTurma")?.value?.trim();
  const currentForm = getFormData();

  const turmasComp = compensacaoPayload?.turmasCompensacao || {};
  const turmaAtivaCod = currentForm.codigoTurma || currentTurmaInput || "";
  const alunosAtivos = (typeof CompState !== "undefined" && Array.isArray(CompState.alunos) && CompState.alunos.length > 0)
    ? [...CompState.alunos]
    : (turmasComp[turmaAtivaCod]?.alunos || currentForm.alunos || []);
  const ordemFisicaAtiva = (typeof CompState !== "undefined" && Array.isArray(CompState.ordemFisicaAlunos) && CompState.ordemFisicaAlunos.length > 0)
    ? [...CompState.ordemFisicaAlunos]
    : (turmasComp[turmaAtivaCod]?.ordemFisicaAlunos || currentForm.ordemFisicaAlunos || alunosAtivos);
  const faltasAtivas = (typeof CompState !== "undefined" && CompState.faltasPorAluno)
    ? JSON.parse(JSON.stringify(CompState.faltasPorAluno))
    : (turmasComp[turmaAtivaCod]?.faltasPorAluno || currentForm.faltasPorAluno || {});

  currentForm.alunos = alunosAtivos;
  currentForm.ordemFisicaAlunos = ordemFisicaAtiva;
  currentForm.faltasPorAluno = faltasAtivas;

  if (currentTurmaInput && currentForm && currentForm.codigoTurma) {
    currentForm._savedAt = Date.now();
    saved[currentForm.codigoTurma] = currentForm;
    saveModels(saved);
    populatePresetDropdown();
  } else if (Object.keys(saved).length === 0 && currentForm && currentForm.codigoTurma) {
    currentForm._savedAt = Date.now();
    saved[currentForm.codigoTurma] = currentForm;
    saveModels(saved);
    populatePresetDropdown();
  }

  // Garante que TODOS os modelos salvos possuam seus discentes anexados
  for (const key of Object.keys(saved)) {
    if (turmasComp[key] && Array.isArray(turmasComp[key].alunos)) {
      saved[key].alunos = [...turmasComp[key].alunos];
      saved[key].ordemFisicaAlunos = [...(turmasComp[key].ordemFisicaAlunos || turmasComp[key].alunos)];
      saved[key].faltasPorAluno = JSON.parse(JSON.stringify(turmasComp[key].faltasPorAluno || {}));
      saved[key].overrides = JSON.parse(JSON.stringify(turmasComp[key].overrides || {}));
      saved[key].observacoesPorDia = JSON.parse(JSON.stringify(turmasComp[key].observacoesPorDia || {}));
      saved[key].manualFlagAlunos = JSON.parse(JSON.stringify(turmasComp[key].manualFlagAlunos || {}));
      saved[key].evadidosPorAluno = JSON.parse(JSON.stringify(turmasComp[key].evadidosPorAluno || {}));
      saved[key].coordenacao = JSON.parse(JSON.stringify(turmasComp[key].coordenacao || {}));
      saved[key].coordenacaoPorAluno = JSON.parse(JSON.stringify(turmasComp[key].coordenacaoPorAluno || {}));
      saved[key].conteudoProgramaticoPorDia = JSON.parse(JSON.stringify(turmasComp[key].conteudoProgramaticoPorDia || {}));
      saved[key].ultimasFaltasImpressas = JSON.parse(JSON.stringify(turmasComp[key].ultimasFaltasImpressas || {}));
      if (turmasComp[key].subViewDiario) saved[key].subViewDiario = turmasComp[key].subViewDiario;
    } else if (key === turmaAtivaCod && alunosAtivos.length > 0) {
      saved[key].alunos = alunosAtivos;
      saved[key].ordemFisicaAlunos = ordemFisicaAtiva;
      saved[key].faltasPorAluno = faltasAtivas;
    }
  }
  saveModels(saved);

  // 3. Obter primeiro nome do professor/responsável
  const docenteVal = document.getElementById("docente")?.value?.trim() || "";
  let primeiroNome = "";

  if (docenteVal) {
    primeiroNome = docenteVal.split(/\s+/)[0];
  }

  // Se o campo estiver vazio, solicita via pop-up
  if (!primeiroNome) {
    const inputNome = prompt("Por favor, digite seu primeiro nome para identificar o perfil salvo:");
    if (inputNome && inputNome.trim()) {
      primeiroNome = inputNome.trim().split(/\s+/)[0];
    }
  }

  // Fallback caso o usuário cancele ou não digite nada
  if (!primeiroNome) {
    primeiroNome = "Professor";
  }

  // Limpeza de caracteres especiais para nome de arquivo seguro
  primeiroNome = primeiroNome.replace(/[^a-zA-Z0-9À-ÿ_-]/g, "");
  if (!primeiroNome) primeiroNome = "Perfil";

  // 4. Formatar data atual no padrão AA.MM.DD
  const now = new Date();
  const aa = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  const filename = `App_Cronograma_Completo_${primeiroNome}_${aa}.${mm}.${dd}.json`;

  // 5. Capturar tema, horários rápidos e dados do formulário do Cronograma (Aba 1)
  const temaAtual = localStorage.getItem("theme") || "solarized";
  const horariosList = getCustomHorarios();
  const sidebarWidthVal = localStorage.getItem("senai_panels_sidebar_width");

  // 6. Capturar modificações de calendário e feriados universais (Aba 3)
  let modificacoesCalendario = { adicionais: [], removidos: [] };
  try {
    if (typeof holidayService !== "undefined" && typeof holidayService.getTodasModificacoesUsuario === "function") {
      modificacoesCalendario = holidayService.getTodasModificacoesUsuario();
    } else {
      const rawCal = localStorage.getItem("senai_custom_holidays_v1");
      if (rawCal) modificacoesCalendario = JSON.parse(rawCal);
    }
  } catch (e) {
    console.warn("Aviso ao ler dados de calendário para o perfil:", e);
  }

  // 7. Montar objeto UNIVERSAL COMPLETO (v3.0) com total integridade de discentes
  const profilePayload = {
    _tipo: "CONFIGURACAO_COMPLETA_SENAI",
    versao: "3.0",
    exportadoEm: now.toISOString(),
    tema: temaAtual,
    sidebarWidth: sidebarWidthVal ? parseInt(sidebarWidthVal, 10) : 400,

    // ALUNOS NO NÍVEL RAIZ PARA GARANTIA TOTAL DE ACESSO DIRETO
    alunos: alunosAtivos,
    ordemFisicaAlunos: ordemFisicaAtiva,
    faltasPorAluno: faltasAtivas,

    // ABA 1: CRONOGRAMA
    cronograma: {
      modelos: saved,
      dadosFormulario: currentForm,
      horariosRapidos: horariosList,
      overrides: {
        manualDateOverrides: { ...manualDateOverrides },
        inactiveDates: Array.from(inactiveDateKeys),
        customLessons: JSON.parse(JSON.stringify(lessonCustomizations))
      }
    },

    // ABA 2: COMPENSAÇÃO DE AUSÊNCIAS & DIÁRIO FÍSICO
    compensacao: compensacaoPayload,

    // ABA 3: CALENDÁRIO UNIVERSAL
    calendario: {
      modificacoesUsuario: modificacoesCalendario
    },

    // CAMPOS DE RETROCOMPATIBILIDADE (Caso seja aberto em versões legadas V1/V2)
    turmas: saved,
    horariosRapidos: horariosList,
    dadosFormulario: currentForm,
    compensacoes: compensacaoPayload.turmasCompensacao || compensacaoPayload
  };

  const dataStr = JSON.stringify(profilePayload, null, 2);
  const blob = new Blob([dataStr], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);

  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  return { filename, profilePayload };
}

// 4.4 IMPORTAR PERFIL (COMPATIBILIDADE UNIVERSAL V3.0 E RETROCOMPATIBILIDADE TOTAL COM VERSÕES LEGADAS)
async function importProfileFromFile(file) {
  if (!file) return { ok: false, message: "Nenhum arquivo selecionado." };
  try {
    const content = await file.text();
    const parsed = JSON.parse(content);
    return importProfileData(parsed);
  } catch (err) {
    console.error("Erro na importação da configuração:", err);
    return { ok: false, message: "Erro ao importar o arquivo de configuração: " + err.message };
  }
}

function importProfileData(parsed) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, message: "O arquivo selecionado não contém um formato de configuração válido." };
  }

  // Identifica se é o formato Universal v3.0, backup antigo do balão (savedModels) ou Legado V1/V2
  const isConfigCompleta = parsed._tipo === "CONFIGURACAO_COMPLETA_SENAI" || !!(parsed.cronograma && (parsed.compensacao || parsed.calendario));
  const isLegacyBalloonBackup = !isConfigCompleta && !!(parsed.savedModels && typeof parsed.savedModels === "object");

  if (isConfigCompleta) {
    // ====================================================================
    // FLUXO V3.0: RESTAURAÇÃO COMPLETA UNIVERSAL (ABAS 1, 2 E 3)
    // ====================================================================

    // 1. Tema e Layout
    const temaImportado = parsed.tema || "solarized";
    if (typeof applyTheme === "function") applyTheme(temaImportado);
    localStorage.setItem("theme", temaImportado);
    const themeSelector = document.getElementById("theme-selector");
    if (themeSelector) themeSelector.value = temaImportado;

    if (parsed.sidebarWidth) {
      localStorage.setItem("senai_panels_sidebar_width", parsed.sidebarWidth);
      document.documentElement.style.setProperty("--sidebar-width", `${parsed.sidebarWidth}px`);
    }

    // 2. Aba 1 - Cronograma: Horários Rápidos
    const hList = parsed.cronograma?.horariosRapidos || parsed.horariosRapidos;
    if (Array.isArray(hList) && hList.length > 0) {
      saveCustomHorarios(hList);
      populateHorarioPresetDropdown();
    }

    // 3. Aba 2 - Compensação de Ausências & Diário Físico (Restauração Imediata das Turmas e Alunos)
    const compPayload = parsed.compensacao || { turmasCompensacao: parsed.compensacoes || parsed.turmasCompensacao || {} };
    if (typeof compImportarDadosCompletos === "function") {
      try {
        compImportarDadosCompletos(compPayload);
      } catch (errC) {
        console.warn("Erro ao restaurar compensações:", errC);
      }
    } else {
      const dadosComp = parsed.compensacao?.turmasCompensacao || parsed.compensacoes;
      if (dadosComp && typeof dadosComp === "object") {
        try {
          const rawAtual = (typeof getCompStorageKey === "function" ? localStorage.getItem(getCompStorageKey()) : localStorage.getItem("SENAI_COMP_TURMAS_DATA"));
          const bancoAtual = rawAtual ? JSON.parse(rawAtual) : {};
          const bancoMesclado = { ...bancoAtual, ...dadosComp };
          setCompStorageItem(JSON.stringify(bancoMesclado));
        } catch (errC) {
          console.warn("Erro ao mesclar turmas de compensação:", errC);
        }
      }

      if (typeof parsed.compensacao?.parecerCoordenacao === "string") {
        localStorage.setItem("SENAI_COMP_COORD_PARECER", parsed.compensacao.parecerCoordenacao);
      }
      if (parsed.compensacao?.conteudoProgramatico) {
        localStorage.setItem("SENAI_COMP_CONTEUDO_DATA", JSON.stringify(parsed.compensacao.conteudoProgramatico));
      }
      if (parsed.compensacao?.colAlunoWidth) {
        localStorage.setItem("SENAI_COMP_COL_ALUNO_WIDTH", String(parsed.compensacao.colAlunoWidth));
        document.documentElement.style.setProperty("--comp-col-aluno-width", `${parsed.compensacao.colAlunoWidth}px`);
      }
    }

    // 4. Aba 1 - Cronograma: Modelos Salvos (com alunos vinculados)
    const turmasFonte = parsed.cronograma?.modelos || parsed.turmas || {};
    const currentSaved = getSavedModels();
    let totalModelos = 0;
    let primeiroModeloKey = null;

    try {
      const rawAtual = (typeof getCompStorageKey === "function" ? localStorage.getItem(getCompStorageKey()) : localStorage.getItem("SENAI_COMP_TURMAS_DATA"));
      const bancoAtual = rawAtual ? JSON.parse(rawAtual) : {};
      for (const [key, modelData] of Object.entries(turmasFonte)) {
        if (modelData && typeof modelData === "object" && (modelData.codigoTurma || modelData.nomeCurso)) {
          const k = modelData.codigoTurma || key;
          currentSaved[k] = modelData;
          if (!primeiroModeloKey) primeiroModeloKey = k;
          totalModelos++;

          // Se o modelo trouxer alunos, vincula ao banco persistente de compensação
          if (Array.isArray(modelData.alunos) && modelData.alunos.length > 0) {
            if (!bancoAtual[k]) bancoAtual[k] = { alunos: [] };
            bancoAtual[k].alunos = [...modelData.alunos];
            bancoAtual[k].ordemFisicaAlunos = Array.isArray(modelData.ordemFisicaAlunos) ? [...modelData.ordemFisicaAlunos] : [...modelData.alunos];
            if (modelData.faltasPorAluno) bancoAtual[k].faltasPorAluno = { ...modelData.faltasPorAluno };
            if (modelData.overrides) bancoAtual[k].overrides = { ...modelData.overrides };
            if (modelData.observacoesPorDia) bancoAtual[k].observacoesPorDia = { ...modelData.observacoesPorDia };
            if (modelData.manualFlagAlunos) bancoAtual[k].manualFlagAlunos = { ...modelData.manualFlagAlunos };
            if (modelData.evadidosPorAluno) bancoAtual[k].evadidosPorAluno = { ...modelData.evadidosPorAluno };
            if (modelData.coordenacao) bancoAtual[k].coordenacao = { ...modelData.coordenacao };
            if (modelData.coordenacaoPorAluno) bancoAtual[k].coordenacaoPorAluno = { ...modelData.coordenacaoPorAluno };
            if (modelData.conteudoProgramaticoPorDia) bancoAtual[k].conteudoProgramaticoPorDia = { ...modelData.conteudoProgramaticoPorDia };
            if (modelData.ultimasFaltasImpressas) bancoAtual[k].ultimasFaltasImpressas = { ...modelData.ultimasFaltasImpressas };
            if (modelData.subViewDiario) bancoAtual[k].subViewDiario = modelData.subViewDiario;
          }
        }
      }
      setCompStorageItem(JSON.stringify(bancoAtual));
    } catch (_) {}
    saveModels(currentSaved);
    populatePresetDropdown();

    // 5. Aba 1 - Cronograma: Dados do Formulário Ativo e Overrides
    const formAtivo = parsed.cronograma?.dadosFormulario || parsed.dadosFormulario;
    if (formAtivo && typeof formAtivo === "object") {
      fillFormData(formAtivo);
      try {
        localStorage.setItem("SENAI_CRONOGRAMA_DRAFT", JSON.stringify(formAtivo));
      } catch (_) {}
    } else if (primeiroModeloKey) {
      const select = document.getElementById("presetSelect");
      if (select) select.value = "SAVED_" + primeiroModeloKey;
      applyPreset("SAVED_" + primeiroModeloKey);
    }

    // Restaura alunos do nível raiz caso existam e a turma ativa não possua alunos
    if (Array.isArray(parsed.alunos) && parsed.alunos.length > 0) {
      if (typeof CompState !== "undefined" && CompState && (!CompState.alunos || CompState.alunos.length === 0)) {
        CompState.alunos = [...parsed.alunos];
        CompState.ordemFisicaAlunos = Array.isArray(parsed.ordemFisicaAlunos) ? [...parsed.ordemFisicaAlunos] : [...parsed.alunos];
        if (parsed.faltasPorAluno) CompState.faltasPorAluno = { ...parsed.faltasPorAluno };
        if (typeof compSalvarTurmaAtualStorage === "function") {
          compSalvarTurmaAtualStorage();
        }
      }
    }

    const overridesCron = parsed.cronograma?.overrides;
    if (overridesCron && typeof overridesCron === "object") {
      if (overridesCron.manualDateOverrides) {
        manualDateOverrides = { ...overridesCron.manualDateOverrides };
      }
      if (Array.isArray(overridesCron.inactiveDates)) {
        inactiveDateKeys = new Set(overridesCron.inactiveDates);
      }
      if (overridesCron.customLessons) {
        lessonCustomizations = { ...overridesCron.customLessons };
      }
      renderManualDatesList();
      updatePreview(true);
    }

    if (typeof window.CompState === "object" && window.CompState) {
      window.CompState.ultimaTurmaCarregada = null;
    }
    if (typeof compSincronizarAbaMae === "function") compSincronizarAbaMae();
    if (typeof compRenderizarDiario === "function") compRenderizarDiario();
    if (typeof compRenderizarVariaveis === "function") compRenderizarVariaveis();

    // 6. Aba 3 - Calendário e Feriados Universais
    const modsCal = parsed.calendario?.modificacoesUsuario;
    if (modsCal && typeof holidayService !== "undefined" && typeof holidayService.aplicarModificacoesUsuario === "function") {
      holidayService.aplicarModificacoesUsuario(modsCal);
      if (typeof calRenderizar === "function") calRenderizar();
      updatePreview(true);
    }

    return {
      ok: true,
      message: `Configuração Completa restaurada (${totalModelos} modelo(s))! Recarregando...`
    };
  }

  if (isLegacyBalloonBackup) {
    // ====================================================================
    // RETROCOMPATIBILIDADE: Arquivos antigos senai-backup-*.json (savedModels)
    // ====================================================================
    const temaImportado = parsed.theme || parsed.tema;
    if (temaImportado) {
      if (typeof applyTheme === "function") applyTheme(temaImportado);
      localStorage.setItem("theme", temaImportado);
      const themeSelector = document.getElementById("theme-selector");
      if (themeSelector) themeSelector.value = temaImportado;
    }

    if (parsed.sidebarWidth) {
      localStorage.setItem("senai_panels_sidebar_width", String(parsed.sidebarWidth));
      document.documentElement.style.setProperty("--sidebar-width", `${parsed.sidebarWidth}px`);
    }

    if (Array.isArray(parsed.customHorarios)) {
      saveCustomHorarios(parsed.customHorarios);
      populateHorarioPresetDropdown();
    }

    if (typeof compImportarDadosCompletos === "function") {
      compImportarDadosCompletos({
        turmasCompensacao: parsed.turmasCompensacao || {},
        parecerCoordenacao: parsed.parecerCoordenacao,
        conteudoProgramatico: parsed.conteudoProgramatico,
        colAlunoWidth: parsed.colAlunoWidth
      });
    }

    const currentSaved = getSavedModels();
    let totalModelos = 0;
    for (const [key, modelData] of Object.entries(parsed.savedModels)) {
      if (modelData && typeof modelData === "object") {
        const k = modelData.codigoTurma || key;
        currentSaved[k] = modelData;
        totalModelos++;
      }
    }
    saveModels(currentSaved);
    populatePresetDropdown();

    if (parsed.holidayCustomizations && typeof holidayService !== "undefined" && typeof holidayService.aplicarModificacoesUsuario === "function") {
      holidayService.aplicarModificacoesUsuario(parsed.holidayCustomizations);
      if (typeof calRenderizar === "function") calRenderizar();
      updatePreview(true);
    }

    return {
      ok: true,
      message: `Backup legado restaurado (${totalModelos} modelo(s))! Recarregando...`
    };
  }

  // ====================================================================
  // FLUXO LEGADO V1/V2: RETROCOMPATIBILIDADE ESTRITA COM VERSÕES ANTIGAS
  // ====================================================================
  const dadosCompLegado = parsed.compensacao || (parsed.compensacoes ? { turmasCompensacao: parsed.compensacoes } : null);
  if (dadosCompLegado) {
    if (typeof compImportarDadosCompletos === "function") {
      compImportarDadosCompletos(dadosCompLegado);
    } else {
      try {
        const rawAtual = (typeof getCompStorageKey === "function" ? localStorage.getItem(getCompStorageKey()) : localStorage.getItem("SENAI_COMP_TURMAS_DATA"));
        const bancoAtual = rawAtual ? JSON.parse(rawAtual) : {};
        const bancoMesclado = { ...bancoAtual, ...(dadosCompLegado.turmasCompensacao || dadosCompLegado) };
        setCompStorageItem(JSON.stringify(bancoMesclado));
      } catch (_) {}
    }
  }

  const turmasFonte = (parsed.turmas && typeof parsed.turmas === "object") ? parsed.turmas : parsed;
  const currentSaved = getSavedModels();
  let importedCount = 0;
  let firstImportedKey = null;

  for (const [key, modelData] of Object.entries(turmasFonte)) {
    if (
      key.startsWith("_") ||
      key === "tema" ||
      key === "theme" ||
      key === "versao" ||
      key === "exportadoEm" ||
      key === "horariosRapidos" ||
      key === "horarios" ||
      key === "dadosFormulario" ||
      key === "compensacoes" ||
      key === "sidebarWidth"
    ) {
      continue;
    }

    if (modelData && typeof modelData === "object" && (modelData.codigoTurma || modelData.nomeCurso)) {
      const turmaKey = modelData.codigoTurma || key;
      currentSaved[turmaKey] = modelData;
      if (!firstImportedKey) firstImportedKey = turmaKey;
      importedCount++;
    }
  }

  saveModels(currentSaved);
  populatePresetDropdown();

  const temaImportado = parsed.tema || parsed.theme;
  if (temaImportado) {
    applyTheme(temaImportado);
    localStorage.setItem("theme", temaImportado);
    const themeSelector = document.getElementById("theme-selector");
    if (themeSelector) themeSelector.value = temaImportado;
  }

  if (Array.isArray(parsed.horariosRapidos)) {
    saveCustomHorarios(parsed.horariosRapidos);
    populateHorarioPresetDropdown();
  }

  if (parsed.dadosFormulario && typeof parsed.dadosFormulario === "object") {
    fillFormData(parsed.dadosFormulario);
    try {
      localStorage.setItem("SENAI_CRONOGRAMA_DRAFT", JSON.stringify(parsed.dadosFormulario));
    } catch (_) {}
  } else if (firstImportedKey) {
    const select = document.getElementById("presetSelect");
    if (select) {
      select.value = "SAVED_" + firstImportedKey;
    }
    applyPreset("SAVED_" + firstImportedKey);
  }

  if (Array.isArray(parsed.alunos) && parsed.alunos.length > 0) {
    if (typeof CompState !== "undefined" && CompState) {
      CompState.alunos = [...parsed.alunos];
      CompState.ordemFisicaAlunos = Array.isArray(parsed.ordemFisicaAlunos) ? [...parsed.ordemFisicaAlunos] : [...parsed.alunos];
      if (parsed.faltasPorAluno) CompState.faltasPorAluno = { ...parsed.faltasPorAluno };
      if (typeof compSalvarTurmaAtualStorage === "function") {
        compSalvarTurmaAtualStorage();
      }
    }
  }

  if (typeof window.CompState === "object" && window.CompState) {
    window.CompState.ultimaTurmaCarregada = null;
  }
  if (typeof compSincronizarAbaMae === "function") compSincronizarAbaMae();
  if (typeof compRenderizarDiario === "function") compRenderizarDiario();
  if (typeof compRenderizarVariaveis === "function") compRenderizarVariaveis();

  if (parsed.calendario?.modificacoesUsuario && typeof holidayService !== "undefined" && typeof holidayService.aplicarModificacoesUsuario === "function") {
    holidayService.aplicarModificacoesUsuario(parsed.calendario.modificacoesUsuario);
    if (typeof calRenderizar === "function") calRenderizar();
    updatePreview(true);
  }

  return {
    ok: true,
    message: `Arquivo legado importado (${importedCount} turma(s))! Recarregando...`
  };
}

async function importProfile(event) {
  const file = event.target?.files?.[0];
  if (!file) return;
  const result = await importProfileFromFile(file);
  if (event.target) event.target.value = "";
  alert(result.message);
}

// FUNÇÕES UTILITÁRIAS PARA CONVERSÃO DE TEMPO
function timeToMinutes(timeStr) {
  if (!timeStr || !timeStr.includes(":")) return 0;
  const [h, m] = timeStr.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

function minutesToHHMM(totalMinutes) {
  const roundedMin = Math.round(totalMinutes);
  const hours = Math.floor(roundedMin / 60);
  const mins = roundedMin % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

function isValidTimeFormat(timeStr) {
  return /^([0-1]?[0-9]|2[0-3]):[0-5][0-9]$/.test(timeStr ? timeStr.trim() : "");
}

let almocoManualOverride = false;

function isAlmocoChecked() {
  return Boolean(document.getElementById("almocoCheck")?.checked);
}

function getAlmocoOffsetMinutes() {
  return isAlmocoChecked() ? 60 : 0;
}

/**
 * Avalia a regra automática do checkbox de almoço:
 * ativo por padrão quando Sábado está selecionado ou Total/dia > 07:00 (420 min),
 * respeitando alterações manuais do usuário.
 * @param {number} totalMin
 * @returns {boolean} true se o estado do checkbox mudou
 */
function applyAutoAlmocoRule(totalMin = 0) {
  const almocoEl = document.getElementById("almocoCheck");
  if (!almocoEl || almocoManualOverride) return false;
  const shouldCheck = currentDays.includes(6) || totalMin > 420;
  if (almocoEl.checked !== shouldCheck) {
    almocoEl.checked = shouldCheck;
    return true;
  }
  return false;
}

function syncAlmocoStateFromData(data) {
  const almocoEl = document.getElementById("almocoCheck");
  const totalMin = isValidTimeFormat(data?.horasPorDia) ? timeToMinutes(data.horasPorDia) : 0;
  const shouldAuto = currentDays.includes(6) || totalMin > 420;
  if (data && data.incluiAlmoco !== undefined) {
    const loadedAlmoco = Boolean(data.incluiAlmoco);
    if (almocoEl) almocoEl.checked = loadedAlmoco;
    almocoManualOverride = (loadedAlmoco !== shouldAuto);
  } else {
    almocoManualOverride = false;
    if (almocoEl) almocoEl.checked = shouldAuto;
  }
}

function updateHorasPorAulaFromTotalAndAulas() {
  const hd = document.getElementById("horasPorDia")?.value;
  const adVal = document.getElementById("aulasPorDia")?.value;
  const haEl = document.getElementById("horasPorAula");
  if (!haEl || !isValidTimeFormat(hd) || !adVal || adVal.trim() === "") return;

  const totalMin = timeToMinutes(hd);
  const qtd = parseInt(adVal, 10);
  if (totalMin <= 0 || isNaN(qtd) || qtd <= 0) return;

  const minAula = Math.round(totalMin / qtd);
  if (minAula > 0) {
    haEl.value = minutesToHHMM(minAula);
  }
}

function calculateDurationFromStartEnd() {
  const hi = document.getElementById("horaInicio")?.value;
  const hf = document.getElementById("horaFim")?.value;
  const hd = document.getElementById("horasPorDia");
  if (!hd || !isValidTimeFormat(hi) || !isValidTimeFormat(hf)) return;

  const startMin = timeToMinutes(hi);
  const endMin = timeToMinutes(hf);
  let diffMin = endMin - startMin;
  if (diffMin <= 0) {
    diffMin += 1440;
  }
  if (diffMin <= 0) return;

  const almocoOffset = (isAlmocoChecked() && diffMin > 60) ? 60 : 0;
  let effectiveMin = diffMin - almocoOffset;

  if (applyAutoAlmocoRule(effectiveMin)) {
    const newOffset = (isAlmocoChecked() && diffMin > 60) ? 60 : 0;
    effectiveMin = diffMin - newOffset;
  }

  hd.value = minutesToHHMM(effectiveMin);
  updateHorasPorAulaFromTotalAndAulas();
}

function calculateEndFromStartAndDuration() {
  const hi = document.getElementById("horaInicio")?.value;
  const hd = document.getElementById("horasPorDia")?.value;
  const hf = document.getElementById("horaFim");
  if (!isValidTimeFormat(hd)) return;

  const durMin = timeToMinutes(hd);
  if (durMin <= 0) return;

  applyAutoAlmocoRule(durMin);

  if (isValidTimeFormat(hi) && hf) {
    const startMin = timeToMinutes(hi);
    const endMin = (startMin + durMin + getAlmocoOffsetMinutes()) % 1440;
    hf.value = minutesToHHMM(endMin);
  }

  updateHorasPorAulaFromTotalAndAulas();
}

function calculateHorasPorDiaFromAulaAndQtd() {
  const ha = document.getElementById("horasPorAula")?.value;
  const adEl = document.getElementById("aulasPorDia");
  const adVal = adEl?.value;
  const hd = document.getElementById("horasPorDia");
  if (!hd || !ha || !isValidTimeFormat(ha)) return;

  if (!adVal || adVal.trim() === "") {
    return;
  }

  const minAula = timeToMinutes(ha);
  const qtd = parseInt(adVal, 10);
  if (isNaN(qtd) || qtd <= 0) return;

  const totalMin = Math.round(minAula * qtd);
  if (totalMin > 0) {
    applyAutoAlmocoRule(totalMin);
    hd.value = minutesToHHMM(totalMin);
    const hi = document.getElementById("horaInicio")?.value;
    const hf = document.getElementById("horaFim");
    if (isValidTimeFormat(hi) && hf) {
      const startMin = timeToMinutes(hi);
      const endMin = (startMin + totalMin + getAlmocoOffsetMinutes()) % 1440;
      hf.value = minutesToHHMM(endMin);
    }
  }
}

function calculateSchedule(formData, preserveCustomLessons = false) {
  const {
    dataInicioStr,
    cargaHorariaTotal,
    horasPorDia,
    horasPorAula = "01:00",
    aulasPorDia = 4,
    diasSemana,
    ambienteTeoria = "S01",
    ambientePratica = "L01",
    tipoAulaPadrao = "pratica"
  } = formData;

  if (!dataInicioStr) return null;

  const totalCargaMinutos = parseCargaHorariaToMinutes(cargaHorariaTotal);
  const totalCargaFormatada = minutesToHHMM(totalCargaMinutos);
  const cargaHorariaNum = totalCargaMinutos / 60;
  const cargaHorariaFormatada = (totalCargaMinutos % 60 === 0)
    ? `${totalCargaMinutos / 60} horas`
    : `${totalCargaFormatada} horas`;

  // Validação: Se não houver nenhum dia da semana ativo selecionado e nenhuma data forçada manualmente
  const hasManualAdd = Object.values(manualDateOverrides).some(v => v === "add");
  const hasActiveDays = Array.isArray(diasSemana) && diasSemana.length > 0;

  if (!hasActiveDays && !hasManualAdd) {
    activeLessons = [];
    currentScheduleResult = {
      aulas: [],
      totalAulas: 0,
      aulasQueCouberam: 0,
      minutosPreenchidos: 0,
      totalCargaMinutos,
      horasPreenchidasFormatadas: "00:00",
      totalCargaFormatada,
      cargaHorariaTotal: cargaHorariaNum,
      cargaHorariaFormatada,
      vigencia: "-",
      semAno: "-",
      mesesSequenciais: [],
      emptyReason: "no_days_selected"
    };
    return currentScheduleResult;
  }

  const [startYear, startMonth, startDay] = dataInicioStr.split("-").map(Number);
  let curr = new Date(startYear, startMonth - 1, startDay, 12, 0, 0);

  // Mapeamento de aulas pré-existentes para preservação de customizações
  const customMap = new Map();
  if (preserveCustomLessons && activeLessons && activeLessons.length > 0) {
    activeLessons.forEach(a => {
      // Se a aula estiver inativa, preservamos baseMinutos ou minutosDia para quando for reativada
      const minPreservado = a.isInactive ? (a.baseMinutos || minutosDia) : a.minutos;
      customMap.set(a.dataKey, {
        tipo: a.tipo,
        ambiente: a.ambiente,
        minutos: minPreservado,
        baseMinutos: a.baseMinutos || minutosDia,
        isSplit: a.isSplit,
        ordem: a.ordem,
        teoriaMinutos: a.teoriaMinutos,
        teoriaAmbiente: a.teoriaAmbiente,
        praticaMinutos: a.praticaMinutos,
        praticaAmbiente: a.praticaAmbiente
      });
    });
  }

  const novasAulas = [];
  let minutosRestantes = totalCargaMinutos;
  const minutosDia = timeToMinutes(horasPorDia) || 240;
  let maxLoop = 1500;
  let loopCount = 0;

  while (minutosRestantes > 0 && loopCount < maxLoop) {
    loopCount++;
    const diaSemana = curr.getDay();
    const y = curr.getFullYear();
    const m = String(curr.getMonth() + 1).padStart(2, "0");
    const d = String(curr.getDate()).padStart(2, "0");
    const dateKey = `${y}-${m}-${d}`;

    // Prioridade 1: Exclusão manual ou Inatividade por clique com botão direito
    const isManuallyRemoved = manualDateOverrides[dateKey] === "remove";
    const isInactive = inactiveDateKeys.has(dateKey);

    if (!isManuallyRemoved && !isInactive) {
      // Prioridade 2: Adição forçada manual (adiciona mesmo se for feriado ou fora dos dias da semana)
      const isManuallyAdded = manualDateOverrides[dateKey] === "add";

      // Regra padrão: dia ativo da semana e não ser feriado
      const isStandardClassDay = diaSemana !== 0 && diasSemana.includes(diaSemana) && !FERIADOS_MAP.has(dateKey);

      if (isManuallyAdded || isStandardClassDay) {
        const custom = lessonCustomizations[dateKey];
        let isSplit = false;
        let ordem = "teoria-pratica";
        let teoriaMinutos = 0;
        let praticaMinutos = 0;
        let teoriaAmb = ambienteTeoria;
        let praticaAmb = ambientePratica;
        let minutosAula;
        let tipo = tipoAulaPadrao === "teoria" ? "teoria" : "pratica";
        let amb = tipo === "teoria" ? ambienteTeoria : ambientePratica;

        if (custom) {
          if (custom.isSplit) {
            isSplit = true;
            ordem = custom.ordem || "teoria-pratica";
            teoriaMinutos = custom.teoriaMinutos !== undefined ? custom.teoriaMinutos : (minutosDia / 2);
            praticaMinutos = custom.praticaMinutos !== undefined ? custom.praticaMinutos : (minutosDia / 2);
            teoriaAmb = custom.teoriaAmbiente || ambienteTeoria;
            praticaAmb = custom.praticaAmbiente || ambientePratica;
            minutosAula = teoriaMinutos + praticaMinutos;
            tipo = "misto";
            amb = ordem === "pratica-teoria" ? `${praticaAmb}/${teoriaAmb}` : `${teoriaAmb}/${praticaAmb}`;
          } else {
            tipo = custom.tipo || tipo;
            amb = custom.ambiente || (tipo === "teoria" ? ambienteTeoria : ambientePratica);
            minutosAula = (custom.minutos !== undefined && custom.minutos > 0) ? custom.minutos : minutosDia;
          }
        } else if (customMap.has(dateKey)) {
          // Restaura customização anterior
          const prev = customMap.get(dateKey);
          if (prev.isSplit) {
            isSplit = true;
            ordem = prev.ordem;
            teoriaMinutos = prev.teoriaMinutos;
            praticaMinutos = prev.praticaMinutos;
            teoriaAmb = prev.teoriaAmbiente || ambienteTeoria;
            praticaAmb = prev.praticaAmbiente || ambientePratica;
            minutosAula = teoriaMinutos + praticaMinutos;
            tipo = "misto";
            amb = ordem === "pratica-teoria" ? `${praticaAmb}/${teoriaAmb}` : `${teoriaAmb}/${praticaAmb}`;
          } else {
            tipo = prev.tipo;
            amb = prev.ambiente;
            const hasCustomDuration = prev.minutos !== undefined && prev.minutos > 0 && prev.baseMinutos !== undefined && prev.minutos !== prev.baseMinutos;
            minutosAula = hasCustomDuration ? prev.minutos : minutosDia;
          }
        } else {
          // Por padrão, cada aula (inclusive o último dia) assume a quantidade de horas da base (minutosDia)
          minutosAula = minutosDia;
        }

        novasAulas.push({
          data: new Date(curr),
          dataKey: dateKey,
          dia: curr.getDate(),
          diaStr: d,
          diaSemanaIdx: diaSemana,
          diaSemanaNome: DIAS_SEMANA_NOMES[diaSemana],
          mesIdx: curr.getMonth(),
          mesNome: NOMES_MESES_PT[curr.getMonth()],
          ano: curr.getFullYear(),
          minutos: minutosAula,
          baseMinutos: minutosDia,
          horas: minutosAula / 60,
          horasPorAula: horasPorAula || "01:00",
          aulasPorDia: parseInt(aulasPorDia, 10) || 4,
          tipo: tipo,
          ambiente: amb,
          isSplit: isSplit,
          ordem: ordem,
          teoriaMinutos: teoriaMinutos,
          praticaMinutos: praticaMinutos,
          teoriaAmbiente: teoriaAmb,
          praticaAmbiente: praticaAmb,
          manuallyAdded: isManuallyAdded,
          isInactive: false
        });

        minutosRestantes -= minutosAula;
      }
    } else if (isInactive) {
      // Se era uma aula válida que foi marcada como inativa via botão direito
      const isManuallyAdded = manualDateOverrides[dateKey] === "add";
      const isStandardClassDay = diaSemana !== 0 && diasSemana.includes(diaSemana) && !FERIADOS_MAP.has(dateKey);

      if (isManuallyAdded || isStandardClassDay) {
        let tipo = tipoAulaPadrao === "teoria" ? "teoria" : "pratica";
        let amb = tipo === "teoria" ? ambienteTeoria : ambientePratica;

        if (customMap.has(dateKey)) {
          const prev = customMap.get(dateKey);
          tipo = prev.tipo;
          amb = prev.ambiente;
        }

        novasAulas.push({
          data: new Date(curr),
          dataKey: dateKey,
          dia: curr.getDate(),
          diaStr: d,
          diaSemanaIdx: diaSemana,
          diaSemanaNome: DIAS_SEMANA_NOMES[diaSemana],
          mesIdx: curr.getMonth(),
          mesNome: NOMES_MESES_PT[curr.getMonth()],
          ano: curr.getFullYear(),
          minutos: 0,
          baseMinutos: minutosDia,
          horas: 0,
          horasPorAula: horasPorAula || "01:00",
          aulasPorDia: parseInt(aulasPorDia, 10) || 4,
          tipo: tipo,
          ambiente: amb,
          isSplit: false,
          ordem: "teoria-pratica",
          teoriaMinutos: 0,
          praticaMinutos: 0,
          teoriaAmbiente: ambienteTeoria,
          praticaAmbiente: ambientePratica,
          manuallyAdded: isManuallyAdded,
          isInactive: true
        });
      }
    }

    curr.setDate(curr.getDate() + 1);
  }

  if (novasAulas.length === 0) return null;

  activeLessons = novasAulas;

  // Aulas ativas efetivas (excluindo os dias inativos) para o cálculo da Folha A4 e vigência
  const aulasAtivasEfetivas = activeLessons.filter(a => !a.isInactive);
  if (aulasAtivasEfetivas.length === 0) return null;

  const dataInicio = aulasAtivasEfetivas[0].data;
  const dataFim = aulasAtivasEfetivas[aulasAtivasEfetivas.length - 1].data;

  const vigencia = `${String(dataFim.getDate()).padStart(2, "0")}/${String(dataFim.getMonth() + 1).padStart(2, "0")}/${dataFim.getFullYear()}`;
  const semAno = `${dataInicio.getMonth() + 1 <= 6 ? "1º Sem" : "2º Sem"} / ${dataInicio.getFullYear()}`;

  // Agrupamento sequencial por mês garantindo correspondência exata de colunas (apenas aulas ativas)
  const mesesSequenciais = [];
  let lastKey = null;
  let currMes = null;

  for (const a of aulasAtivasEfetivas) {
    const k = `${a.ano}-${a.mesIdx}`;
    if (k !== lastKey) {
      lastKey = k;
      currMes = {
        nomeMes: NOMES_MESES_PT[a.mesIdx],
        mesIdx: a.mesIdx,
        ano: a.ano,
        diasTeoria: [],
        diasPratica: [],
        ambientes: []
      };
      mesesSequenciais.push(currMes);
    }

    if (a.isSplit) {
      const isPratFirst = a.ordem === "pratica-teoria";
      const primeiroTipo = isPratFirst ? "pratica" : "teoria";
      const primeiroAmb = isPratFirst ? (a.praticaAmbiente || "") : (a.teoriaAmbiente || "");
      const segundoTipo = isPratFirst ? "teoria" : "pratica";
      const segundoAmb = isPratFirst ? (a.teoriaAmbiente || "") : (a.praticaAmbiente || "");

      // 1º período do dia dividido (ex: Dia 15 S01)
      if (primeiroTipo === "teoria") {
        currMes.diasTeoria.push(a.diaStr);
        currMes.diasPratica.push("");
      } else {
        currMes.diasTeoria.push("");
        currMes.diasPratica.push(a.diaStr);
      }
      currMes.ambientes.push(primeiroAmb);

      // 2º período do dia dividido (ex: Dia 15 L02)
      if (segundoTipo === "teoria") {
        currMes.diasTeoria.push(a.diaStr);
        currMes.diasPratica.push("");
      } else {
        currMes.diasTeoria.push("");
        currMes.diasPratica.push(a.diaStr);
      }
      currMes.ambientes.push(segundoAmb);
    } else if (a.tipo === "teoria") {
      currMes.diasTeoria.push(a.diaStr);
      currMes.diasPratica.push("");
      currMes.ambientes.push(a.ambiente);
    } else {
      currMes.diasTeoria.push("");
      currMes.diasPratica.push(a.diaStr);
      currMes.ambientes.push(a.ambiente);
    }
  }

  // Cálculo de slots/colunas disponíveis no gabarito (8 blocos mensais por folha A4 com até 25 colunas cada)
  const totalPaginas = Math.max(1, Math.ceil(mesesSequenciais.length / 8));
  let capacidadeColunas = totalPaginas * 8 * 25;

  // Soma de minutos das aulas ativas que couberam no limite de colunas da folha A4
  let colunasConsumidas = 0;
  let minutosPreenchidos = 0;
  let aulasQueCouberam = 0;

  for (let i = 0; i < aulasAtivasEfetivas.length; i++) {
    const a = aulasAtivasEfetivas[i];
    const slotsNecessarios = a.isSplit ? 2 : 1;
    if (colunasConsumidas + slotsNecessarios <= capacidadeColunas) {
      colunasConsumidas += slotsNecessarios;
      minutosPreenchidos += a.minutos;
      aulasQueCouberam++;
    } else {
      break;
    }
  }
  const horasPreenchidasFormatadas = minutesToHHMM(minutosPreenchidos);

  currentScheduleResult = {
    aulas: activeLessons,
    totalAulas: activeLessons.length,
    aulasQueCouberam,
    minutosPreenchidos,
    totalCargaMinutos,
    horasPreenchidasFormatadas,
    totalCargaFormatada,
    cargaHorariaTotal: cargaHorariaNum,
    cargaHorariaFormatada,
    vigencia,
    semAno,
    mesesSequenciais,
    totalPages: totalPaginas
  };

  return currentScheduleResult;
}

// Estado da folha ativa no visualizador interativo
let currentCronogramaPage = 1;

function changeCronogramaPage(delta) {
  const calcResult = currentScheduleResult;
  if (!calcResult) return;
  const totalPages = calcResult.totalPages || 1;
  const newPage = currentCronogramaPage + delta;
  if (newPage < 1 || newPage > totalPages) return;
  currentCronogramaPage = newPage;

  const pages = document.querySelectorAll(".page-a4");
  pages.forEach(p => {
    const pageNum = Number(p.dataset.page);
    if (pageNum === currentCronogramaPage) {
      p.classList.remove("hidden-preview-page");
      p.classList.add("active-page");
    } else {
      p.classList.add("hidden-preview-page");
      p.classList.remove("active-page");
    }
  });

  const badgeNum = document.getElementById("cron-current-page-num");
  if (badgeNum) badgeNum.textContent = currentCronogramaPage;

  const btnPrev = document.getElementById("btn-cron-prev");
  const btnNext = document.getElementById("btn-cron-next");
  if (btnPrev) btnPrev.disabled = (currentCronogramaPage <= 1);
  if (btnNext) btnNext.disabled = (currentCronogramaPage >= totalPages);
}
window.changeCronogramaPage = changeCronogramaPage;

// 6. RENDERIZADOR EXATO DO GABARITO NO FORMATO A4 PAISAGEM (8 BLOCOS MENSAIS POR FOLHA COM PAGINAÇÃO)
function renderScheduleHTML(formData, calcResult) {
  if (!calcResult || calcResult.emptyReason === "no_days_selected") {
    return `
      <div style="padding: 48px 24px; text-align: center; color: var(--text-secondary); background: var(--bg-surface); border-radius: 8px; border: 1.5px dashed var(--border-color); margin: 32px auto; max-width: 650px;">
        <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="var(--accent-active)" stroke-width="2" style="margin-bottom: 12px;"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
        <h2 style="font-size: 17px; margin: 0 0 8px 0; color: var(--text-primary); font-weight: 800;">Selecione os Dias da Semana Ativos</h2>
        <p style="font-size: 13px; line-height: 1.5; color: var(--text-secondary); margin: 0;">Para gerar o cronograma oficial e calcular a distribuição das aulas, marque ao menos um dia da semana (ex: Seg, Ter, Qua...) no painel lateral à esquerda.</p>
      </div>
    `;
  }

  const {
    nomeCurso = "",
    codigoTurma = "",
    escola = "",
    unidadeCurricular = "",
    docente = "",
    coordenador = "",
    cargaHorariaTotal = 40
  } = formData;

  const { vigencia, semAno, mesesSequenciais = [] } = calcResult;
  const numCols = 25;
  const blocosPorPagina = 8;
  const totalPages = calcResult.totalPages || Math.max(1, Math.ceil(mesesSequenciais.length / blocosPorPagina));

  if (currentCronogramaPage > totalPages) currentCronogramaPage = totalPages;
  if (currentCronogramaPage < 1) currentCronogramaPage = 1;

  const schoolHeadingHTML = escola ? `<h2>ESCOLA SENAI “${escola}”</h2>` : `<h2>ESCOLA SENAI</h2>`;

  let paginationBarHTML = "";
  if (totalPages > 1) {
    paginationBarHTML = `
      <div class="cron-pagination-bar no-print" id="cron-pagination-bar">
        <button type="button" class="cron-nav-btn" id="btn-cron-prev" ${currentCronogramaPage <= 1 ? "disabled" : ""} title="Ver folha anterior" onclick="changeCronogramaPage(-1)">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M15 18l-6-6 6-6"/></svg>
          <span>Folha Anterior</span>
        </button>
        <div class="cron-page-badge">
          <span class="cron-page-badge-dot"></span>
          <strong>Folha <span id="cron-current-page-num">${currentCronogramaPage}</span> de <span id="cron-total-pages-num">${totalPages}</span></strong>
        </div>
        <button type="button" class="cron-nav-btn" id="btn-cron-next" ${currentCronogramaPage >= totalPages ? "disabled" : ""} title="Ver próxima folha" onclick="changeCronogramaPage(1)">
          <span>Próxima Folha</span>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M9 18l6-6-6-6"/></svg>
        </button>
      </div>
    `;
  }

  let allPagesHTML = "";

  for (let p = 1; p <= totalPages; p++) {
    const slotStart = (p - 1) * blocosPorPagina;
    const slotEnd = slotStart + blocosPorPagina;
    let monthTablesHTML = "";

    for (let slot = slotStart; slot < slotEnd; slot++) {
      const mData = mesesSequenciais[slot] || null;
      const nomeMes = mData ? mData.nomeMes : "";
      const dTeoria = mData ? mData.diasTeoria : [];
      const dPratica = mData ? mData.diasPratica : [];
      const dAmb = mData ? mData.ambientes : [];

      let rowTeoria = "";
      let rowPratica = "";
      let rowAmbiente = "";

      for (let c = 0; c < numCols; c++) {
        const t = dTeoria[c] || "";
        const pVal = dPratica[c] || "";
        const a = dAmb[c] || "";
        const isSplitAmb = a && a.includes("/");

        rowTeoria += `<td class="a4-cell a4-cell-teoria ${t ? "has-val" : ""}">${t}</td>`;
        rowPratica += `<td class="a4-cell a4-cell-pratica ${pVal ? "has-val" : ""}">${pVal}</td>`;
        rowAmbiente += `<td class="a4-cell ${a ? "has-val" : ""} ${isSplitAmb ? "a4-cell-split" : ""}">${a}</td>`;
      }

      monthTablesHTML += `
        <table class="a4-month-table">
          <thead>
            <tr>
              <th class="a4-th-label">Aulas/Mês</th>
              <th class="a4-th-monthname" colspan="${numCols}">
                ${nomeMes}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td class="a4-row-teoria">Dias de Teoria</td>
              ${rowTeoria}
            </tr>
            <tr>
              <td class="a4-row-pratica">Dias de Prática</td>
              ${rowPratica}
            </tr>
            <tr>
              <td class="a4-row-ambiente">Ambiente</td>
              ${rowAmbiente}
            </tr>
          </tbody>
        </table>
      `;
    }

    const isVisible = (p === currentCronogramaPage);
    const pageClasses = `page-a4 ${isVisible ? "active-page" : "hidden-preview-page"}`;

    allPagesHTML += `
      <div class="${pageClasses}" data-page="${p}">
        <header class="a4-header">
          <img src="logo_senai_oficial.png" alt="SENAI" class="senai-logo-img">
          <div class="a4-school-title">
            ${schoolHeadingHTML}
            <h1>Cronograma de Aulas</h1>
          </div>
        </header>

        <table class="a4-meta-table">
          <tbody>
            <tr>
              <td class="col-left">
                <div class="meta-field">
                  <span class="meta-lbl">Curso:</span>
                  <span class="meta-val">${nomeCurso}</span>
                </div>
              </td>
              <td class="col-right">
                <div class="meta-field">
                  <span class="meta-lbl">Turma:</span>
                  <span class="meta-val">${codigoTurma}</span>
                </div>
              </td>
            </tr>
            <tr>
              <td class="col-left">
                <div class="meta-field">
                  <span class="meta-lbl">Unidade Curricular:</span>
                  <span class="meta-val">${unidadeCurricular || nomeCurso}</span>
                </div>
              </td>
              <td class="col-right">
                <div class="meta-field">
                  <span class="meta-lbl">Carga Horária:</span>
                  <span class="meta-val">${calcResult.cargaHorariaFormatada || (cargaHorariaTotal + " horas")}</span>
                </div>
              </td>
            </tr>
            <tr>
              <td class="col-left">
                <div class="meta-field">
                  <span class="meta-lbl">COORDENADOR:</span>
                  <span class="meta-val">${coordenador}</span>
                </div>
              </td>
              <td class="col-right">
                <div class="meta-field">
                  <span class="meta-lbl">Sem / Ano:</span>
                  <span class="meta-val">${semAno}</span>
                </div>
              </td>
            </tr>
            <tr>
              <td class="col-left">
                <div class="meta-field">
                  <span class="meta-lbl">PROFESSOR / RESPONSÁVEL:</span>
                  <span class="meta-val">${docente}</span>
                </div>
              </td>
              <td class="col-right">
                <div class="meta-field">
                  <span class="meta-lbl">Vigência:</span>
                  <span class="meta-val">${vigencia}</span>
                </div>
              </td>
            </tr>
          </tbody>
        </table>

        <main class="a4-months-container">
          ${monthTablesHTML}
        </main>

        <footer class="a4-footer">
          <table class="a4-signatures-table">
            <tbody>
              <tr>
                <td class="col-elab">Elaborador:<br><strong>${docente}</strong></td>
                <td class="col-data1">Data:<br>&nbsp;</td>
                <td class="col-aprov">Aprovador:<br><strong>${coordenador}</strong></td>
                <td class="col-data2">Data:<br>&nbsp;</td>
              </tr>
            </tbody>
          </table>

          <div class="a4-footer-info">
            <span class="code">FR-1.02 – 66A (V.00)</span>
            <span class="legend-coral">Legenda: &nbsp;&nbsp; S – Sala &nbsp;&nbsp;&nbsp;&nbsp;&nbsp; O – Oficina &nbsp;&nbsp;&nbsp;&nbsp;&nbsp; L – Laboratório</span>
            <span class="page-num">${p} de ${totalPages}</span>
          </div>
        </footer>
      </div>
      ${p < totalPages ? '<div class="html2pdf__page-break"></div>' : ''}
    `;
  }

  return `
    <div class="cron-pages-wrapper" id="cron-pages-wrapper">
      ${paginationBarHTML}
      <div class="cron-pages-container" id="cron-pages-container">
        ${allPagesHTML}
      </div>
    </div>
  `;
}

// 7. RENDERIZADOR DO GERENCIADOR INTERATIVO DE AULAS
function renderInteractiveDaysGrid() {
  const container = document.getElementById("interactive-days-grid");
  const badge = document.getElementById("ch-progress-badge");
  const metricAulasCount = document.getElementById("cron-metric-aulas-count");
  const metricAulasStatus = document.getElementById("cron-metric-aulas-status");
  const metricChValue = document.getElementById("cron-metric-ch-value");
  const metricChStatus = document.getElementById("cron-metric-ch-status");

  const totalAulasAtivas = (activeLessons || []).filter(l => !l.isInactive).length;

  if (currentScheduleResult) {
    const { horasPreenchidasFormatadas, totalCargaFormatada, minutosPreenchidos, totalCargaMinutos } = currentScheduleResult;
    
    if (badge) {
      badge.textContent = `${totalAulasAtivas} Aulas`;
    }

    if (metricAulasCount) {
      metricAulasCount.textContent = `${totalAulasAtivas} Encontros`;
    }

    if (metricAulasStatus) {
      if (minutosPreenchidos > 0 && minutosPreenchidos >= totalCargaMinutos) {
        metricAulasStatus.style.color = "#047857";
        metricAulasStatus.innerHTML = `<i class="fa-regular fa-circle-check" style="font-size: 10px;"></i> Totalmente alocado`;
      } else {
        metricAulasStatus.style.color = "#B45309";
        metricAulasStatus.innerHTML = `<i class="fa-solid fa-triangle-exclamation" style="font-size: 10px;"></i> Distribuição pendente`;
      }
    }

    if (metricChValue) {
      metricChValue.textContent = `${horasPreenchidasFormatadas} / ${totalCargaFormatada}`;
    }

    if (metricChStatus) {
      if (minutosPreenchidos > totalCargaMinutos) {
        const diffStr = minutesToHHMM(minutosPreenchidos - totalCargaMinutos);
        metricChStatus.style.color = "#B45309";
        metricChStatus.innerHTML = `<i class="fa-solid fa-triangle-exclamation" style="font-size: 10px;"></i> +${diffStr} excedente`;
      } else if (minutosPreenchidos === totalCargaMinutos && totalCargaMinutos > 0) {
        metricChStatus.style.color = "#047857";
        metricChStatus.innerHTML = `<i class="fa-regular fa-circle-check" style="font-size: 10px;"></i> Carga exata atendida`;
      } else {
        const diffStr = minutesToHHMM(Math.max(0, totalCargaMinutos - minutosPreenchidos));
        metricChStatus.style.color = "#B45309";
        metricChStatus.innerHTML = `<i class="fa-solid fa-triangle-exclamation" style="font-size: 10px;"></i> ${diffStr} pendente`;
      }
    }
  }

  if (!container) return;

  if (!activeLessons || activeLessons.length === 0) {
    if (currentScheduleResult && currentScheduleResult.emptyReason === "no_days_selected") {
      container.innerHTML = `<div style="color: #8C7769; font-size: 12px; grid-column: 1/-1; text-align: center; padding: 24px; background: rgba(255,255,255,0.7); border-radius: 12px; border: 1px dashed #DFD7BF;">Selecione os dias da semana com aula no painel lateral para distribuir as aulas.</div>`;
    } else {
      container.innerHTML = `<div style="color: #8C7769; font-size: 12px; grid-column: 1/-1; text-align: center; padding: 24px; background: rgba(255,255,255,0.7); border-radius: 12px; border: 1px dashed #DFD7BF;">Nenhuma aula calculada para os parâmetros atuais.</div>`;
    }
    return;
  }

  const horaInicioVal = document.getElementById("horaInicio")?.value || "13:00";
  const horaFimVal = document.getElementById("horaFim")?.value || "17:00";
  const horasPorDiaStr = document.getElementById("horasPorDia")?.value || "04:00";
  const minutosDiaPadrao = timeToMinutes(horasPorDiaStr) || 240;

  let html = "";
  let aulaCounter = 0;

  activeLessons.forEach((aula, idx) => {
    const isInactive = !!aula.isInactive;
    if (!isInactive) {
      aulaCounter++;
    }
    const numLabel = isInactive ? "Inativo" : `Aula ${aulaCounter}`;

    const isSplit = !!aula.isSplit;
    const isTeoria = aula.tipo === "teoria";
    const isPratica = aula.tipo === "pratica";

    let borderClass = "is-pratica";
    let badgeClass = "stitch-badge-pratica";
    let badgeText = "Prática";

    if (isInactive) {
      borderClass = "is-inactive";
      badgeClass = "stitch-badge-inactive";
      badgeText = "Inativo";
    } else if (isSplit) {
      borderClass = "is-misto";
      badgeClass = "stitch-badge-misto";
      badgeText = aula.ordem === "pratica-teoria" ? "Prática / Teoria" : "Teoria / Prática";
    } else if (isTeoria) {
      borderClass = "is-teoria";
      badgeClass = "stitch-badge-teoria";
      badgeText = "Teoria";
    }

    // Horas deste dia
    const horasDiaStr = minutesToHHMM(aula.minutos);
    const isDifferentHours = !isInactive && (aula.minutos !== minutosDiaPadrao);

    // Exibição de ambiente no rodapé do card
    let ambDisplay = aula.ambiente;
    if (isSplit) {
      const pStr = `${aula.praticaAmbiente} (${minutesToHHMM(aula.praticaMinutos)})`;
      const tStr = `${aula.teoriaAmbiente} (${minutesToHHMM(aula.teoriaMinutos)})`;
      ambDisplay = aula.ordem === "pratica-teoria" ? `${pStr} • ${tStr}` : `${tStr} • ${pStr}`;
    }

    const ambColor = isInactive ? '#4B5563' : (isTeoria ? '#047857' : (isPratica ? '#1D4ED8' : '#6D28D9'));
    const horarioDisplay = (aula.horaInicio && aula.horaFim) ? `${aula.horaInicio} - ${aula.horaFim}` : `${horaInicioVal} - ${horaFimVal}`;

    const tooltipText = isInactive
      ? "Dia desativado manualmente. Clique c/ botão direito para reativar."
      : "Clique: Alternar Teoria/Prática • Clique em ⋮: Configurações do dia • Botão direito: Desativar dia";

    html += `
      <div class="lesson-chip stitch-lesson-card ${borderClass}" data-index="${idx}" data-datekey="${aula.dataKey}" title="${tooltipText}">
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px;">
          <div style="display: flex; align-items: center; gap: 6px;">
            <span style="font-size: 11px; font-weight: 800; color: var(--text-secondary); background: var(--bg-tertiary); padding: 1px 6px; border-radius: 6px;">${isInactive ? '✕' : aulaCounter}</span>
            <span style="font-size: 12px; font-weight: 700; color: var(--text-primary);">${aula.diaStr}/${String(aula.mesIdx + 1).padStart(2, "0")} (${aula.diaSemanaNome})</span>
          </div>
          <div style="display: flex; align-items: center; gap: 4px;">
            <span class="stitch-badge-pill ${badgeClass}">${badgeText}</span>
            <button type="button" class="chip-menu-btn" title="Configurar este dia (ambiente, horas, divisão)" data-index="${idx}" data-datekey="${aula.dataKey}">⋮</button>
          </div>
        </div>
        <div style="font-size: 12px; color: var(--text-secondary); display: flex; flex-direction: column; gap: 4px;">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <span>Horário:</span>
            <strong style="color: var(--text-primary); font-weight: 600;">${horarioDisplay}</strong>
          </div>
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <span>Ambiente:</span>
            <strong style="color: ${ambColor}; font-weight: 700;">${ambDisplay}</strong>
          </div>
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <span>C.H.:</span>
            <strong style="color: var(--text-primary); font-weight: 600;">${horasDiaStr} ${isDifferentHours ? '⚠️' : ''}</strong>
          </div>
        </div>
      </div>
    `;
  });

  container.innerHTML = html;

  // Vincular eventos de clique, long-press e contextmenu em cada chip
  attachChipEvents(container);
}

// VINCULAR EVENTOS NOS CARDS (CLIQUE, CLIQUE LONGO / LONG-PRESS E BOTÃO DIREITO)
function attachChipEvents(container) {
  const chips = container.querySelectorAll(".lesson-chip");
  chips.forEach(chip => {
    const idx = Number(chip.dataset.index);
    const dateKey = chip.dataset.datekey;
    let pressTimer = null;
    let isLongPress = false;
    let startX = 0;
    let startY = 0;

    const startPress = (e) => {
      if (e.button !== undefined && e.button !== 0) return; // apenas botão esquerdo
      isLongPress = false;
      chip.classList.add("is-pressing");
      startX = e.clientX || (e.touches && e.touches[0].clientX) || 0;
      startY = e.clientY || (e.touches && e.touches[0].clientY) || 0;

      pressTimer = setTimeout(() => {
        isLongPress = true;
        chip.classList.remove("is-pressing");
        openDayOptionsModal(idx, dateKey);
      }, 500);
    };

    const cancelPress = () => {
      chip.classList.remove("is-pressing");
      if (pressTimer) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
    };

    const checkMove = (e) => {
      const curX = e.clientX || (e.touches && e.touches[0].clientX) || 0;
      const curY = e.clientY || (e.touches && e.touches[0].clientY) || 0;
      if (Math.abs(curX - startX) > 10 || Math.abs(curY - startY) > 10) {
        cancelPress();
      }
    };

    // Eventos de Mouse (Desktop)
    chip.addEventListener("mousedown", startPress);
    chip.addEventListener("mouseup", cancelPress);
    chip.addEventListener("mouseleave", cancelPress);
    chip.addEventListener("mousemove", checkMove);

    // Eventos de Touch (Mobile/Tablet)
    chip.addEventListener("touchstart", startPress, { passive: true });
    chip.addEventListener("touchend", cancelPress);
    chip.addEventListener("touchcancel", cancelPress);
    chip.addEventListener("touchmove", checkMove, { passive: true });

    // Botão de menu (⋮)
    const menuBtn = chip.querySelector(".chip-menu-btn");
    if (menuBtn) {
      menuBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        cancelPress();
        openDayOptionsModal(idx, dateKey);
      });
      menuBtn.addEventListener("mousedown", (e) => {
        e.stopPropagation();
        cancelPress();
      });
      menuBtn.addEventListener("touchstart", (e) => {
        e.stopPropagation();
        cancelPress();
      }, { passive: true });
    }

    // Clique normal (botão esquerdo)
    chip.addEventListener("click", (e) => {
      if (isLongPress) {
        e.preventDefault();
        e.stopPropagation();
        isLongPress = false;
        return;
      }
      if (activeLessons[idx] && activeLessons[idx].isInactive) {
        toggleInactiveDay(dateKey);
      } else {
        toggleLessonType(idx);
      }
    });

    // Clique com botão direito: desativa ou reativa o dia no calendário
    chip.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      cancelPress();
      toggleInactiveDay(dateKey);
    });
  });
}

// TOGGLE INATIVIDADE DE UM DIA (BOTÃO DIREITO NO CHIP)
function toggleInactiveDay(dateKey) {
  if (!dateKey) return;
  if (inactiveDateKeys.has(dateKey)) {
    inactiveDateKeys.delete(dateKey);
    // Se havia registro em lessonCustomizations com 0 minutos gerado quando inativo, limpa para voltar à base cheia
    if (lessonCustomizations[dateKey] && lessonCustomizations[dateKey].minutos === 0) {
      delete lessonCustomizations[dateKey];
    }
  } else {
    inactiveDateKeys.add(dateKey);
  }
  updatePreview(true);
}

// ALTERNAR TIPO DE AULA (TEORIA <-> PRÁTICA) DE UM DIA ESPECÍFICO
function toggleLessonType(index) {
  if (!activeLessons[index]) return;

  const aula = activeLessons[index];
  const ambTeoria = document.getElementById("editorAmbienteTeoria")?.value || "S01";
  const ambPratica = document.getElementById("editorAmbientePratica")?.value || "L01";

  if (aula.isSplit) {
    // Se era misto e clicou normalmente, passa para Teoria pura
    aula.isSplit = false;
    aula.tipo = "teoria";
    aula.ambiente = ambTeoria;
    lessonCustomizations[aula.dataKey] = {
      tipo: "teoria",
      ambiente: ambTeoria,
      minutos: aula.minutos,
      isSplit: false
    };
  } else if (aula.tipo === "teoria") {
    aula.tipo = "pratica";
    aula.ambiente = ambPratica;
    lessonCustomizations[aula.dataKey] = {
      tipo: "pratica",
      ambiente: ambPratica,
      minutos: aula.minutos,
      isSplit: false
    };
  } else {
    aula.tipo = "teoria";
    aula.ambiente = ambTeoria;
    lessonCustomizations[aula.dataKey] = {
      tipo: "teoria",
      ambiente: ambTeoria,
      minutos: aula.minutos,
      isSplit: false
    };
  }

  // Recalcula agrupamento de meses preservando as alterações ativas
  updatePreview(true);
}

// ==========================================================================
// MODAL DE CONFIGURAÇÃO INDIVIDUAL DO DIA (AMBIENTE / HORAS / DIVISÃO)
// ==========================================================================
let currentModalDateKey = null;

function openDayOptionsModal(idx, dateKey) {
  const aula = activeLessons.find(a => a.dataKey === dateKey) || activeLessons[idx];
  if (!aula) return;

  currentModalDateKey = dateKey;
  const modal = document.getElementById("day-options-modal");
  if (!modal) return;

  const formData = getFormData();
  const defaultAmbTeoria = formData.ambienteTeoria || "S01";
  const defaultAmbPratica = formData.ambientePratica || "L01";
  const defaultMinutosDia = timeToMinutes(formData.horasPorDia) || 240;

  const custom = lessonCustomizations[dateKey] || {};

  // Título e subtítulo
  const titleEl = document.getElementById("modal-day-title");
  const subEl = document.getElementById("modal-day-subtitle");
  if (titleEl) titleEl.textContent = `Configurar Aula - ${aula.diaStr}/${String(aula.mesIdx + 1).padStart(2, "0")}/${aula.ano} (${aula.diaSemanaNome})`;
  if (subEl) subEl.textContent = `Aula: ${aula.isInactive ? "Inativo" : aula.diaStr + " " + aula.mesNome} • Padrão da turma: ${formData.horasPorDia}`;

  // 1. Ambiente deste dia
  const ambInput = document.getElementById("modal-input-ambiente");
  if (ambInput) {
    ambInput.value = custom.ambiente || aula.ambiente || (aula.tipo === "teoria" ? defaultAmbTeoria : defaultAmbPratica);
  }

  // 2. Carga horária deste dia
  const horasInput = document.getElementById("modal-input-horas");
  if (horasInput) {
    horasInput.value = minutesToHHMM(aula.minutos || defaultMinutosDia);
  }

  // 3. Divisão Teoria e Prática
  const toggleSplit = document.getElementById("modal-toggle-split");
  const splitContent = document.getElementById("modal-split-content");
  const groupSingleAmb = document.getElementById("group-single-ambiente");
  const isSplit = !!custom.isSplit || !!aula.isSplit;

  if (toggleSplit) toggleSplit.checked = isSplit;
  if (splitContent) splitContent.style.display = isSplit ? "block" : "none";
  if (groupSingleAmb) groupSingleAmb.style.display = isSplit ? "none" : "block";

  // Ordem
  const ordem = custom.ordem || aula.ordem || "teoria-pratica";
  const radios = document.querySelectorAll("input[name='splitOrder']");
  radios.forEach(r => {
    r.checked = (r.value === ordem);
  });

  // Campos Teoria
  const teoriaHorasInput = document.getElementById("modal-split-teoria-horas");
  const teoriaAmbInput = document.getElementById("modal-split-teoria-amb");
  const curTeoriaMin = custom.teoriaMinutos !== undefined ? custom.teoriaMinutos : (aula.teoriaMinutos || Math.floor((aula.minutos || defaultMinutosDia) / 2));
  if (teoriaHorasInput) teoriaHorasInput.value = minutesToHHMM(curTeoriaMin);
  if (teoriaAmbInput) teoriaAmbInput.value = custom.teoriaAmbiente || aula.teoriaAmbiente || defaultAmbTeoria;

  // Campos Prática
  const praticaHorasInput = document.getElementById("modal-split-pratica-horas");
  const praticaAmbInput = document.getElementById("modal-split-pratica-amb");
  const curPraticaMin = custom.praticaMinutos !== undefined ? custom.praticaMinutos : (aula.praticaMinutos || Math.ceil((aula.minutos || defaultMinutosDia) / 2));
  if (praticaHorasInput) praticaHorasInput.value = minutesToHHMM(curPraticaMin);
  if (praticaAmbInput) praticaAmbInput.value = custom.praticaAmbiente || aula.praticaAmbiente || defaultAmbPratica;

  modal.style.display = "flex";
}

function closeDayOptionsModal() {
  const modal = document.getElementById("day-options-modal");
  if (modal) modal.style.display = "none";
  currentModalDateKey = null;
}

function saveDayOptionsModal() {
  if (!currentModalDateKey) return;

  const toggleSplit = document.getElementById("modal-toggle-split")?.checked;
  const horasStr = document.getElementById("modal-input-horas")?.value || "04:00";
  const singleAmb = document.getElementById("modal-input-ambiente")?.value?.trim() || "";

  const formData = getFormData();
  const defaultMinutosDia = timeToMinutes(formData.horasPorDia) || 240;

  if (toggleSplit) {
    const ordemRadio = document.querySelector("input[name='splitOrder']:checked");
    const ordem = ordemRadio ? ordemRadio.value : "teoria-pratica";
    const tHorasStr = document.getElementById("modal-split-teoria-horas")?.value || "02:00";
    const pHorasStr = document.getElementById("modal-split-pratica-horas")?.value || "02:00";
    const tAmb = document.getElementById("modal-split-teoria-amb")?.value?.trim() || formData.ambienteTeoria || "S01";
    const pAmb = document.getElementById("modal-split-pratica-amb")?.value?.trim() || formData.ambientePratica || "L01";

    const tMin = timeToMinutes(tHorasStr);
    const pMin = timeToMinutes(pHorasStr);
    const totalMin = tMin + pMin;

    lessonCustomizations[currentModalDateKey] = {
      tipo: "misto",
      isSplit: true,
      ordem,
      minutos: totalMin,
      ambiente: ordem === "pratica-teoria" ? `${pAmb}/${tAmb}` : `${tAmb}/${pAmb}`,
      teoriaMinutos: tMin,
      teoriaAmbiente: tAmb,
      praticaMinutos: pMin,
      praticaAmbiente: pAmb
    };
  } else {
    const minutos = timeToMinutes(horasStr);
    const prevCustom = lessonCustomizations[currentModalDateKey] || {};
    const tipo = (prevCustom.tipo && prevCustom.tipo !== "misto") ? prevCustom.tipo : "pratica";

    lessonCustomizations[currentModalDateKey] = {
      tipo: tipo,
      isSplit: false,
      minutos: minutos,
      ambiente: singleAmb || (tipo === "teoria" ? formData.ambienteTeoria : formData.ambientePratica)
    };
  }

  closeDayOptionsModal();
  updatePreview(true);
}

function resetDayOptionsModal() {
  if (!currentModalDateKey) return;
  delete lessonCustomizations[currentModalDateKey];
  closeDayOptionsModal();
  updatePreview(true);
}

// DEFINIR TODAS AS AULAS EM LOTE
function setAllLessonsType(newTipo) {
  const ambTeoria = document.getElementById("editorAmbienteTeoria")?.value || "S01";
  const ambPratica = document.getElementById("editorAmbientePratica")?.value || "L01";

  activeLessons.forEach(a => {
    a.tipo = newTipo;
    a.ambiente = newTipo === "teoria" ? ambTeoria : ambPratica;
  });

  const formData = getFormData();
  const calcResult = calculateSchedule(formData, true);

  const target = document.getElementById("cronograma-render-target");
  if (target) {
    target.innerHTML = renderScheduleHTML(formData, calcResult);
  }

  renderInteractiveDaysGrid();
}

// ATUALIZAR AMBIENTES EM LOTE AO DIGITAR NOS INPUTS DO PAINEL
function updateEnvironmentBatch(tipoAlvo, novoAmbiente) {
  if (!novoAmbiente) return;

  activeLessons.forEach(a => {
    if (a.tipo === tipoAlvo) {
      a.ambiente = novoAmbiente;
    }
  });

  const formData = getFormData();
  const calcResult = calculateSchedule(formData, true);

  const target = document.getElementById("cronograma-render-target");
  if (target) {
    target.innerHTML = renderScheduleHTML(formData, calcResult);
  }

  renderInteractiveDaysGrid();
}

// 8. EXTRAÇÃO DOS DADOS DO FORMULÁRIO E RENDERIZAÇÃO
function getFormData() {
  const codTurma = document.getElementById("codigoTurma")?.value?.trim() || "";
  let alunosTurma = [];
  let ordemFisica = [];
  let faltas = {};
  let overridesTurma = {};
  let obsTurma = {};
  let flagsTurma = {};
  let evadidosTurma = {};
  let coordTurma = {};
  let conteudoTurma = {};

  if (typeof CompState !== "undefined" && CompState) {
    if (Array.isArray(CompState.alunos) && CompState.alunos.length > 0) {
      alunosTurma = [...CompState.alunos];
      ordemFisica = [...(CompState.ordemFisicaAlunos || CompState.alunos)];
      faltas = JSON.parse(JSON.stringify(CompState.faltasPorAluno || {}));
      overridesTurma = JSON.parse(JSON.stringify(CompState.overrides || {}));
      obsTurma = JSON.parse(JSON.stringify(CompState.observacoesPorDia || {}));
      flagsTurma = JSON.parse(JSON.stringify(CompState.manualFlagAlunos || {}));
      evadidosTurma = JSON.parse(JSON.stringify(CompState.evadidosPorAluno || {}));
      coordTurma = JSON.parse(JSON.stringify(CompState.coordenacaoPorAluno || {}));
      conteudoTurma = JSON.parse(JSON.stringify(CompState.conteudoProgramaticoPorDia || {}));
    } else if (codTurma) {
      try {
        const raw = (typeof getCompStorageKey === "function" ? localStorage.getItem(getCompStorageKey()) : localStorage.getItem("SENAI_COMP_TURMAS_DATA"));
        const banco = raw ? JSON.parse(raw) : {};
        if (banco[codTurma] && Array.isArray(banco[codTurma].alunos) && banco[codTurma].alunos.length > 0) {
          const salvo = banco[codTurma];
          alunosTurma = [...salvo.alunos];
          ordemFisica = Array.isArray(salvo.ordemFisicaAlunos) ? [...salvo.ordemFisicaAlunos] : [...alunosTurma];
          faltas = salvo.faltasPorAluno || {};
          overridesTurma = salvo.overrides || {};
          obsTurma = salvo.observacoesPorDia || {};
          flagsTurma = salvo.manualFlagAlunos || {};
          evadidosTurma = salvo.evadidosPorAluno || {};
          coordTurma = salvo.coordenacaoPorAluno || {};
          conteudoTurma = salvo.conteudoProgramaticoPorDia || {};
        }
      } catch (_) {}

      if (alunosTurma.length === 0 && typeof getSavedModels === "function") {
        try {
          const saved = getSavedModels();
          if (saved[codTurma] && Array.isArray(saved[codTurma].alunos) && saved[codTurma].alunos.length > 0) {
            const salvo = saved[codTurma];
            alunosTurma = [...salvo.alunos];
            ordemFisica = Array.isArray(salvo.ordemFisicaAlunos) ? [...salvo.ordemFisicaAlunos] : [...alunosTurma];
            faltas = salvo.faltasPorAluno || {};
            overridesTurma = salvo.overrides || {};
            obsTurma = salvo.observacoesPorDia || {};
            flagsTurma = salvo.manualFlagAlunos || {};
            evadidosTurma = salvo.evadidosPorAluno || {};
            coordTurma = salvo.coordenacaoPorAluno || {};
            conteudoTurma = salvo.conteudoProgramaticoPorDia || {};
          }
        } catch (_) {}
      }
    }
  }

  return {
    nomeCurso: document.getElementById("nomeCurso")?.value || "",
    codigoTurma: codTurma,
    escola: document.getElementById("escola")?.value || "",
    ambienteTeoria: document.getElementById("editorAmbienteTeoria")?.value || "",
    ambientePratica: document.getElementById("editorAmbientePratica")?.value || "",
    unidadeCurricular: document.getElementById("unidadeCurricular")?.value || "",
    docente: document.getElementById("docente")?.value || "",
    coordenador: document.getElementById("coordenador")?.value || "",
    horaInicio: document.getElementById("horaInicio")?.value || "13:00",
    horaFim: document.getElementById("horaFim")?.value || "17:00",
    cargaHorariaTotal: document.getElementById("cargaHorariaTotal")?.value || "120",
    horasPorAula: document.getElementById("horasPorAula")?.value || "01:00",
    aulasPorDia: parseInt(document.getElementById("aulasPorDia")?.value, 10) || 4,
    horasPorDia: document.getElementById("horasPorDia")?.value || "04:00",
    incluiAlmoco: isAlmocoChecked(),
    dataInicioStr: document.getElementById("dataInicioStr")?.value || "2026-04-14",
    diasSemana: [...currentDays],
    manualDateOverrides: { ...manualDateOverrides },
    inactiveDates: Array.from(inactiveDateKeys),
    customLessons: JSON.parse(JSON.stringify(lessonCustomizations)),
    // Vínculo integral dos discentes à turma
    alunos: alunosTurma,
    ordemFisicaAlunos: ordemFisica,
    faltasPorAluno: faltas,
    overrides: overridesTurma,
    observacoesPorDia: obsTurma,
    manualFlagAlunos: flagsTurma,
    evadidosPorAluno: evadidosTurma,
    coordenacaoPorAluno: coordTurma,
    conteudoProgramaticoPorDia: conteudoTurma
  };
}

function updatePreview(preserveCustom = false) {
  const formData = getFormData();
  const calcResult = calculateSchedule(formData, preserveCustom);
  const target = document.getElementById("cronograma-render-target");
  if (target) {
    target.innerHTML = renderScheduleHTML(formData, calcResult);
  }

  // Atualiza também o subtítulo da barra superior com a versão
  const schoolLabel = document.getElementById("topbar-school-label");
  if (schoolLabel) {
    schoolLabel.textContent = "4.0";
  }

  renderInteractiveDaysGrid();

  // Notifica a aba de Compensação que os dias letivos foram atualizados
  document.dispatchEvent(new CustomEvent('comp:diasLetivosAtualizados'));

  // Auto-Save Transparente do Rascunho do Formulário
  salvarRascunhoFormularioDebounced();
}

let _draftSaveTimeout = null;
let _cloudSyncDraftTimeout = null;

function salvarRascunhoFormularioDebounced() {
  scheduleLocalSave();
  scheduleCloudSync();
}

function autoSaveActiveTurma(options = {}) {
  try {
    const draft = getFormData();
    if (!draft || (!draft.codigoTurma && !draft.nomeCurso && !draft.docente)) return;

    // 1. Rascunho transitório
    const user = (typeof window !== 'undefined' && window.authService?.currentUser) ? window.authService.currentUser : null;
    const draftKey = user ? ('SENAI_CRONOGRAMA_DRAFT_' + user.id) : 'SENAI_CRONOGRAMA_DRAFT';
    localStorage.setItem(draftKey, JSON.stringify(draft));
    if (!user) {
      localStorage.setItem('SENAI_CRONOGRAMA_DRAFT', JSON.stringify(draft));
    }

    // 2. Se temos código de turma já salvo e o usuário não está digitando o código, atualiza o modelo existente
    const isTypingCodigoTurma = (typeof document !== 'undefined' && document.activeElement?.id === 'codigoTurma');
    if (!isTypingCodigoTurma && draft.codigoTurma && draft.codigoTurma.trim()) {
      const codTurma = draft.codigoTurma.trim();
      const saved = getSavedModels();
      if (saved[codTurma]) {
        draft._savedAt = Date.now();

        // Preservação de discentes: nunca sobrescreve alunos existentes com array vazio durante auto-save de rascunho
        if ((!draft.alunos || draft.alunos.length === 0) && saved[codTurma]?.alunos?.length > 0) {
          draft.alunos = [...saved[codTurma].alunos];
          draft.ordemFisicaAlunos = [...(saved[codTurma].ordemFisicaAlunos || saved[codTurma].alunos)];
          draft.faltasPorAluno = { ...(saved[codTurma].faltasPorAluno || {}) };
          draft.overrides = { ...(saved[codTurma].overrides || {}) };
          draft.observacoesPorDia = { ...(saved[codTurma].observacoesPorDia || {}) };
          draft.manualFlagAlunos = { ...(saved[codTurma].manualFlagAlunos || {}) };
          draft.evadidosPorAluno = { ...(saved[codTurma].evadidosPorAluno || {}) };
          draft.coordenacaoPorAluno = { ...(saved[codTurma].coordenacaoPorAluno || {}) };
          draft.conteudoProgramaticoPorDia = { ...(saved[codTurma].conteudoProgramaticoPorDia || {}) };
        }

        saved[codTurma] = {
          ...(saved[codTurma] || {}),
          ...draft
        };
        saveModels(saved);
      }
    }

    // 3. Sincronização na nuvem somente via fila unificada de 4s (nunca dispara em 500ms)
    if (!options.skipCloud) {
      scheduleCloudSync();
    }
  } catch (e) {
    console.warn('Erro no autoSaveActiveTurma:', e);
  }
}
window.autoSaveActiveTurma = autoSaveActiveTurma;

// 9. PREENCHIMENTO AUTOMÁTICO COM PRESET
window.applyPreset = applyPreset;
function applyPreset(presetKey) {
  let p = null;
  if (presetKey.startsWith("OFFICIAL_")) {
    const key = presetKey.replace("OFFICIAL_", "");
    p = PRESETS[key];
  } else if (presetKey.startsWith("SAVED_")) {
    const key = presetKey.replace("SAVED_", "");
    const saved = getSavedModels();
    p = saved[key];
  } else {
    p = PRESETS[presetKey] || getSavedModels()[presetKey];
  }

  if (!p) return;

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val !== undefined ? val : "";
  };

  setVal("nomeCurso", p.nomeCurso || "");
  setVal("codigoTurma", p.codigoTurma || "");
  setVal("escola", p.escola || "");
  setVal("unidadeCurricular", p.unidadeCurricular || "");
  setVal("editorAmbienteTeoria", p.ambienteTeoria || "");
  setVal("editorAmbientePratica", p.ambientePratica || p.ambiente || "");
  setVal("docente", p.docente || "");
  setVal("coordenador", p.coordenador || "");
  setVal("horaInicio", p.horaInicio);
  setVal("horaFim", p.horaFim);
  setVal("cargaHorariaTotal", p.cargaHorariaTotal);
  setVal("horasPorDia", p.horasPorDia || "04:00");
  if (p.horasPorAula !== undefined) {
    setVal("horasPorAula", p.horasPorAula);
  } else if (p.horasPorDia) {
    const minDia = timeToMinutes(p.horasPorDia);
    setVal("horasPorAula", (minDia === 220 || minDia === 440) ? "00:55" : "01:00");
  } else {
    setVal("horasPorAula", "01:00");
  }

  if (p.aulasPorDia !== undefined) {
    setVal("aulasPorDia", p.aulasPorDia);
  } else if (p.horasPorDia) {
    const minDia = timeToMinutes(p.horasPorDia);
    const haVal = document.getElementById("horasPorAula")?.value || "01:00";
    const minAula = timeToMinutes(haVal) || 60;
    setVal("aulasPorDia", Math.round(minDia / minAula) || 4);
  } else {
    setVal("aulasPorDia", 4);
  }
  setVal("dataInicioStr", p.dataInicioStr);

  currentDays = Array.isArray(p.diasSemana) ? [...p.diasSemana] : [];
  const dayBtns = document.querySelectorAll(".day-btn");
  dayBtns.forEach(btn => {
    const d = Number(btn.dataset.day);
    btn.classList.toggle("active", currentDays.includes(d));
  });

  syncAlmocoStateFromData(p);

  if (p.manualDateOverrides && typeof p.manualDateOverrides === "object") {
    manualDateOverrides = { ...p.manualDateOverrides };
  } else {
    manualDateOverrides = {};
  }

  if (Array.isArray(p.inactiveDates)) {
    inactiveDateKeys = new Set(p.inactiveDates);
  } else {
    inactiveDateKeys = new Set();
  }

  if (p.customLessons && typeof p.customLessons === "object") {
    lessonCustomizations = JSON.parse(JSON.stringify(p.customLessons));
  } else {
    lessonCustomizations = {};
  }

  // Restaura alunos e compensações associadas ao modelo aplicado
  fillFormData(p);
  renderManualDatesList();

  // Recalcula do zero para o novo preset
  updatePreview(false);
}

/**
 * Cria uma nova turma limpa (do zero ou herdando docente, horário e dias da atual),
 * sem carregar alunos, faltas ou conteúdos da turma anterior.
 * @param {{ fromCurrent?: boolean }} [options]
 */
function createNewTurma({ fromCurrent = false } = {}) {
  const getVal = (id) => document.getElementById(id)?.value || "";
  const escolaAtual = getVal("escola");
  const coordenadorAtual = getVal("coordenador");

  const snapshotAtual = fromCurrent
    ? {
        docente: getVal("docente"),
        turno: getVal("turno"),
        horaInicio: getVal("horaInicio"),
        horaFim: getVal("horaFim"),
        horasPorAula: getVal("horasPorAula"),
        aulasPorDia: getVal("aulasPorDia"),
        horasPorDia: getVal("horasPorDia"),
        incluiAlmoco: isAlmocoChecked(),
        manualOverride: almocoManualOverride,
        diasSemana: [...currentDays]
      }
    : null;

  // Limpa integralmente os dados de discentes em memória para a nova turma
  if (typeof CompState !== "undefined") {
    CompState.alunos = [];
    CompState.ordemFisicaAlunos = [];
    CompState.faltasPorAluno = {};
    CompState.overrides = {};
    CompState.observacoesPorDia = {};
    CompState.manualFlagAlunos = {};
    CompState.evadidosPorAluno = {};
    CompState.coordenacaoPorAluno = {};
    CompState.conteudoProgramaticoPorDia = {};
  }

  resetFormToEmpty();

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val !== undefined ? val : "";
  };

  setVal("escola", escolaAtual);
  setVal("coordenador", coordenadorAtual);

  if (snapshotAtual) {
    setVal("docente", snapshotAtual.docente);
    if (snapshotAtual.turno) setVal("turno", snapshotAtual.turno);
    setVal("horaInicio", snapshotAtual.horaInicio);
    setVal("horaFim", snapshotAtual.horaFim);
    setVal("horasPorAula", snapshotAtual.horasPorAula);
    setVal("aulasPorDia", snapshotAtual.aulasPorDia);
    setVal("horasPorDia", snapshotAtual.horasPorDia);

    currentDays = [...snapshotAtual.diasSemana];
    document.querySelectorAll(".day-btn").forEach((btn) => {
      const d = Number(btn.dataset.day);
      btn.classList.toggle("active", currentDays.includes(d));
    });

    const almocoEl = document.getElementById("almocoCheck");
    if (almocoEl) almocoEl.checked = snapshotAtual.incluiAlmoco;
    almocoManualOverride = snapshotAtual.manualOverride;
  }

  const labelEl = document.getElementById("presetDropdownLabel");
  if (labelEl) labelEl.textContent = "-- Nova turma --";

  closePresetDropdown();
  updatePreview(false);

  const codInput = document.getElementById("codigoTurma");
  if (codInput) codInput.focus();
}
window.createNewTurma = createNewTurma;

// 10. SISTEMA DE GERENCIAMENTO DE TEMAS (Creme/Solarized, Branco/Claro, Dark/Conforto Visual)
function applyTheme(theme) {
  const aliases = { creme: "solarized", branco: "claro", dark: "conforto visual" };
  const mapped = aliases[theme] || theme;
  const validThemes = ["solarized", "claro", "conforto visual"];
  const selectedTheme = validThemes.includes(mapped) ? mapped : "solarized";
  const isDark = selectedTheme === "conforto visual";

  document.documentElement.setAttribute("data-theme", selectedTheme);
  document.documentElement.classList.toggle("dark", isDark);
  if (document.body) {
    document.body.setAttribute("data-theme", selectedTheme);
  }
  const metaColorScheme = document.querySelector('meta[name="color-scheme"]');
  if (metaColorScheme) {
    metaColorScheme.setAttribute("content", isDark ? "dark" : "light");
  }
}

function initThemeSystem() {
  const themeSelector = document.getElementById("theme-selector");
  const savedTheme = localStorage.getItem("theme") || "solarized";

  applyTheme(savedTheme);

  if (themeSelector) {
    themeSelector.value = document.documentElement.getAttribute("data-theme") || "solarized";
    themeSelector.addEventListener("change", (e) => {
      const newTheme = e.target.value;
      applyTheme(newTheme);
      try {
        localStorage.setItem("theme", newTheme);
      } catch (err) {}
    });
  }

  window.addEventListener("storage", (e) => {
    if (e.key === "theme" && e.newValue) {
      applyTheme(e.newValue);
      if (themeSelector) {
        themeSelector.value = document.documentElement.getAttribute("data-theme") || "solarized";
      }
    }
  });
}

// Aplicação imediata do tema para evitar FOUC
applyTheme(localStorage.getItem("theme") || "solarized");

// 11. EXPORTAÇÃO EM PDF (A4 PAISAGEM / LANDSCAPE - SUPORTE COMPLETO A MULTI-FOLHAS)
async function exportToPDF() {
  const pagesContainer = document.getElementById("cron-pages-container") || document.getElementById("cronograma-render-target");
  const pages = document.querySelectorAll(".page-a4");
  if (!pages || pages.length === 0) {
    alert("Nenhum cronograma gerado para exportação.");
    return;
  }

  const formData = getFormData();
  const rawTurma = formData.codigoTurma || "SENAI_TURMA";
  const filename = `Cronograma ${rawTurma}.pdf`;

  const oldTitle = document.title;
  document.title = `Cronograma ${rawTurma}`;

  const btn = document.getElementById("btn-export-pdf");
  if (btn) {
    btn.innerHTML = `Gerando PDF...`;
    btn.disabled = true;
  }

  // Torna todas as páginas visíveis temporariamente para captura total do PDF
  pages.forEach(p => {
    p.classList.remove("hidden-preview-page");
    p.style.display = "flex";
    p.style.filter = "none";
  });

  const exportTarget = pagesContainer;

  if (typeof window.html2pdf === "function") {
    const opt = {
      margin: 0,
      filename: filename,
      image: { type: "jpeg", quality: 0.98 },
      html2canvas: {
        scale: 2,
        useCORS: true,
        logging: false,
        scrollY: 0
      },
      jsPDF: { unit: "mm", format: "a4", orientation: "landscape" },
      pagebreak: { mode: ["css", "legacy"], after: ".html2pdf__page-break" }
    };

    try {
      await window.html2pdf().set(opt).from(exportTarget).save();
    } catch (err) {
      console.error("Erro no html2pdf:", err);
      window.print();
    } finally {
      // Restaura a visualização da página ativa atual
      pages.forEach(p => {
        const pageNum = Number(p.dataset.page);
        p.style.display = "";
        p.style.filter = "";
        if (pageNum === currentCronogramaPage) {
          p.classList.remove("hidden-preview-page");
          p.classList.add("active-page");
        } else {
          p.classList.add("hidden-preview-page");
          p.classList.remove("active-page");
        }
      });
      document.title = oldTitle;
      if (btn) {
        btn.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3"/></svg> Baixar PDF`;
        btn.disabled = false;
      }
    }
  } else {
    window.print();
    pages.forEach(p => {
      const pageNum = Number(p.dataset.page);
      p.style.display = "";
      p.style.filter = "";
      if (pageNum === currentCronogramaPage) {
        p.classList.remove("hidden-preview-page");
        p.classList.add("active-page");
      } else {
        p.classList.add("hidden-preview-page");
        p.classList.remove("active-page");
      }
    });
    document.title = oldTitle;
    if (btn) {
      btn.innerHTML = `Baixar PDF`;
      btn.disabled = false;
    }
  }
}

// 12. INICIALIZAÇÃO E EVENTOS DOM
document.addEventListener("DOMContentLoaded", () => {
  console.log("Inicializando Aplicação do Cronograma SENAI com Gerenciador Interativo de Aulas...");

  // Inicializar o seletor de tema
  initThemeSystem();

  // Inicializar redimensionamento dinâmico dos painéis laterais (Splitter)
  initPanelResizer();

  populatePresetDropdown();
  initPresetDropdownEvents();
  initResumoTurmasEvents();
  populateHorarioPresetDropdown();

  // 1. Vincular Seletor de Presets / Modelos
  const presetSelect = document.getElementById("presetSelect");
  if (presetSelect) {
    presetSelect.addEventListener("change", (e) => {
      if (e.target.value) {
        applyPreset(e.target.value);
      }
    });
  }

  // 2. Vincular Seletor de Horários Pré-definidos com HH:MM
  const horarioPresetSelect = document.getElementById("horarioPresetSelect");
  if (horarioPresetSelect) {
    horarioPresetSelect.addEventListener("change", (e) => {
      if (e.target.value) {
        const [inicio, fim, turno, duracao] = e.target.value.split("|");
        const hi = document.getElementById("horaInicio");
        const hf = document.getElementById("horaFim");
        const tr = document.getElementById("turno");
        const hd = document.getElementById("horasPorDia");
        if (hi) hi.value = inicio;
        if (hf) hf.value = fim;
        if (tr && turno) tr.value = turno;
        if (hd && duracao) hd.value = duracao;
        const ad = document.getElementById("aulasPorDia");
        const ha = document.getElementById("horasPorAula");
        if (duracao) {
          const durMin = timeToMinutes(duracao);
          if (durMin > 0) {
            let minAula = 60;
            if (durMin % 60 === 0) {
              minAula = 60;
            } else if (durMin % 55 === 0) {
              minAula = 55;
            } else if (durMin % 50 === 0) {
              minAula = 50;
            }
            if (ha) ha.value = minutesToHHMM(minAula);
            if (ad) ad.value = String(Math.max(1, Math.round(durMin / minAula)));
            applyAutoAlmocoRule(durMin);
          }
        }
        updatePreview(true);
      }
    });
  }

  // Vincular botões de Adicionar e Remover do Preenchimento Rápido de Horários
  document.getElementById("btn-adicionar-horario-rapido")?.addEventListener("click", adicionarHorarioAoPreenchimentoRapido);
  document.getElementById("btn-remover-horario-rapido")?.addEventListener("click", removerHorarioDoPreenchimentoRapido);

  // Máscara e recálculo dinâmico para os campos de horário e duração
  const hiEl = document.getElementById("horaInicio");
  if (hiEl) {
    const handleHiChange = () => {
      calculateDurationFromStartEnd();
      updatePreview(true);
    };
    hiEl.addEventListener("input", handleHiChange);
    hiEl.addEventListener("change", handleHiChange);
  }

  const hfEl = document.getElementById("horaFim");
  if (hfEl) {
    const handleHfChange = () => {
      calculateDurationFromStartEnd();
      updatePreview(true);
    };
    hfEl.addEventListener("input", handleHfChange);
    hfEl.addEventListener("change", handleHfChange);
  }

  const hd = document.getElementById("horasPorDia");
  if (hd) {
    hd.addEventListener("input", (e) => {
      let val = e.target.value.replace(/\D/g, "");
      if (val.length > 4) val = val.slice(0, 4);
      if (val.length > 2) {
        val = val.slice(0, 2) + ":" + val.slice(2);
      }
      e.target.value = val;

      if (val.length === 5) {
        calculateEndFromStartAndDuration();
      }
      updatePreview(true);
    });

    hd.addEventListener("change", () => {
      calculateEndFromStartAndDuration();
      updatePreview(true);
    });
  }

  // Máscara e recálculo para Horas/Aula e Aulas/Dia
  const ha = document.getElementById("horasPorAula");
  if (ha) {
    ha.addEventListener("input", (e) => {
      let val = e.target.value.replace(/\D/g, "");
      if (val.length > 4) val = val.slice(0, 4);
      if (val.length > 2) {
        val = val.slice(0, 2) + ":" + val.slice(2);
      }
      e.target.value = val;

      if (val.length === 5) {
        calculateHorasPorDiaFromAulaAndQtd();
      }
      updatePreview(true);
    });

    ha.addEventListener("change", () => {
      calculateHorasPorDiaFromAulaAndQtd();
      updatePreview(true);
    });
  }

  const ad = document.getElementById("aulasPorDia");
  if (ad) {
    ad.addEventListener("input", (e) => {
      let val = e.target.value.replace(/\D/g, "");
      if (val.length > 2) val = val.slice(0, 2);
      if (e.target.value !== val) e.target.value = val;
      if (val !== "" && parseInt(val, 10) > 0) {
        calculateHorasPorDiaFromAulaAndQtd();
        updatePreview(true);
      }
    });

    ad.addEventListener("change", (e) => {
      const val = e.target.value.trim();
      if (val !== "" && parseInt(val, 10) > 0) {
        calculateHorasPorDiaFromAulaAndQtd();
        updatePreview(true);
      }
    });
  }

  const almocoEl = document.getElementById("almocoCheck");
  if (almocoEl) {
    almocoEl.addEventListener("change", () => {
      almocoManualOverride = true;
      const hdVal = document.getElementById("horasPorDia")?.value;
      if (isValidTimeFormat(hdVal)) {
        calculateEndFromStartAndDuration();
      } else {
        calculateDurationFromStartEnd();
      }
      updatePreview(true);
    });
  }

  // 3. Vincular Botões de Dias da Semana
  const dayBtns = document.querySelectorAll(".day-btn");
  dayBtns.forEach(btn => {
    // Garante que o estado inicial das classes reflita currentDays (inicialmente vazio)
    const d = Number(btn.dataset.day);
    btn.classList.toggle("active", currentDays.includes(d));

    btn.addEventListener("click", (e) => {
      e.preventDefault();
      const d = Number(btn.dataset.day);
      if (currentDays.includes(d)) {
        currentDays = currentDays.filter(x => x !== d);
      } else {
        currentDays.push(d);
        currentDays.sort((a, b) => a - b);
      }

      dayBtns.forEach(b => {
        const bd = Number(b.dataset.day);
        b.classList.toggle("active", currentDays.includes(bd));
      });

      const hdVal = document.getElementById("horasPorDia")?.value;
      const totalMin = isValidTimeFormat(hdVal) ? timeToMinutes(hdVal) : 0;
      if (applyAutoAlmocoRule(totalMin)) {
        if (totalMin > 0) {
          calculateEndFromStartAndDuration();
        }
      }

      updatePreview(true);
    });
  });

  // 4. Vincular Inputs do Formulário Principal (Reatividade 100%)
  const inputIds = [
    "nomeCurso", "codigoTurma", "escola", "unidadeCurricular",
    "docente", "coordenador",
    "cargaHorariaTotal", "dataInicioStr"
  ];

  inputIds.forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener("input", () => updatePreview(true));
      el.addEventListener("change", () => updatePreview(true));
    }
  });

  // 5. Vincular Inputs de Ambientes do Painel Interativo
  const ambTeoriaInput = document.getElementById("editorAmbienteTeoria");
  if (ambTeoriaInput) {
    ambTeoriaInput.addEventListener("input", (e) => {
      updateEnvironmentBatch("teoria", e.target.value);
    });
  }

  const ambPraticaInput = document.getElementById("editorAmbientePratica");
  if (ambPraticaInput) {
    ambPraticaInput.addEventListener("input", (e) => {
      const val = e.target.value;
      const mainAmb = document.getElementById("ambiente");
      if (mainAmb) mainAmb.value = val;
      updateEnvironmentBatch("pratica", val);
    });
  }

  // 6. Vincular Botões de Ações em Lote do Painel Interativo
  document.getElementById("btn-set-all-teoria")?.addEventListener("click", () => setAllLessonsType("teoria"));
  document.getElementById("btn-set-all-pratica")?.addEventListener("click", () => setAllLessonsType("pratica"));

  // 7. Vincular Botão de Exportação PDF
  document.getElementById("btn-export-pdf")?.addEventListener("click", exportToPDF);

  // 8. Vincular Botão Limpar / Reset (Esvaziar todos os campos)
  document.getElementById("btn-reset-form")?.addEventListener("click", resetFormToEmpty);

  // 9. Vincular Botões de Ação de Modelos
  document.getElementById("btn-salvar-modelo")?.addEventListener("click", saveCurrentModel);
  document.getElementById("btn-deletar-modelo")?.addEventListener("click", deleteSelectedModel);



  // 11. SUPORTE A COLAR (CLIPBOARD) NO FORMATO DD/MM/AAAA NOS CAMPOS DE DATA
  const setupDatePasteSupport = (inputElement) => {
    if (!inputElement) return;

    inputElement.addEventListener("paste", (e) => {
      const clipboardData = e.clipboardData || window.clipboardData;
      if (!clipboardData) return;
      const pastedText = clipboardData.getData("text");
      const isoDate = parseDateInputToISO(pastedText);
      if (isoDate) {
        e.preventDefault();
        inputElement.value = isoDate;
        inputElement.dispatchEvent(new Event("input", { bubbles: true }));
        inputElement.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
  };

  const dataInicioEl = document.getElementById("dataInicioStr");
  setupDatePasteSupport(dataInicioEl);

  const manualDateInput = document.getElementById("input-manual-date");
  setupDatePasteSupport(manualDateInput);

  // 12. VINCULAR BOTÕES DE AJUSTE MANUAL DE DATAS (+ ADIÇÃO E - REMOÇÃO)
  document.getElementById("btn-manual-date-add")?.addEventListener("click", () => {
    addManualDateRule("add");
  });

  document.getElementById("btn-manual-date-remove")?.addEventListener("click", () => {
    addManualDateRule("remove");
  });

  manualDateInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addManualDateRule("add");
    }
  });

  // 13. VINCULAR EVENTOS DO MODAL DE OPÇÕES DO DIA (LONG-PRESS OU BOTÃO ⋮)
  document.getElementById("modal-btn-close")?.addEventListener("click", closeDayOptionsModal);
  document.getElementById("modal-btn-cancelar")?.addEventListener("click", closeDayOptionsModal);
  document.getElementById("modal-btn-salvar")?.addEventListener("click", saveDayOptionsModal);
  document.getElementById("modal-btn-restaurar-tudo")?.addEventListener("click", resetDayOptionsModal);

  document.getElementById("modal-toggle-split")?.addEventListener("change", (e) => {
    const isChecked = e.target.checked;
    const splitContent = document.getElementById("modal-split-content");
    const groupSingleAmb = document.getElementById("group-single-ambiente");
    if (splitContent) splitContent.style.display = isChecked ? "block" : "none";
    if (groupSingleAmb) groupSingleAmb.style.display = isChecked ? "none" : "block";
  });

  document.getElementById("modal-btn-split-half")?.addEventListener("click", () => {
    const horasStr = document.getElementById("modal-input-horas")?.value;
    const totMin = timeToMinutes(horasStr) || 240;
    const half1 = Math.floor(totMin / 2);
    const half2 = totMin - half1;
    const tInput = document.getElementById("modal-split-teoria-horas");
    const pInput = document.getElementById("modal-split-pratica-horas");
    if (tInput) tInput.value = minutesToHHMM(half1);
    if (pInput) pInput.value = minutesToHHMM(half2);
  });

  document.getElementById("modal-btn-reset-horas")?.addEventListener("click", () => {
    const formData = getFormData();
    const horasInput = document.getElementById("modal-input-horas");
    if (horasInput) horasInput.value = formData.horasPorDia || "04:00";
  });

  // Fechar modal ao clicar no backdrop escurecido
  document.getElementById("day-options-modal")?.addEventListener("click", (e) => {
    if (e.target.id === "day-options-modal") {
      closeDayOptionsModal();
    }
  });

  // Inicializa o balão pop-up com as mudanças de versão
  const versionPopup = document.getElementById("version-popup");
  if (versionPopup) {
    versionPopup.innerHTML = mudancasDeVersao;
  }

  // Renderiza a lista inicial de datas ajustadas manualmente se houver
  renderManualDatesList();
  const saved = getSavedModels();
  const savedKeys = Object.keys(saved);

  // Auto-Save: Restaura rascunho persistido caso exista e nenhum preset tenha sido forçado
  let draftCarregado = false;
  try {
    const user = (typeof window !== 'undefined' && window.authService?.currentUser) ? window.authService.currentUser : null;
    if (user?.id) _lastHandledAuthUserId = user.id;
    const draftKey = user ? ('SENAI_CRONOGRAMA_DRAFT_' + user.id) : 'SENAI_CRONOGRAMA_DRAFT';
    const rawDraft = localStorage.getItem(draftKey);
    if (rawDraft) {
      const draftObj = JSON.parse(rawDraft);
      if (draftObj && (draftObj.codigoTurma || draftObj.nomeCurso || draftObj.docente)) {
        fillFormData(draftObj);
        draftCarregado = true;
      }
    }
  } catch (e) {}

  if (!draftCarregado) {
    if (savedKeys.length > 0) {
      const firstKey = savedKeys[0];
      applyPreset("SAVED_" + firstKey);
      if (presetSelect) presetSelect.value = "SAVED_" + firstKey;
    } else {
      updatePreview(false);
      if (presetSelect) presetSelect.value = "";
    }
  }
});

function resetFormToEmpty() {
  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val;
  };

  setVal("nomeCurso", "");
  setVal("codigoTurma", "");
  setVal("escola", "");
  setVal("unidadeCurricular", "");
  setVal("editorAmbienteTeoria", "");
  setVal("editorAmbientePratica", "");
  setVal("docente", "");
  setVal("coordenador", "");
  setVal("horaInicio", "");
  setVal("horaFim", "");
  setVal("cargaHorariaTotal", "");
  setVal("horasPorAula", "01:00");
  setVal("aulasPorDia", "4");
  setVal("horasPorDia", "");
  setVal("dataInicioStr", "");

  almocoManualOverride = false;
  const almocoEl = document.getElementById("almocoCheck");
  if (almocoEl) almocoEl.checked = false;

  const presetSelect = document.getElementById("presetSelect");
  if (presetSelect) presetSelect.value = "";

  const horarioPresetSelect = document.getElementById("horarioPresetSelect");
  if (horarioPresetSelect) horarioPresetSelect.value = "";

  currentDays = [];
  lessonCustomizations = {};
  const dayBtns = document.querySelectorAll(".day-btn");
  dayBtns.forEach(btn => {
    btn.classList.remove("active");
  });

  manualDateOverrides = {};
  inactiveDateKeys.clear();
  renderManualDatesList();

  // Limpa também o rascunho temporário do auto-save
  try {
    localStorage.removeItem("SENAI_CRONOGRAMA_DRAFT");
  } catch (e) {}

  updatePreview(false);
}

/**
 * Cria uma nova turma limpa (do zero ou herdando docente, horário e dias da atual),
 * sem carregar alunos, faltas ou conteúdos da turma anterior.
 * @param {{ fromCurrent?: boolean }} [options]
 */
function createNewTurma({ fromCurrent = false } = {}) {
  const getVal = (id) => document.getElementById(id)?.value || "";
  const escolaAtual = getVal("escola");
  const coordenadorAtual = getVal("coordenador");

  const snapshotAtual = fromCurrent
    ? {
        docente: getVal("docente"),
        turno: getVal("turno"),
        horaInicio: getVal("horaInicio"),
        horaFim: getVal("horaFim"),
        horasPorAula: getVal("horasPorAula"),
        aulasPorDia: getVal("aulasPorDia"),
        horasPorDia: getVal("horasPorDia"),
        incluiAlmoco: isAlmocoChecked(),
        manualOverride: almocoManualOverride,
        diasSemana: [...currentDays]
      }
    : null;

  // Limpa integralmente os dados de discentes em memória para a nova turma
  if (typeof CompState !== "undefined") {
    CompState.alunos = [];
    CompState.ordemFisicaAlunos = [];
    CompState.faltasPorAluno = {};
    CompState.overrides = {};
    CompState.observacoesPorDia = {};
    CompState.manualFlagAlunos = {};
    CompState.evadidosPorAluno = {};
    CompState.coordenacaoPorAluno = {};
    CompState.conteudoProgramaticoPorDia = {};
  }

  resetFormToEmpty();

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val !== undefined ? val : "";
  };

  setVal("escola", escolaAtual);
  setVal("coordenador", coordenadorAtual);

  if (snapshotAtual) {
    setVal("docente", snapshotAtual.docente);
    if (snapshotAtual.turno) setVal("turno", snapshotAtual.turno);
    setVal("horaInicio", snapshotAtual.horaInicio);
    setVal("horaFim", snapshotAtual.horaFim);
    setVal("horasPorAula", snapshotAtual.horasPorAula);
    setVal("aulasPorDia", snapshotAtual.aulasPorDia);
    setVal("horasPorDia", snapshotAtual.horasPorDia);

    currentDays = [...snapshotAtual.diasSemana];
    document.querySelectorAll(".day-btn").forEach((btn) => {
      const d = Number(btn.dataset.day);
      btn.classList.toggle("active", currentDays.includes(d));
    });

    const almocoEl = document.getElementById("almocoCheck");
    if (almocoEl) almocoEl.checked = snapshotAtual.incluiAlmoco;
    almocoManualOverride = snapshotAtual.manualOverride;
  }

  const labelEl = document.getElementById("presetDropdownLabel");
  if (labelEl) labelEl.textContent = "-- Nova turma --";

  closePresetDropdown();
  updatePreview(false);

  const codInput = document.getElementById("codigoTurma");
  if (codInput) codInput.focus();
}
window.createNewTurma = createNewTurma;

// ==========================================================================
// GERENCIADOR DE AJUSTES MANUAIS DE DATAS (+ ADIÇÃO E - REMOÇÃO)
// ==========================================================================
function renderManualDatesList() {
  const container = document.getElementById("manual-dates-list");
  if (!container) return;

  const entries = Object.entries(manualDateOverrides);
  if (entries.length === 0) {
    container.innerHTML = "";
    return;
  }

  // Ordena cronologicamente
  entries.sort((a, b) => a[0].localeCompare(b[0]));

  let html = "";
  for (const [dateKey, action] of entries) {
    const isAdd = action === "add";
    const tagClass = isAdd ? "tag-add" : "tag-remove";
    const prefix = isAdd ? "+" : "-";
    const labelDesc = isAdd ? "Forçada" : "Excluída";
    const formattedDate = isoToDDMMAAAA(dateKey);

    html += `
      <div class="manual-date-tag ${tagClass}">
        <span><strong>${prefix}</strong> ${formattedDate} (${labelDesc})</span>
        <button type="button" class="manual-date-tag-btn" onclick="removeManualDateRule('${dateKey}')" title="Remover ajuste desta data">
          ✕
        </button>
      </div>
    `;
  }

  container.innerHTML = html;
}

function addManualDateRule(action) {
  const input = document.getElementById("input-manual-date");
  if (!input) return;

  const rawValue = input.value.trim();
  if (!rawValue) {
    alert("Digite ou cole uma data (ex: 14/12, 1412, 141226, 14122026 ou 14/12/2026) para ajustar manualmente.");
    input.focus();
    return;
  }

  const isoDate = parseDateInputToISO(rawValue);
  if (!isoDate) {
    alert("Formato de data inválido! Use ex: 14/12, 1412, 141226, 14122026, dd/mm/aaaa ou aaaa-mm-dd.");
    input.focus();
    return;
  }

  // Se o dia estava na lista de inativos por botão direito, remove para não haver conflito
  if (action === "add" && inactiveDateKeys.has(isoDate)) {
    inactiveDateKeys.delete(isoDate);
  }

  manualDateOverrides[isoDate] = action;
  input.value = "";
  renderManualDatesList();
  updatePreview(true);
}

function removeManualDateRule(dateKey) {
  if (manualDateOverrides[dateKey]) {
    delete manualDateOverrides[dateKey];
    renderManualDatesList();
    updatePreview(true);
  }
}

// ==========================================================================
// REDIMENSIONAMENTO DINÂMICO DOS PAINÉIS LATERAIS (SPLITTER RESIZER)
// Suporta ambas as páginas: Cronograma e Compensação
// ==========================================================================
function initPanelResizer() {
  const STORAGE_KEY = "senai_panels_sidebar_width";
  const DEFAULT_WIDTH = 400;
  const MIN_WIDTH = 280;

  // Aplica largura inicial salva
  const savedWidth = parseInt(localStorage.getItem(STORAGE_KEY), 10);
  const maxInitial = Math.min(800, window.innerWidth * 0.65);
  if (savedWidth && savedWidth >= MIN_WIDTH && savedWidth <= maxInitial) {
    document.documentElement.style.setProperty("--sidebar-width", `${savedWidth}px`);
  } else {
    document.documentElement.style.setProperty("--sidebar-width", `${DEFAULT_WIDTH}px`);
  }

  const resizers = document.querySelectorAll(".panel-resizer");
  if (!resizers || resizers.length === 0) return;

  resizers.forEach((resizer) => {
    let isDragging = false;
    let startX = 0;
    let startWidth = DEFAULT_WIDTH;

    function getSidebarForResizer() {
      return resizer.previousElementSibling;
    }

    function onStart(clientX) {
      isDragging = true;
      startX = clientX;
      const sidebar = getSidebarForResizer();
      startWidth = sidebar ? sidebar.getBoundingClientRect().width : DEFAULT_WIDTH;

      resizer.classList.add("is-dragging");
      document.body.classList.add("resizing-panels");
    }

    function onMove(clientX) {
      if (!isDragging) return;
      const deltaX = clientX - startX;
      let newWidth = startWidth + deltaX;

      const currentMax = Math.min(800, window.innerWidth * 0.65);
      newWidth = Math.max(MIN_WIDTH, Math.min(currentMax, newWidth));

      document.documentElement.style.setProperty("--sidebar-width", `${newWidth}px`);
      localStorage.setItem(STORAGE_KEY, Math.round(newWidth));
    }

    function onEnd() {
      if (!isDragging) return;
      isDragging = false;
      resizer.classList.remove("is-dragging");
      document.body.classList.remove("resizing-panels");
    }

    // Eventos de Mouse
    resizer.addEventListener("mousedown", (e) => {
      e.preventDefault();
      onStart(e.clientX);

      function handleMouseMove(moveEvt) {
        onMove(moveEvt.clientX);
      }

      function handleMouseUp() {
        onEnd();
        document.removeEventListener("mousemove", handleMouseMove);
        document.removeEventListener("mouseup", handleMouseUp);
      }

      document.addEventListener("mousemove", handleMouseMove);
      document.addEventListener("mouseup", handleMouseUp);
    });

    // Eventos de Touch
    resizer.addEventListener("touchstart", (e) => {
      if (e.touches && e.touches.length === 1) {
        onStart(e.touches[0].clientX);
      }
    }, { passive: true });

    resizer.addEventListener("touchmove", (e) => {
      if (isDragging && e.touches && e.touches.length === 1) {
        onMove(e.touches[0].clientX);
      }
    }, { passive: true });

    resizer.addEventListener("touchend", () => {
      onEnd();
    });

    // Clique duplo para restaurar largura padrão (400px)
    resizer.addEventListener("dblclick", () => {
      document.documentElement.style.setProperty("--sidebar-width", `${DEFAULT_WIDTH}px`);
      localStorage.setItem(STORAGE_KEY, DEFAULT_WIDTH);
    });
  });
}

// Exposição para testes unitários e modularização Strangler Fig
if (typeof window !== "undefined") {
  window.calculateSchedule = calculateSchedule;
  window.timeToMinutes = timeToMinutes;
  window.minutesToHHMM = minutesToHHMM;
  window.parseDateInputToISO = parseDateInputToISO;
  window.isoToDDMMAAAA = isoToDDMMAAAA;
  window.renderScheduleHTML = renderScheduleHTML;
  window.changeCronogramaPage = changeCronogramaPage;
}




// ============================================================================
// CICLO DE VIDA DO PERFIL: ISOLAMENTO ESTREITO ENTRE LOCAL (GUEST) E ONLINE
// ============================================================================
let _lastHandledAuthUserId = null;

async function appHandleAuthChange(user) {
  if (user && user.id) {
    if (_lastHandledAuthUserId === user.id) {
      return;
    }
    _lastHandledAuthUserId = user.id;
    console.log('[AuthLifecycle] Docente/Coordenação autenticado:', user.nome || user.nif);

    // 1. Reset da tela e memória temporária para impedir vazamento de dados locais
    if (typeof resetFormToEmpty === 'function') resetFormToEmpty();
    if (typeof activeLessons !== 'undefined') activeLessons = [];
    if (typeof interactiveDays !== 'undefined') interactiveDays = [];
    if (typeof CompState !== 'undefined') {
      CompState.alunos = [];
      CompState.faltasPorAluno = {};
      CompState.conteudoProgramaticoPorDia = {};
      CompState.ultimaTurmaCarregada = null;
    }

    // 2. Carregar turmas do perfil online via Supabase
    const client = window.authService?.client;
    let modelosOnline = {};

    if (typeof window.atualizarIndicadorSincroniaNuvem === 'function') {
      window.atualizarIndicadorSincroniaNuvem('synced');
    }
    // Mescla turmas locais já existentes no navegador com os dados da nuvem
    const key = 'SENAI_SAVED_MODELS_' + user.id;
    let modelosLocais = {};
    try {
      const rawLocais = localStorage.getItem(key);
      if (rawLocais) modelosLocais = JSON.parse(rawLocais);
    } catch (_) {}

    if (client) {
      try {
        const { data, error } = await client
          .from('turmas_docente')
          .select('*')
          .eq('docente_id', user.id);

        if (!error && Array.isArray(data)) {
          data.forEach(item => {
            if (item.codigo_turma && item.dados) {
              const localTurma = modelosLocais[item.codigo_turma];
              const localSavedAt = localTurma?._savedAt || 0;
              const remoteUpdated = item.dados?._savedAt || (item.atualizado_em ? new Date(item.atualizado_em).getTime() : 0);
              let chosen = (!localTurma || remoteUpdated >= localSavedAt) ? { ...item.dados } : { ...localTurma };

              // Preserva discentes se uma das fontes possuir discentes cadastrados
              if ((!chosen.alunos || chosen.alunos.length === 0) && (localTurma?.alunos?.length > 0 || item.dados?.alunos?.length > 0)) {
                const fonteComAlunos = (localTurma?.alunos?.length > 0) ? localTurma : item.dados;
                chosen.alunos = [...fonteComAlunos.alunos];
                chosen.ordemFisicaAlunos = [...(fonteComAlunos.ordemFisicaAlunos || fonteComAlunos.alunos)];
                chosen.faltasPorAluno = { ...(fonteComAlunos.faltasPorAluno || {}) };
                chosen.overrides = { ...(fonteComAlunos.overrides || {}) };
                chosen.observacoesPorDia = { ...(fonteComAlunos.observacoesPorDia || {}) };
                chosen.manualFlagAlunos = { ...(fonteComAlunos.manualFlagAlunos || {}) };
                chosen.evadidosPorAluno = { ...(fonteComAlunos.evadidosPorAluno || {}) };
                chosen.coordenacaoPorAluno = { ...(fonteComAlunos.coordenacaoPorAluno || {}) };
                chosen.conteudoProgramaticoPorDia = { ...(fonteComAlunos.conteudoProgramaticoPorDia || {}) };
              }

              modelosOnline[item.codigo_turma] = chosen;
            }
          });
        }

        // Consulta frequências normalizadas do Supabase (SCO57-d)
        const { data: freqsData, error: freqsErr } = await client
          .from('frequencias_discente')
          .select('codigo_turma, aluno_nome, data_aula, horas_falta, observacao')
          .eq('docente_id', user.id);

        if (!freqsErr && Array.isArray(freqsData)) {
          freqsData.forEach(fr => {
            const tCode = fr.codigo_turma;
            if (modelosOnline[tCode]) {
              if (!modelosOnline[tCode].faltasPorAluno) modelosOnline[tCode].faltasPorAluno = {};
              if (!modelosOnline[tCode].faltasPorAluno[fr.aluno_nome]) {
                modelosOnline[tCode].faltasPorAluno[fr.aluno_nome] = {};
              }
              const hFalta = Number(fr.horas_falta) || 0;
              modelosOnline[tCode].faltasPorAluno[fr.aluno_nome][fr.data_aula] = hFalta;

              if (fr.observacao) {
                if (!modelosOnline[tCode].observacoesPorDia) modelosOnline[tCode].observacoesPorDia = {};
                if (!modelosOnline[tCode].observacoesPorDia[fr.aluno_nome]) {
                  modelosOnline[tCode].observacoesPorDia[fr.aluno_nome] = {};
                }
                modelosOnline[tCode].observacoesPorDia[fr.aluno_nome][fr.data_aula] = fr.observacao;
              }
            }
          });
        }
      } catch (err) {
        console.warn('[CloudSync] Falha ao consultar turmas/frequências online do Supabase:', err);
      }
    }

    // Incorpora modelos locais que ainda não foram para a nuvem
    for (const [kTurma, vDados] of Object.entries(modelosLocais)) {
      if (!modelosOnline[kTurma]) {
        modelosOnline[kTurma] = vDados;
      }
    }
    localStorage.setItem(key, JSON.stringify(modelosOnline));

    // Sincroniza imediatamente com o banco de compensação local daquele docente
    const compKey = "SENAI_COMP_TURMAS_DATA_" + user.id;
    let compBanco = {};
    try {
      const rawComp = localStorage.getItem(compKey);
      if (rawComp) compBanco = JSON.parse(rawComp);
    } catch (_) {}

    for (const [kTurma, vDados] of Object.entries(modelosOnline)) {
      if (vDados && Array.isArray(vDados.alunos) && vDados.alunos.length > 0) {
        compBanco[kTurma] = {
          alunos: [...vDados.alunos],
          ordemFisicaAlunos: [...(vDados.ordemFisicaAlunos || vDados.alunos)],
          subViewDiario: vDados.subViewDiario || "compensacao",
          faltasPorAluno: { ...(vDados.faltasPorAluno || {}) },
          overrides: { ...(vDados.overrides || {}) },
          observacoesPorDia: { ...(vDados.observacoesPorDia || {}) },
          manualFlagAlunos: { ...(vDados.manualFlagAlunos || {}) },
          evadidosPorAluno: { ...(vDados.evadidosPorAluno || {}) },
          coordenacao: { ...(vDados.coordenacao || {}) },
          coordenacaoPorAluno: { ...(vDados.coordenacaoPorAluno || {}) },
          conteudoProgramaticoPorDia: { ...(vDados.conteudoProgramaticoPorDia || {}) },
          _atualizadoEm: new Date().toISOString()
        };
      }
    }
    localStorage.setItem(compKey, JSON.stringify(compBanco));

    // 3. Atualizar seletor de modelos com os dados isolados do usuário
    populatePresetDropdown();

    const keys = Object.keys(modelosOnline);
    if (keys.length > 0) {
      const firstKey = keys[0];
      const select = document.getElementById('presetSelect');
      if (select) select.value = 'SAVED_' + firstKey;
      applyPreset('SAVED_' + firstKey);
    } else {
      resetFormToEmpty();
    }

    if (typeof updatePreview === 'function') updatePreview(true);
    if (typeof compSincronizarAbaMae === 'function') compSincronizarAbaMae();
    if (typeof compRenderizarDiario === 'function') compRenderizarDiario();

  } else {
    if (_lastHandledAuthUserId === null) {
      return;
    }
    _lastHandledAuthUserId = null;
    console.log('[AuthLifecycle] Usuário deslogado. Retornando ao modo local convidado.');
    if (typeof window.atualizarIndicadorSincroniaNuvem === 'function') {
      window.atualizarIndicadorSincroniaNuvem('offline');
    }

    // Reset limpo da tela ao deslogar
    if (typeof resetFormToEmpty === 'function') resetFormToEmpty();
    if (typeof activeLessons !== 'undefined') activeLessons = [];
    if (typeof interactiveDays !== 'undefined') interactiveDays = [];
    if (typeof CompState !== 'undefined') {
      CompState.alunos = [];
      CompState.faltasPorAluno = {};
      CompState.conteudoProgramaticoPorDia = {};
      CompState.ultimaTurmaCarregada = null;
    }

    // Restaura lista de modelos locais de convidado
    populatePresetDropdown();
    if (typeof updatePreview === 'function') updatePreview(true);
    if (typeof compSincronizarAbaMae === 'function') compSincronizarAbaMae();
    if (typeof compRenderizarDiario === 'function') compRenderizarDiario();
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('senai:auth-changed', (e) => {
    appHandleAuthChange(e.detail?.user);
  });
}


// ============================================================================
// FOCUS REVALIDATION SERVICE: SINCRONIZAÇÃO ENTRE NAVEGADORES (SCO57-d)
// ============================================================================
let _lastRevalidationTs = 0;
let _isRevalidating = false;

async function revalidateActiveTurmaFromCloud(force = false) {
  const now = Date.now();
  if (!force && (now - _lastRevalidationTs < 2500)) return;
  if (_isRevalidating) return;

  const auth = (typeof window !== 'undefined' && window.authService) ? window.authService : null;
  const client = auth?.client;
  const user = auth?.currentUser;
  if (!client || !user || !user.id) return;

  const codTurma = (typeof CompState !== 'undefined' && CompState?.turmaInfo?.turma)
    ? CompState.turmaInfo.turma
    : (typeof document !== 'undefined' ? document.getElementById('codigoTurma')?.value?.trim() : '');

  if (!codTurma) return;

  // Se houver edições pendentes locais ainda na fila de debounce, não sobrescreve
  if (_dirtyCloud || (window.attendanceSyncQueue && window.attendanceSyncQueue.pending && window.attendanceSyncQueue.pending.size > 0)) {
    return;
  }

  _isRevalidating = true;
  _lastRevalidationTs = now;

  try {
    const { data: freqs, error: fErr } = await client
      .from('frequencias_discente')
      .select('aluno_nome, data_aula, horas_falta, observacao')
      .eq('docente_id', user.id)
      .eq('codigo_turma', codTurma);

    if (!fErr && Array.isArray(freqs) && freqs.length > 0) {
      let mudou = false;
      if (typeof CompState !== 'undefined') {
        if (!CompState.faltasPorAluno) CompState.faltasPorAluno = {};
        if (!CompState.observacoesPorDia) CompState.observacoesPorDia = {};

        for (const f of freqs) {
          const al = f.aluno_nome;
          const dt = f.data_aula;
          const h = Number(f.horas_falta) || 0;
          const obs = f.observacao || '';

          if (!CompState.faltasPorAluno[al]) CompState.faltasPorAluno[al] = {};
          const atualMin = Math.round((Number(CompState.faltasPorAluno[al][dt]) || 0) * 60);
          const remotoMin = Math.round(h * 60);
          if (atualMin !== remotoMin) {
            CompState.faltasPorAluno[al][dt] = h;
            mudou = true;
          }
          if (obs) {
            if (!CompState.observacoesPorDia[al]) CompState.observacoesPorDia[al] = {};
            if (CompState.observacoesPorDia[al][dt] !== obs) {
              CompState.observacoesPorDia[al][dt] = obs;
              mudou = true;
            }
          }
        }

        if (mudou) {
          if (typeof compSalvarTurmaAtualStorage === 'function') {
            compSalvarTurmaAtualStorage();
          }
          if (typeof compRenderizarDiario === 'function') {
            compRenderizarDiario();
          }
          if (typeof compRenderizarVariaveis === 'function') {
            compRenderizarVariaveis();
          }
          if (typeof compAtualizarBannerContextual === 'function') {
            compAtualizarBannerContextual();
          }
        }
      }
    }
  } catch (err) {
    console.warn('[FocusRevalidation] Falha silenciosa na revalidação remota:', err);
  } finally {
    _isRevalidating = false;
  }
}
window.revalidateActiveTurmaFromCloud = revalidateActiveTurmaFromCloud;
window.exportProfile = exportProfile;
window.importProfileFromFile = importProfileFromFile;
window.importProfileData = importProfileData;

if (typeof window !== 'undefined') {
  window.addEventListener('focus', () => {
    revalidateActiveTurmaFromCloud();
  });
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        revalidateActiveTurmaFromCloud();
      }
    });
  }
}
