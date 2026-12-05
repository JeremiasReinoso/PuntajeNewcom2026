'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const stateSchema = require('../src/infrastructure/state-schema.js');
const { makeService, play, setupZones, SETS, createMemoryStorage, idGenerator, clock } = require('./helpers.js');

describe('Independencia de estadísticas entre Zonas Iniciales y Segunda Fase / Zona Final', () => {
  it('inicia la Zona Final desde cero sin transferir puntos ni estadísticas desde las zonas iniciales', () => {
    const { service } = makeService();
    // Zona A con 5 equipos (4 partidos por equipo) y Zona B con 3 equipos
    const cat = service.createCategory('Categoría +50', 'ZONES');
    const zA = service.createZone('Zona A');
    const aTeams = ['A1', 'A2', 'A3', 'A4', 'A5'].map((n) => service.createTeam(n, zA.id));
    const zB = service.createZone('Zona B');
    const bTeams = ['B1', 'B2', 'B3'].map((n) => service.createTeam(n, zB.id));

    const [a1, a2, a3, a4, a5] = aTeams;
    const [b1, b2, b3] = bTeams;

    // A1 juega 4 partidos: gana 3 (2-0) y pierde 1 (0-2) => 10 pts, 4 PJ, 3 PG, 1 PP, 6 SF, 2 SE, PF=128, PC=98, DIF=+30
    play(service, a1, '2-0', a3, zA.id, [{ a: 15, b: 9 }, { a: 15, b: 9 }]);   // 30 / 18
    play(service, a1, '2-0', a4, zA.id, [{ a: 15, b: 9 }, { a: 15, b: 10 }]);  // 30 / 19
    play(service, a1, '2-0', a5, zA.id, [{ a: 15, b: 9 }, { a: 15, b: 10 }]);  // 30 / 19
    play(service, a2, '2-0', a1, zA.id, [{ a: 21, b: 19 }, { a: 21, b: 19 }]); // A1: 38 / 42 -> Total A1: 128 PF, 98 PC

    // Completar resto de Zona A para poder cerrar zonas
    play(service, a2, '2-0', a3, zA.id, [{ a: 15, b: 8 }, { a: 15, b: 8 }]);
    play(service, a2, '2-0', a4, zA.id, [{ a: 15, b: 8 }, { a: 15, b: 8 }]);
    play(service, a2, '2-0', a5, zA.id, [{ a: 15, b: 8 }, { a: 15, b: 8 }]);
    play(service, a3, '2-1', a4, zA.id, SETS['2-1']);
    play(service, a3, '2-0', a5, zA.id, SETS['2-0']);
    play(service, a4, '2-1', a5, zA.id, SETS['2-1']);

    // Completar Zona B (b1 gana 2-0 y 2-1, b2 gana 2-0 a b3)
    play(service, b1, '2-0', b2, zB.id, [{ a: 15, b: 10 }, { a: 15, b: 10 }]);
    play(service, b1, '2-1', b3, zB.id, [{ a: 15, b: 10 }, { a: 10, b: 15 }, { a: 15, b: 8 }]);
    play(service, b2, '2-0', b3, zB.id, [{ a: 15, b: 7 }, { a: 15, b: 9 }]);

    const matchCountBeforeConfirm = service.matchesOf(cat.id).length;
    const qualified = service.confirmZones();
    assert.equal(qualified.length, 4);
    assert.equal(service.matchesOf(cat.id).length, matchCountBeforeConfirm);

    const finalZoneId = service.selectedCategory().zoneTournament.secondStageZoneId;
    const progress = service.zoneProgress(cat.id, finalZoneId);
    assert.equal(progress.played, 0);
    assert.equal(progress.required, 6);

    // Zona Final inicia en cero para todas las estadísticas
    const finalRows = service.standings(cat.id, 'ZONE_FINAL', finalZoneId);
    finalRows.forEach((row) => {
      assert.equal(row.classificationPoints, 0);
      assert.equal(row.resultCount, 0);
      assert.equal(row.wins, 0);
      assert.equal(row.losses, 0);
      assert.equal(row.setWins, 0);
      assert.equal(row.setLosses, 0);
      assert.equal(row.pointsFor, 0);
      assert.equal(row.pointsAgainst, 0);
      assert.equal(row.difference, 0);
      assert.equal(row.won20, 0);
      assert.equal(row.won21, 0);
      assert.equal(row.lost02, 0);
      assert.equal(row.lost12, 0);
      assert.equal(row.setRatio, 0);
      assert.equal(row.ptosRatio, 0);
    });

    // Los puntajes y estadísticas de la fase inicial se quedan en Zona A y Zona B
    const zARows = service.standings(cat.id, 'GENERAL', zA.id);
    const zAA1 = zARows.find((r) => r.team.id === a1.id);
    assert.equal(zAA1.classificationPoints, 10);
    assert.equal(zAA1.resultCount, 4);
    assert.equal(zAA1.wins, 3);
    assert.equal(zAA1.losses, 1);
    assert.equal(zAA1.setWins, 6);
    assert.equal(zAA1.setLosses, 2);
    assert.equal(zAA1.pointsFor, 128);
    assert.equal(zAA1.pointsAgainst, 98);
    assert.equal(zAA1.difference, 30);

    const zBRows = service.standings(cat.id, 'GENERAL', zB.id);
    const zBB1 = zBRows.find((r) => r.team.id === b1.id);
    assert.equal(zBB1.classificationPoints, 6);
    assert.equal(zBB1.resultCount, 2);
    assert.equal(zBB1.pointsFor, 70);
    assert.equal(zBB1.pointsAgainst, 53);
  });

  it('suma únicamente los partidos de Zona Final sin mezclar ni alterar la fase clasificatoria', () => {
    const storage = createMemoryStorage();
    const { service } = makeService(storage);
    const cat = service.createCategory('Categoría +50', 'ZONES');
    const zA = service.createZone('Zona A');
    const [a1, a2, a3, a4, a5] = ['A1', 'A2', 'A3', 'A4', 'A5'].map((n) => service.createTeam(n, zA.id));
    const zB = service.createZone('Zona B');
    const [b1, b2] = ['B1', 'B2'].map((n) => service.createTeam(n, zB.id));

    play(service, a1, '2-0', a3, zA.id, [{ a: 15, b: 9 }, { a: 15, b: 9 }]);
    play(service, a1, '2-0', a4, zA.id, [{ a: 15, b: 9 }, { a: 15, b: 10 }]);
    play(service, a1, '2-0', a5, zA.id, [{ a: 15, b: 9 }, { a: 15, b: 10 }]);
    play(service, a2, '2-0', a1, zA.id, [{ a: 21, b: 19 }, { a: 21, b: 19 }]);
    play(service, a2, '2-0', a3, zA.id, SETS['2-0']);
    play(service, a2, '2-0', a4, zA.id, SETS['2-0']);
    play(service, a2, '2-0', a5, zA.id, SETS['2-0']);
    play(service, a3, '2-0', a4, zA.id, SETS['2-0']);
    play(service, a3, '2-0', a5, zA.id, SETS['2-0']);
    play(service, a4, '2-0', a5, zA.id, SETS['2-0']);
    play(service, b1, '2-0', b2, zB.id, [{ a: 15, b: 8 }, { a: 15, b: 10 }]);

    service.confirmZones();
    const finalZoneId = service.selectedCategory().zoneTournament.secondStageZoneId;

    // A1 gana 2-0 a B1 en Zona Final con sets 15-12 y 15-5 (30 PF, 17 PC)
    const finalMatch = play(service, a1, '2-0', b1, finalZoneId, [{ a: 15, b: 12 }, { a: 15, b: 5 }]);

    service.standings(cat.id, 'ZONE_FINAL', finalZoneId);
    service.finalClassification(cat.id);
    const rows = service.standings(cat.id, 'ZONE_FINAL', finalZoneId);
    const rowA1 = rows.find((r) => r.team.id === a1.id);
    const rowB1 = rows.find((r) => r.team.id === b1.id);

    assert.equal(rowA1.classificationPoints, 3);
    assert.equal(rowA1.resultCount, 1);
    assert.equal(rowA1.wins, 1);
    assert.equal(rowA1.losses, 0);
    assert.equal(rowA1.setWins, 2);
    assert.equal(rowA1.setLosses, 0);
    assert.equal(rowA1.pointsFor, 30);
    assert.equal(rowA1.pointsAgainst, 17);
    assert.equal(rowA1.difference, 13);
    assert.equal(rowA1.won20, 1);
    assert.equal(service.classificationPoints(a1.id, 'ZONE_FINAL', finalZoneId), 3);

    // B1 solo cuenta la derrota 0-2 en Zona Final (1 pt, 17 PF, 30 PC)
    assert.equal(rowB1.classificationPoints, 1);
    assert.equal(rowB1.resultCount, 1);
    assert.equal(rowB1.wins, 0);
    assert.equal(rowB1.losses, 1);
    assert.equal(rowB1.setWins, 0);
    assert.equal(rowB1.setLosses, 2);
    assert.equal(rowB1.pointsFor, 17);
    assert.equal(rowB1.pointsAgainst, 30);
    assert.equal(rowB1.difference, -13);
    assert.equal(rowB1.lost02, 1);

    // La tabla histórica de Zona A conserva intactos sus 10 pts y 4 PJ
    const zARows = service.standings(cat.id, 'GENERAL', zA.id);
    const zAA1 = zARows.find((r) => r.team.id === a1.id);
    assert.equal(zAA1.classificationPoints, 10);
    assert.equal(zAA1.resultCount, 4);
    assert.equal(zAA1.pointsFor, 128);

    // Recargar desde storage mantiene ambos ámbitos independientes
    const { service: reloaded } = makeService(storage);
    const reloadedA1 = reloaded.standings(cat.id, 'ZONE_FINAL', finalZoneId).find((r) => r.team.id === a1.id);
    assert.equal(reloadedA1.classificationPoints, 3);
    assert.equal(reloadedA1.resultCount, 1);
    assert.equal(reloadedA1.pointsFor, 30);
    assert.equal(reloadedA1.pointsAgainst, 17);

    // Al editar el partido de Zona Final a 2-1, se recalcula limpiamente
    service.updateMatchFromSets(finalMatch.id, a1.id, 2, 1, [{ a: 15, b: 12 }, { a: 10, b: 15 }, { a: 15, b: 5 }]);
    const afterEditA1 = service.standings(cat.id, 'ZONE_FINAL', finalZoneId).find((r) => r.team.id === a1.id);
    assert.equal(afterEditA1.classificationPoints, 3);
    assert.equal(afterEditA1.resultCount, 1);
    assert.equal(afterEditA1.won20, 0);
    assert.equal(afterEditA1.won21, 1);
    assert.equal(afterEditA1.pointsFor, 40);
    assert.equal(afterEditA1.pointsAgainst, 32);

    // Al eliminar el partido de Zona Final, A1 vuelve a 0 en Zona Final y conserva sus 10 pts en Zona A
    service.deleteMatchResult(finalMatch.id);
    const afterDeleteA1 = service.standings(cat.id, 'ZONE_FINAL', finalZoneId).find((r) => r.team.id === a1.id);
    assert.equal(afterDeleteA1.classificationPoints, 0);
    assert.equal(afterDeleteA1.resultCount, 0);
    assert.equal(afterDeleteA1.pointsFor, 0);
    assert.equal(afterDeleteA1.pointsAgainst, 0);
  });

  it('al cargar estados antiguos que tenían carriedStats en qualified, no suma Fase 1 en Zona Final', () => {
    const newId = idGenerator();
    const now = clock();
    const rawLegacy = {
      schemaVersion: 2,
      categories: [{
        id: 'cat-1',
        name: 'Categoría +50',
        format: 'zonas_y_final',
        currentStage: 'ZONE_FINAL',
        zoneTournament: {
          status: 'IN_PROGRESS',
          firstStageStatus: 'FINISHED',
          secondStageStatus: 'IN_PROGRESS',
          zones: [
            { id: 'z-a', name: 'Zona A', phase: 'clasificatoria', teamIds: ['t1', 't2'] },
            { id: 'z-b', name: 'Zona B', phase: 'clasificatoria', teamIds: ['t3', 't4'] },
            { id: 'z-f', name: 'Zona final', phase: 'final', teamIds: ['t1', 't2', 't3', 't4'] }
          ],
          secondStageZoneId: 'z-f',
          qualified: [
            { teamId: 't1', sourceZoneId: 'z-a', position: 1, carriedStats: { classificationPoints: 3, pointsFor: 30, pointsAgainst: 22 } },
            { teamId: 't2', sourceZoneId: 'z-a', position: 2 },
            { teamId: 't3', sourceZoneId: 'z-b', position: 1 },
            { teamId: 't4', sourceZoneId: 'z-b', position: 2 }
          ]
        }
      }],
      teams: [
        { id: 't1', name: 'A1', categoryId: 'cat-1', status: 'QUALIFIED', stage: 'ZONE_FINAL' },
        { id: 't2', name: 'A2', categoryId: 'cat-1', status: 'QUALIFIED', stage: 'ZONE_FINAL' },
        { id: 't3', name: 'B1', categoryId: 'cat-1', status: 'QUALIFIED', stage: 'ZONE_FINAL' },
        { id: 't4', name: 'B2', categoryId: 'cat-1', status: 'QUALIFIED', stage: 'ZONE_FINAL' }
      ],
      matchResults: [
        { id: 'm1', categoryId: 'cat-1', winnerId: 't1', loserId: 't2', score: '2-0', sets: [{ a: 15, b: 10 }, { a: 15, b: 12 }], stage: 'GENERAL', zoneId: 'z-a' },
        { id: 'm2', categoryId: 'cat-1', winnerId: 't3', loserId: 't4', score: '2-1', sets: [{ a: 15, b: 12 }, { a: 12, b: 15 }, { a: 15, b: 10 }], stage: 'GENERAL', zoneId: 'z-b' },
        { id: 'm3', categoryId: 'cat-1', winnerId: 't1', loserId: 't3', score: '2-0', sets: [{ a: 15, b: 8 }, { a: 15, b: 9 }], stage: 'ZONE_FINAL', zoneId: 'z-f' }
      ],
      selectedCategoryId: 'cat-1'
    };

    const normalized = stateSchema.normalize(rawLegacy, { newId, now });
    const q1 = normalized.state.categories[0].zoneTournament.qualified.find((q) => q.teamId === 't1');
    assert.equal(q1.carriedStats.classificationPoints, 0);
    assert.equal(q1.carriedStats.pointsFor, 0);
    assert.equal(q1.carriedStats.pointsAgainst, 0);

    const storage = createMemoryStorage({ 'puntaje-newcom-state': JSON.stringify(rawLegacy) });
    const { service } = makeService(storage);
    const rows = service.standings('cat-1', 'ZONE_FINAL', 'z-f');
    const rowT1 = rows.find((r) => r.team.id === 't1');
    // t1 solo cuenta el partido m3 de Zona Final (3 pts, 30 PF, 17 PC)
    assert.equal(rowT1.classificationPoints, 3);
    assert.equal(rowT1.resultCount, 1);
    assert.equal(rowT1.pointsFor, 30);
    assert.equal(rowT1.pointsAgainst, 17);

    // Zona A conserva el partido m1 (3 pts, 30 PF, 22 PC)
    const genRowT1 = service.standings('cat-1', 'GENERAL', 'z-a').find((r) => r.team.id === 't1');
    assert.equal(genRowT1.classificationPoints, 3);
    assert.equal(genRowT1.pointsFor, 30);
    assert.equal(genRowT1.pointsAgainst, 22);
  });

  it('verifica independencia de fases, persistencia y tabla HTML renderizada en app.js (cliente navegador)', () => {
    const storage = createMemoryStorage();
    let positionsClick = null;
    const appNode = {
      innerHTML: '',
      querySelectorAll(selector) {
        if (selector === '[data-view]') {
          return [{
            getAttribute(attr) { return attr === 'data-view' ? 'positions' : ''; },
            set onclick(fn) { positionsClick = fn; }
          }];
        }
        return [];
      },
      querySelector() { return null; }
    };
    const makeEl = () => ({
      innerHTML: '',
      textContent: '',
      hidden: false,
      disabled: false,
      value: '',
      className: '',
      classList: { toggle() {}, add() {}, remove() {} },
      querySelectorAll() { return []; },
      querySelector() { return null; },
      addEventListener() {},
      setAttribute() {},
      getAttribute() { return ''; },
      closest() { return null; },
      focus() {},
      select() {},
      click() {}
    });

    const context = {
      window: {},
      localStorage: storage,
      document: {
        documentElement: makeEl(),
        getElementById(id) { return id === 'app' ? appNode : makeEl(); }
      },
      FormData: function () {},
      console
    };
    context.globalThis = context;
    vm.createContext(context);
    const code = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
    vm.runInContext(code, context);

    const api = context.window.PuntajeNewcom;
    const cat = api.createCategory('Categoría +50', 'zonas_y_final');
    const zA = api.createZone('Zona 1');
    const zB = api.createZone('Zona 2');
    const a1 = api.createTeam('Aguilas', zA.id);
    const a2 = api.createTeam('Halcones', zA.id);
    const b1 = api.createTeam('Condores', zB.id);
    const b2 = api.createTeam('Pumas', zB.id);

    const genMatchA = api.addMatchFromSets(a1.id, 2, a2.id, 0, [{ a: 15, b: 10 }, { a: 15, b: 11 }], zA.id);
    api.addMatchFromSets(b1.id, 2, b2.id, 1, [{ a: 15, b: 12 }, { a: 10, b: 15 }, { a: 15, b: 10 }], zB.id);

    const qualified = api.confirmZones();
    assert.equal(qualified.length, 4);
    assert.equal(qualified.find((q) => q.teamId === a1.id).carriedStats.classificationPoints, 0);
    assert.equal(qualified.find((q) => q.teamId === a1.id).carriedStats.pointsFor, 0);

    const finalZoneId = api.getState().categories[0].zoneTournament.secondStageZoneId;
    // Cargar un partido en la Zona Final: Aguilas vence 2-0 a Condores con sets 15-8, 15-7 (3 pts, 30 PF, 15 PC, +15 DIF)
    api.addMatchFromSets(a1.id, 2, b1.id, 0, [{ a: 15, b: 8 }, { a: 15, b: 7 }], finalZoneId);

    // Renderizar la vista de Posiciones y validar el HTML de la fila de Aguilas en la Zona Final
    positionsClick();
    assert.match(appNode.innerHTML, /ZONA FINAL/);
    assert.match(
      appNode.innerHTML,
      /<td class="col-team"><strong>Aguilas<\/strong><\/td><td class="col-pts"><b>3<\/b><\/td><td>1<\/td><td>1<\/td><td>0<\/td><td>2<\/td><td>0<\/td><td>30<\/td><td>15<\/td><td class="col-dif dif-plus"><b>\+15<\/b><\/td><td class="col-res">1<\/td><td class="col-res">0<\/td><td class="col-res">0<\/td><td class="col-res">0<\/td><td class="col-coc">MAX<\/td><td class="col-coc">2,00<\/td>/
    );

    const finalRows = api.calculateStandings(cat.id, 'ZONE_FINAL', finalZoneId);
    const rowAguilas = finalRows.find((r) => r.team.id === a1.id);
    const rowCondores = finalRows.find((r) => r.team.id === b1.id);

    // Aguilas en Zona Final: 3 pts, 1 PJ, 1 PG, 0 PP, 2 SF, 0 SE, 30 PF, 15 PC, +15 DIF
    assert.equal(rowAguilas.classificationPoints, 3);
    assert.equal(rowAguilas.resultCount, 1);
    assert.equal(rowAguilas.wins, 1);
    assert.equal(rowAguilas.losses, 0);
    assert.equal(rowAguilas.setWins, 2);
    assert.equal(rowAguilas.setLosses, 0);
    assert.equal(rowAguilas.pointsFor, 30);
    assert.equal(rowAguilas.pointsAgainst, 15);
    assert.equal(rowAguilas.difference, 15);
    assert.equal(rowAguilas.won20, 1);

    // Condores en Zona Final: 1 pt, 1 PJ, 0 PG, 1 PP, 0 SF, 2 SE, 15 PF, 30 PC, -15 DIF
    assert.equal(rowCondores.classificationPoints, 1);
    assert.equal(rowCondores.resultCount, 1);
    assert.equal(rowCondores.wins, 0);
    assert.equal(rowCondores.losses, 1);
    assert.equal(rowCondores.setWins, 0);
    assert.equal(rowCondores.setLosses, 2);
    assert.equal(rowCondores.pointsFor, 15);
    assert.equal(rowCondores.pointsAgainst, 30);
    assert.equal(rowCondores.difference, -15);
    assert.equal(rowCondores.lost02, 1);

    assert.equal(api.calculateClassificationPoints(a1.id, 'ZONE_FINAL', finalZoneId), 3);
    assert.deepEqual({ ...api.calculateTeamSetStats(a1.id, 'ZONE_FINAL', finalZoneId) }, { for: 30, against: 15 });

    // Si se corrige un partido de fase clasificatoria, cambia Zona 1 pero NO altera Zona Final
    api.updateMatchResult(genMatchA.id, '2-1', [{ a: 15, b: 10 }, { a: 10, b: 15 }, { a: 15, b: 11 }]);
    const afterGenEditFinal = api.calculateStandings(cat.id, 'ZONE_FINAL', finalZoneId).find((r) => r.team.id === a1.id);
    assert.equal(afterGenEditFinal.classificationPoints, 3);
    assert.equal(afterGenEditFinal.pointsFor, 30);
    assert.equal(afterGenEditFinal.pointsAgainst, 15);
    const afterGenEditZ1 = api.calculateStandings(cat.id, 'GENERAL', zA.id).find((r) => r.team.id === a1.id);
    assert.equal(afterGenEditZ1.classificationPoints, 3);
    assert.equal(afterGenEditZ1.pointsFor, 40);
    assert.equal(afterGenEditZ1.pointsAgainst, 36);

    // Volver a instanciar app.js con el mismo localStorage y comprobar persistencia limpia
    const context2 = {
      window: {},
      localStorage: storage,
      document: {
        documentElement: makeEl(),
        getElementById(id) { return id === 'app' ? appNode : makeEl(); }
      },
      FormData: function () {},
      console
    };
    context2.globalThis = context2;
    vm.createContext(context2);
    vm.runInContext(code, context2);

    const api2 = context2.window.PuntajeNewcom;
    const reloadedRow = api2.calculateStandings(cat.id, 'ZONE_FINAL', finalZoneId).find((r) => r.team.id === a1.id);
    assert.equal(reloadedRow.classificationPoints, 3);
    assert.equal(reloadedRow.resultCount, 1);
    assert.equal(reloadedRow.pointsFor, 30);
    assert.equal(reloadedRow.pointsAgainst, 15);
  });
});
