// Fallen soldiers left on the battlefield for the rest of the game: where a unit was destroyed (a whole heap,
// with its banner) and a few bodies where a unit took heavy losses. Kept per room in localStorage so a reload
// keeps them; drawn in 3D by public/js/map3d/corpses3d.js (onChange).
(function () {
  const MAX = 400;
  let list = [];
  let room = null;
  const seen = new Set();
  const listeners = [];
  const key = () => 'kb_corpses_' + room;

  function save() { if (room) try { localStorage.setItem(key(), JSON.stringify(list)); } catch (e) { } }
  function changed() { save(); for (const f of listeners) { try { f(list); } catch (e) { console.warn(e); } } }
  function load(code) {
    if (!code || code === room) return;
    room = code;
    try { list = JSON.parse(localStorage.getItem(key()) || '[]') || []; } catch (e) { list = []; }
    seen.clear();
    changed();
  }
  function clear() { list = []; seen.clear(); changed(); }

  const kindOf = (u) => u.isGeneral ? 'general' : u.typeId === 'char' ? 'chariot' : /^cavalier/.test(u.typeId || '') ? 'horse' : 'foot';
  const seedOf = () => Math.floor(Math.random() * 1e9);

  function add(rec, delayMs = 0) {
    if (!room && window.gameBridge && window.gameBridge.roomCode) load(window.gameBridge.roomCode);
    const go = () => {
      list.push({ ...rec, seed: rec.seed ?? seedOf() });
      if (list.length > MAX) list.splice(0, list.length - MAX);
      changed();
    };
    if (delayMs > 0) setTimeout(go, delayMs); else go();
  }

  function unitById(id) {
    const st = window.gameBridge && window.gameBridge.state;
    return id && st && st.units ? st.units.find((u) => u.id === id) : null;
  }
  function colorOf(u) {
    try { return window.gameBridge.getPlayerColor(u.playerId); } catch (e) { return '#888888'; }
  }

  function onCombat(log, data) {
    if (!log || log.abilityUsed) return;
    const sig = [log.attackerId, log.targetId, log.dmgReceived, log.counterDmgReceived, log.targetVitalityLeft, log.attackerVitalityLeft, data && data.playback ? 'p' : 's'].join('|');
    if (seen.has(sig)) return;
    seen.add(sig);
    const delay = data && data.playback ? 900 : 1300;
    for (const [id, killed, dmg] of [[log.targetId, log.targetKilled, log.dmgReceived], [log.attackerId, log.attackerKilled, log.counterDmgReceived]]) {
      const u = unitById(id);
      if (!u || u.q == null) continue;
      const kind = kindOf(u);
      const color = colorOf(u);
      if (killed) add({ q: u.q, r: u.r, kind, color, n: kind === 'foot' ? 9 : kind === 'horse' ? 4 : kind === 'chariot' ? 2 : 1, banner: true }, delay);
      else if (dmg > 0) {
        const max = u.maxVitality || u.vitality || 100;
        const n = Math.min(3, Math.round((10 * dmg) / max));
        if (n > 0) add({ q: u.q, r: u.r, kind: kind === 'general' ? 'foot' : kind, color, n, banner: false }, delay);
      }
    }
  }

  function onEvent(event, data) {
    if (event === 'session' && data && data.roomCode) load(data.roomCode);
    else if (event === 'deployment_state') { if (list.length) clear(); }
    else if (event === 'combat_result') onCombat(data.combatLog || data, data);
  }
  (window.gameEventHooks = window.gameEventHooks || []).push(onEvent);

  window.KBCorpses = {
    get list() { return list; },
    onChange(f) { listeners.push(f); try { f(list); } catch (e) { console.warn(e); } },
    load, clear, add,
  };
})();
