// Created at: 2026-12-08 14:56
import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

const coordScriptPath = path.resolve(process.cwd(), 'js/coordenacao.js');
const coordScriptCode = fs.readFileSync(coordScriptPath, 'utf-8');

function setupCoordDom() {
  document.body.innerHTML = `
    <div id="kpi-total-monitorado">0</div>
    <div id="kpi-turmas-ativas">0 turmas ativas no semestre</div>
    <div id="kpi-alunos-criticos">0</div>
    <div id="kpi-alunos-atencao">0</div>
    <div id="kpi-pendencias-docente">0</div>
    <div id="kpi-pendencias-coordenacao">0</div>
    <div id="kpi-fichas-pendentes-total">0</div>
    <div id="kpi-media-frequencia">100.0%</div>
    <div id="kpi-evasoes-recomendadas">0</div>
    <div id="studentsCount">0 registros exibidos</div>
    <div id="coord-pagination-info">Mostrando 0 discentes cadastrados</div>
    <button id="filter-pill-todos">Todos (0)</button>
    <button id="filter-pill-docente">Docente (0)</button>
    <button id="filter-pill-coordenacao">Coord (0)</button>
    <button id="filter-pill-critico">Critico (0)</button>
    <select id="docenteFilter"><option value="todos">Todos os Docentes</option></select>
    <select id="turmaFilter"><option value="todas">Todas as Turmas</option></select>
    <input id="searchInput" value="" />
    <table><tbody id="studentsTable"></tbody></table>
    <div id="nifs-autorizados-lista"></div>
    <div id="badge-nifs-total"></div>
    <div id="lista-resets-pendentes"></div>
    <div id="badge-resets-pendentes"></div>
    <div id="toastNotification"><span id="toastMessage"></span></div>
  `;
}

function createSupabaseMock(tables, upsertSpy = vi.fn().mockResolvedValue({ data: null, error: null })) {
  const buildChain = (tableName) => {
    const rows = tables[tableName] || [];
    const chain = {
      select: vi.fn(() => chain),
      order: vi.fn(() => Promise.resolve({ data: rows, error: null })),
      eq: vi.fn(() => chain),
      upsert: upsertSpy,
      then: (resolve) => resolve({ data: rows, error: null })
    };
    return chain;
  };

  return {
    from: vi.fn((tableName) => buildChain(tableName))
  };
}

describe('Coordenação Hub - Consolidação Online Multi-Docente', () => {
  beforeEach(() => {
    setupCoordDom();
    localStorage.clear();
  });

  it('deve consolidar turmas de múltiplos docentes (incluindo do coordenador) e frequências do Supabase', async () => {
    const client = createSupabaseMock({
      turmas_docente: [
        {
          id: 'turma-1',
          docente_id: 'uid-carlos',
          codigo_turma: 'DEV-2026-A',
          dados: {
            docente: 'Carlos Henrique',
            cargaHoraria: 100,
            alunos: ['Ana Silva'],
            faltasPorAluno: { 'Ana Silva': 30 }
          }
        },
        {
          id: 'turma-2',
          docente_id: 'uid-rodrigo',
          codigo_turma: 'MEC-2026-B',
          dados: {
            docente: 'Rodrigo Mendes',
            cargaHoraria: 100,
            alunos: ['Bruno Costa'],
            faltasPorAluno: {}
          }
        }
      ],
      frequencias_discente: [
        {
          id: 'freq-1',
          turma_id: 'turma-2',
          codigo_turma: 'MEC-2026-B',
          docente_id: 'uid-rodrigo',
          aluno_nome: 'Bruno Costa',
          horas_falta: 12
        }
      ],
      alunos_governanca: [],
      perfis_usuarios: [
        { id: 'uid-carlos', nome: 'Carlos Henrique', nif: 'carlos', role: 'coordenacao' },
        { id: 'uid-rodrigo', nome: 'Rodrigo Mendes', nif: '10000', role: 'docente' }
      ],
      solicitacoes_reset: [],
      nifs_autorizados: []
    });

    window.authService = { client };
    eval(coordScriptCode);

    await window.coordCarregarDados();

    expect(document.getElementById('kpi-total-monitorado').textContent).toBe('2');
    expect(document.getElementById('kpi-turmas-ativas').textContent).toBe('2 turmas ativas no semestre');
    expect(document.getElementById('kpi-alunos-criticos').textContent).toBe('1');
    expect(document.getElementById('kpi-alunos-atencao').textContent).toBe('1');

    const docenteOpts = [...document.getElementById('docenteFilter').options].map(o => o.textContent);
    expect(docenteOpts).toContain('Carlos Henrique');
    expect(docenteOpts).toContain('Rodrigo Mendes');

    const turmaOpts = [...document.getElementById('turmaFilter').options].map(o => o.textContent);
    expect(turmaOpts).toContain('DEV-2026-A');
    expect(turmaOpts).toContain('MEC-2026-B');

    const tableHtml = document.getElementById('studentsTable').innerHTML;
    expect(tableHtml).toContain('Ana Silva');
    expect(tableHtml).toContain('Bruno Costa');
  });

  it('deve contabilizar turma ativa sem discentes cadastrados nos filtros e no KPI de turmas', async () => {
    const client = createSupabaseMock({
      turmas_docente: [
        {
          id: 'turma-vazia',
          docente_id: 'uid-carlos',
          codigo_turma: 'ELE-2026-Z',
          dados: { docente: 'Carlos Henrique', alunos: [] }
        }
      ],
      frequencias_discente: [],
      alunos_governanca: [],
      perfis_usuarios: [{ id: 'uid-carlos', nome: 'Carlos Henrique', nif: 'carlos', role: 'coordenacao' }],
      solicitacoes_reset: [],
      nifs_autorizados: []
    });

    window.authService = { client };
    eval(coordScriptCode);

    await window.coordCarregarDados();

    expect(document.getElementById('kpi-total-monitorado').textContent).toBe('0');
    expect(document.getElementById('kpi-turmas-ativas').textContent).toBe('1 turmas ativas no semestre');
    const turmaOpts = [...document.getElementById('turmaFilter').options].map(o => o.textContent);
    expect(turmaOpts).toContain('ELE-2026-Z');
  });

  it('não deve usar fallback do localStorage quando conectado ao Supabase e tabelas estiverem vazias', async () => {
    localStorage.setItem('senai_compensacao_turmas', JSON.stringify({
      LOCAL_OLD: {
        docente: 'Docente Local Antigo',
        alunos: [{ nome: 'Aluno Fantasma Local', matricula: '999', percFaltas: 50 }]
      }
    }));

    const client = createSupabaseMock({
      turmas_docente: [],
      frequencias_discente: [],
      alunos_governanca: [],
      perfis_usuarios: [],
      solicitacoes_reset: [],
      nifs_autorizados: []
    });

    window.authService = { client };
    eval(coordScriptCode);

    await window.coordCarregarDados();

    expect(document.getElementById('kpi-total-monitorado').textContent).toBe('0');
    expect(document.getElementById('studentsTable').innerHTML).toContain('No Data');
    expect(document.getElementById('studentsTable').innerHTML).not.toContain('Aluno Fantasma Local');
  });

  it('deve usar upsert com colunas válidas de alunos_governanca ao atestar discente', async () => {
    const upsertSpy = vi.fn().mockResolvedValue({ data: null, error: null });
    const client = createSupabaseMock({
      turmas_docente: [
        {
          id: 'turma-1',
          docente_id: 'uid-carlos',
          codigo_turma: 'DEV-2026-A',
          dados: {
            docente: 'Carlos Henrique',
            cargaHoraria: 100,
            alunos: ['Ana Silva'],
            faltasPorAluno: { 'Ana Silva': 15 }
          }
        }
      ],
      frequencias_discente: [],
      alunos_governanca: [],
      perfis_usuarios: [],
      solicitacoes_reset: [],
      nifs_autorizados: []
    }, upsertSpy);

    window.authService = { client };
    eval(coordScriptCode);
    await window.coordCarregarDados();

    await window.coordAtestarAluno('gov_turma-1_ana_silva');

    expect(upsertSpy).toHaveBeenCalledTimes(1);
    const [payload, opts] = upsertSpy.mock.calls[0];
    expect(opts).toEqual({ onConflict: 'id' });
    expect(payload).toMatchObject({
      id: 'gov_turma-1_ana_silva',
      turma_id: 'turma-1',
      docente_id: 'uid-carlos',
      nome_discente: 'Ana Silva',
      codigo_turma: 'DEV-2026-A',
      atestado_coordenacao: true
    });
  });
});
