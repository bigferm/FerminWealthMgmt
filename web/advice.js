// Advice: one ranked list of what deserves Luke's attention now, drawn from three streams the hub already has:
// alerts posted by Claude Code (unread first), the Moves chapter's verdicts, and research notes.
//   Advice.rank({ moves, notes, alerts, unread }) -> AdviceItem[]
//   moves:  /api/moves .moves  ({ id, kind, title, amount, priority 0-100, label? })
//   notes:  /api/research .notes  ({ id, agent, title, pinned? })
//   alerts: /api/alerts .alerts, newest first; unread: /api/alerts .unread, how many of the newest are unread
//   AdviceItem: { id, kind: "alert" | "move" | "note", title, sub, urgency, action: { view, agent? } }
const Advice = (() => {
  const LIMIT = 12;
  const list = v => (Array.isArray(v) ? v : []);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function rank(input = {}) {
    const moves = list(input.moves), notes = list(input.notes);
    const alerts = list(input.alerts).slice().sort((a, b) => (b.id || 0) - (a.id || 0));
    const unread = clamp(Math.floor(+input.unread || 0), 0, alerts.length);
    const alertIds = new Set(alerts.map(a => String(a.id)));
    const items = [];
    const seen = new Set();
    const add = item => { if (!seen.has(item.id)) { seen.add(item.id); items.push(item); } };

    alerts.slice(0, unread).forEach(a => add({
      id: "alert:" + a.id, kind: "alert", title: a.title || "Alert", sub: "Alert", urgency: 100,
      action: { view: "research", agent: a.agent },
    }));
    moves.forEach(m => add({
      id: "move:" + m.id, kind: "move", title: m.title,
      sub: [m.label, m.amount ? "$" + Math.round(m.amount).toLocaleString("en-US") : ""].filter(Boolean).join(", "),
      urgency: 60 + Math.min(30, (+m.priority || 0) * 0.3), action: { view: "moves" },
    }));
    notes.forEach(n => {
      if (alertIds.has(String(n.id))) return;   // an alert is read or unread, never also a plain note
      add({ id: "note:" + n.id, kind: "note", title: n.title, sub: n.agent || "Research", urgency: n.pinned ? 50 : 20, action: { view: "research", agent: n.agent } });
    });

    return items
      .map((it, i) => ({ it, i }))
      .sort((a, b) => b.it.urgency - a.it.urgency || a.i - b.i)
      .slice(0, LIMIT)
      .map(x => x.it);
  }

  return { rank };
})();
