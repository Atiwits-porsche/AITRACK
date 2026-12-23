/* UI: routing, page rendering and the add/edit dialog. */
(function () {
  'use strict';
  const U = window.AIUtils, S = window.AIStore, C = window.AICharts, Cloud = window.AICloud;
  const esc = U.escapeHTML;
  const $ = (sel, el) => (el || document).querySelector(sel);

  const today = new Date();
  const state = {
    year: today.getFullYear(),
    month: today.getMonth(),
    yearView: today.getFullYear(),
    type: 'all',
    q: '',
    week: U.weekStart(U.toISODate(today)),
    weekCat: null,
  };

  const view = $('#view');
  let pendingRender = false;
  let planDraft = null;
  const ROUTES = { home: renderHome, categories: renderCategories, summary: renderSummary, week: renderWeek, quarter: renderQuarter, year: renderYear, insights: renderInsights, plan: renderPlan, settings: renderSettings };
  let routeParam = null;

  /* ---------- helpers ---------- */

  /** "#/categories/food" → route "categories", routeParam "food" */
  function currentRoute() {
    const parts = location.hash.replace(/^#\/?/, '').split('?')[0].split('/');
    routeParam = parts[1] ? decodeURIComponent(parts[1]) : null;
    return ROUTES[parts[0]] ? parts[0] : 'home';
  }

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } }

  function render() {
    pendingRender = false;
    document.body.classList.toggle('auth-mode', Cloud.needsLogin);
    paintSyncBadge();
    if (Cloud.needsLogin) { renderAuth(); hideTip(); return; }
    const r = currentRoute();
    if (r !== 'plan') planDraft = null;
    const navRoute = { plan: 'categories', week: 'summary', quarter: 'summary', year: 'summary' }[r] || r;
    document.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('active', a.dataset.route === navRoute));
    ROUTES[r]();
    hideTip();
  }

  function catType(cat) {
    return S.categories.income.includes(cat) ? 'income' : 'expense';
  }

  /** Color follows the category (its position in its own list), never its rank. */
  function catColor(cat) {
    if (!cat || cat.other) return 'var(--s-other)';
    const idx = S.categories[catType(cat)].filter((c) => !c.other).indexOf(cat);
    return idx >= 0 && idx < 8 ? `var(--s${idx + 1})` : 'var(--s-other)';
  }

  function catName(id) { const c = S.getCategory(id); return c ? c.name : 'ไม่ระบุ'; }
  function defaultIcon(type) { return type === 'income' ? '💵' : '🏷️'; }
  function catIcon(id) { const c = S.getCategory(id); return c ? c.icon : '❔'; }

  function isCurrentMonth() { return state.year === today.getFullYear() && state.month === today.getMonth(); }

  function shiftMonth(delta) {
    const d = new Date(state.year, state.month + delta, 1);
    state.year = d.getFullYear(); state.month = d.getMonth();
    render();
  }

  function monthSwitcher() {
    return `<div class="switcher">
      <button class="icon-btn" data-act="prev-month" aria-label="เดือนก่อน">‹</button>
      <h1>${esc(U.monthLabel(state.year, state.month))}</h1>
      <button class="icon-btn" data-act="next-month" aria-label="เดือนถัดไป">›</button>
      ${isCurrentMonth() ? '' : '<button class="chip" data-act="this-month">เดือนนี้</button>'}
    </div>`;
  }

  function stat(label, value, cls, sub) {
    return `<div class="stat ${cls || ''}"><span class="stat-label">${label}</span><span class="stat-value">${value}</span>${sub ? `<span class="stat-sub">${sub}</span>` : ''}</div>`;
  }

  /** Draw charts at roughly their on-screen width so 11px labels stay legible. */
  function chartWidth() { return Math.round(Math.max(320, Math.min(720, view.clientWidth - 70))); }

  function moneyCls(n) { return n > 0 ? 'pos' : n < 0 ? 'neg' : ''; }

  function deltaText(curr, prev, goodWhenUp, period) {
    period = period || 'เดือนก่อน';
    const pc = U.percentChange(curr, prev);
    if (pc === null) return `<span class="muted">ไม่มีข้อมูล${period}</span>`;
    if (Math.abs(pc) < 0.5) return `<span class="muted">→ ใกล้เคียง${period}</span>`;
    const up = pc > 0;
    const good = up === goodWhenUp;
    return `<span class="${good ? 'pos' : 'neg'}">${up ? '▲' : '▼'} ${Math.abs(pc).toFixed(0)}%</span> <span class="muted">จาก${period}</span>`;
  }

  /** Table cell: change from base to curr, arrow + % + amount (never color alone). */
  function changeCell(curr, base, goodWhenUp) {
    if (!base && !curr) return '<span class="muted">–</span>';
    if (!base) return '<span class="muted">ใหม่</span>';
    const pct = ((curr - base) / base) * 100;
    if (Math.abs(pct) < 0.5) return '<span class="muted">→ เท่าเดิม</span>';
    const up = pct > 0;
    return `<span class="${up === goodWhenUp ? 'pos' : 'neg'}">${up ? '▲' : '▼'} ${Math.abs(pct).toFixed(0)}%</span><span class="muted small cell-sub">${U.formatSigned(curr - base, { noDecimals: true })}</span>`;
  }

  function savingRateOf(t) { return t.income > 0 ? (t.net / t.income) * 100 : null; }
  function rateText(r) { return r === null ? '—' : `<span class="${moneyCls(r)}">${r.toFixed(0)}%</span>`; }

  /** Month / quarter / year switch shown on top of every summary page. */
  function summaryTabs(active) {
    return `<nav class="sub-tabs no-print" aria-label="ช่วงเวลาที่สรุป">${[['week', 'รายสัปดาห์'], ['summary', 'รายเดือน'], ['quarter', 'รายไตรมาส'], ['year', 'รายปี']]
      .map(([r, l]) => `<a href="#/${r}" data-act="summary-tab" data-route="${r}"${r === active ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</nav>`;
  }

  function incomeExpenseLegend() {
    return '<div class="legend"><span><i style="background:var(--c-income)"></i>รายรับ</span><span><i style="background:var(--c-expense)"></i>รายจ่าย</span></div>';
  }

  /* ---------- Home: transactions of the month ---------- */

  function renderHome() {
    const txs = U.filterByMonth(S.transactions, state.year, state.month);
    const t = U.totals(txs);
    view.innerHTML = `
      ${migrationBanner()}
      ${sampleBanner()}
      ${monthSwitcher()}
      <div class="stats">
        ${stat('รายรับ', U.formatMoney(t.income), 'income')}
        ${stat('รายจ่าย', U.formatMoney(t.expense), 'expense')}
        ${stat('คงเหลือ', `<span class="${moneyCls(t.net)}">${U.formatSigned(t.net)}</span>`, 'net')}
      </div>
      ${budgetBlock(t.expense)}
      ${planCta()}
      ${planChecklist(true)}
      <div class="toolbar">
        <div class="seg" role="tablist">
          ${[['all', 'ทั้งหมด'], ['income', 'รายรับ'], ['expense', 'รายจ่าย']].map(([k, l]) =>
            `<button role="tab" data-act="filter-type" data-type="${k}" aria-selected="${state.type === k}">${l}</button>`).join('')}
        </div>
        <input type="search" id="search" class="search" placeholder="ค้นหาบันทึกหรือหมวดหมู่…" value="${esc(state.q)}" aria-label="ค้นหา">
      </div>
      <div id="txList"></div>`;
    $('#search').addEventListener('input', (e) => { state.q = e.target.value; renderList(); });
    renderList();
  }

  function migrationBanner() {
    const d = Cloud.localDataToMigrate();
    if (!d) return '';
    return `<div class="card banner">
      <div><b>พบข้อมูล ${d.transactions.length} รายการที่บันทึกไว้ในเครื่องนี้ก่อนเข้าสู่ระบบ</b>
      <div class="muted small">ย้ายขึ้นบัญชีเพื่อให้ดูได้จากทุกอุปกรณ์</div></div>
      <div class="btn-row"><button class="btn primary" data-act="migrate">ย้ายขึ้นบัญชี</button><button class="btn ghost" data-act="skip-migrate">ไม่ต้อง</button></div>
    </div>`;
  }

  /** Shown while "try sample data" entries are mixed in, with a way back to only the person's own data. */
  function sampleBanner() {
    const n = S.sampleData().transactions.length;
    if (!n) return '';
    const own = S.transactions.length - n;
    return `<div class="card banner sample-banner">
      <div><b>🧪 ตอนนี้มีข้อมูลตัวอย่าง ${n.toLocaleString('th-TH')} รายการปนอยู่</b>
      <div class="muted small">กดลบเพื่อกลับไปใช้ข้อมูลจริงของคุณ${own ? ` · รายการที่คุณบันทึกเอง ${own.toLocaleString('th-TH')} รายการจะยังอยู่ครบ` : ''}</div></div>
      <div class="btn-row"><button class="btn primary" data-act="remove-sample">↩️ ลบข้อมูลตัวอย่าง</button></div>
    </div>`;
  }

  /** Spent vs. planned: status color is always paired with an icon and words. */
  function budgetStatus(spent, planned) {
    const pct = planned > 0 ? Math.min(100, (spent / planned) * 100) : 0;
    const left = U.round2(planned - spent);
    if (left < 0) return { pct, left, status: 'critical', icon: '⛔', msg: `เกินงบ ${U.formatMoney(-left)}` };
    if (pct >= 80) return { pct, left, status: 'warning', icon: '⚠️', msg: `ใกล้เต็มงบ เหลือ ${U.formatMoney(left)}` };
    return { pct, left, status: 'good', icon: '✅', msg: `เหลือ ${U.formatMoney(left)}` };
  }

  /** Like budgetStatus, but a category planned only as a fixed cost is "done" once paid, not "almost over budget". */
  function planStatus(spent, planned) {
    const st = budgetStatus(spent, planned.total);
    if (planned.budget) return st;
    if (spent <= 0) return { ...st, status: 'good', icon: '⏳', msg: `ยังไม่จ่าย ${U.formatMoney(planned.total)}` };
    if (spent < planned.total) return { ...st, status: 'good', icon: '⏳', msg: `จ่ายแล้วบางส่วน ยังขาด ${U.formatMoney(planned.total - spent)}` };
    if (spent > planned.total) return { ...st, status: 'warning', icon: '⚠️', msg: `จ่ายแล้ว สูงกว่าแผน ${U.formatMoney(spent - planned.total)}` };
    return { ...st, status: 'good', icon: '✅', msg: 'จ่ายแล้ว' };
  }

  function meter(st, label) {
    return `<div class="meter" role="progressbar" aria-label="${esc(label || 'สัดส่วนที่ใช้ไป')}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${st.pct.toFixed(0)}"><div class="meter-fill ${st.status}" style="width:${st.pct}%"></div></div>`;
  }

  /** Monthly budget: the one set in Settings, otherwise the plan's fixed costs + category budgets. */
  function effectiveBudget() { return S.settings.budget || U.planTotals(S.plan).expense; }

  function budgetBlock(spent) {
    const budget = effectiveBudget();
    if (!budget) return '';
    const st = budgetStatus(spent, budget);
    return `<a class="card budget card-link" href="#/categories">
      <div class="budget-head"><span>งบรายจ่ายเดือนนี้</span><span class="muted">${U.formatMoney(spent)} / ${U.formatMoney(budget)}</span></div>
      ${meter(st, 'งบรายจ่ายเดือนนี้')}
      <div class="budget-msg">${st.icon} ${st.msg} <span class="muted small">· ดูแยกหมวด ›</span></div>
    </a>`;
  }

  /* ---------- Monthly plan: CTA + recurring checklist ---------- */

  function planCta() {
    if (S.plan.length || lsGet('aitrack.planCtaDismissed')) return '';
    return `<div class="card banner plan-cta">
      <div><b>💡 ตั้งเงินเดือนและค่าใช้จ่ายประจำ</b>
        <div class="muted small">เช่น เงินเดือน 20,000 · ค่าห้อง 5,000 · ค่ากิน 3,000 แล้วดูว่าแต่ละหมวดใช้ไปเท่าไหร่ เหลือเท่าไหร่</div></div>
      <div class="btn-row"><a class="btn primary" href="#/plan">ตั้งแผนรายเดือน</a><button class="btn ghost" data-act="dismiss-plan-cta">ไว้ทีหลัง</button></div>
    </div>`;
  }

  /** Salary and fixed costs of the viewed month, each recordable with one tap. compact = only what is still pending. */
  function planChecklist(compact) {
    const items = S.plan.filter((i) => i.kind !== 'budget');
    if (!items.length) return '';
    const rows = items.map((i) => ({ i, tx: S.planTx(i.id, state.year, state.month) }));
    const pending = rows.filter((r) => !r.tx);
    if (compact && !pending.length) return '';
    const shown = compact ? pending : rows;
    return `<section class="card checklist">
      <div class="card-head"><h2>รายการประจำเดือน</h2><span class="muted small">บันทึกแล้ว ${rows.length - pending.length}/${rows.length}</span></div>
      <ul class="check-list">${shown.map(({ i, tx }) => {
        const cat = S.getCategory(i.categoryId);
        const label = i.label || catName(i.categoryId);
        const kindLabel = i.kind === 'income' ? 'รายรับประจำ' : 'ค่าใช้จ่ายคงที่';
        return `<li class="${tx ? 'done' : ''}">
          <span class="tx-icon" style="--cat:${catColor(cat)}">${esc(catIcon(i.categoryId))}</span>
          <span class="tx-main"><span class="tx-cat">${esc(label)}</span>
            <span class="tx-note">${kindLabel}${tx ? ` · บันทึกแล้ว ${esc(U.dayLabel(tx.date))}` : ''}</span></span>
          <span class="tx-amt">${U.formatMoney(tx ? tx.amount : i.amount)}</span>
          ${tx ? `<button class="done-mark" data-act="edit-tx" data-id="${esc(tx.id)}" aria-label="แก้ไข ${esc(label)}">✓</button>`
            : `<button class="btn btn-sm primary" data-act="plan-record" data-id="${esc(i.id)}">${i.kind === 'income' ? 'ได้รับแล้ว' : 'จ่ายแล้ว'}</button>`}
        </li>`;
      }).join('')}</ul>
      ${pending.length > 1 ? '<button class="btn btn-sm" data-act="plan-record-all">✓ บันทึกที่เหลือทั้งหมด</button>' : ''}
    </section>`;
  }

  function renderList() {
    const box = $('#txList');
    if (!box) return;
    const q = state.q.trim().toLowerCase();
    const all = U.filterByMonth(S.transactions, state.year, state.month);
    const txs = all.filter((t) => (state.type === 'all' || t.type === state.type) &&
      (!q || (t.note || '').toLowerCase().includes(q) || catName(t.categoryId).toLowerCase().includes(q)));

    if (!all.length) {
      box.innerHTML = `<div class="empty"><div class="empty-icon">🧾</div><p>ยังไม่มีรายการในเดือนนี้</p>
        <button class="btn primary" data-act="add">+ บันทึกรายการแรก</button>
        ${S.transactions.length ? '' : '<button class="btn ghost" data-act="sample">ลองใช้ข้อมูลตัวอย่าง</button>'}</div>`;
      return;
    }
    if (!txs.length) { box.innerHTML = '<div class="empty"><p>ไม่พบรายการที่ตรงกับตัวกรอง</p></div>'; return; }

    box.innerHTML = txGroupsHTML(txs, { showCat: true });
  }

  /** Entries grouped by day. showCat=false (inside one category) shows the note as the title and a plain day total. */
  function txGroupsHTML(txs, opts) {
    return U.groupByDate(txs).map((g) => `
      <section class="day">
        <header class="day-head"><span>${esc(U.dayLabel(g.date))}</span>${opts.showCat
          ? `<span class="${moneyCls(g.net)}">${U.formatSigned(g.net)}</span>`
          : `<span>รวม ${U.formatMoney(Math.abs(g.net))}</span>`}</header>
        <ul class="tx-list">${g.items.map((t) => txRowHTML(t, opts)).join('')}</ul>
      </section>`).join('');
  }

  function txRowHTML(t, opts) {
    const title = opts.showCat ? catName(t.categoryId) : (t.note || catName(t.categoryId));
    const sub = [t.time ? `🕒 ${t.time}` : '', opts.showCat ? t.note : ''].filter(Boolean).join(' · ');
    return `<li><button class="tx" data-act="edit-tx" data-id="${esc(t.id)}">
      <span class="tx-icon" style="--cat:${catColor(S.getCategory(t.categoryId))}">${esc(catIcon(t.categoryId))}</span>
      <span class="tx-main"><span class="tx-cat">${esc(title)}</span>${sub ? `<span class="tx-note">${esc(sub)}</span>` : ''}</span>
      <span class="tx-amt ${t.type === 'income' ? 'pos' : 'neg'}">${t.type === 'income' ? '+' : '−'}${U.formatMoney(t.amount)}</span>
    </button></li>`;
  }

  /* ---------- Category overview ---------- */

  function dbNotice() {
    if (!Cloud.user || !Cloud.missingColumns.length) return '';
    return `<div class="card notice">⚠️ <b>ฐานข้อมูลยังเป็นเวอร์ชันเก่า</b> — เวลาของรายการและแผนรายเดือนยังไม่ซิงก์ข้ามเครื่อง
      <div class="small muted">เปิด Supabase → SQL Editor แล้วรันไฟล์ <code>supabase/schema.sql</code> อีกครั้ง (รันซ้ำได้ ไม่กระทบข้อมูลเดิม)</div></div>`;
  }

  function renderCategories() {
    if (routeParam) { renderCategoryDetail(routeParam); return; }
    const txs = U.filterByMonth(S.transactions, state.year, state.month);
    const t = U.totals(txs);
    const pt = U.planTotals(S.plan);
    const planned = U.planByCategory(S.plan);
    const spentBy = new Map(U.byCategory(txs, 'expense').map((r) => [r.categoryId, r]));
    const cats = S.categories.expense;
    const active = cats.filter((c) => spentBy.has(c.id) || planned.has(c.id))
      .sort((a, b) => ((planned.has(b.id) ? 1 : 0) - (planned.has(a.id) ? 1 : 0)) || ((spentBy.get(b.id) || { total: 0 }).total - (spentBy.get(a.id) || { total: 0 }).total));
    const idle = cats.filter((c) => !active.includes(c));
    const unknown = [...spentBy.values()].filter((r) => !S.getCategory(r.categoryId));

    view.innerHTML = `
      ${dbNotice()}
      <div class="page-head">${monthSwitcher()}<a class="btn ghost" href="#/plan">✏️ แผนรายเดือน</a></div>
      ${S.plan.length ? overviewCard(t, pt) : `<div class="card banner plan-cta"><div><b>💡 ยังไม่ได้ตั้งแผนรายเดือน</b>
          <div class="muted small">กรอกเงินเดือน ค่าห้อง ค่ากิน ฯลฯ เพื่อดูว่าแต่ละหมวดใช้ไปเท่าไหร่ และเหลือเท่าไหร่</div></div>
          <a class="btn primary" href="#/plan">ตั้งแผนรายเดือน</a></div>`}
      ${planChecklist(false)}
      <h2 class="section-title">ใช้จ่ายตามหมวด</h2>
      ${active.length || unknown.length ? `<div class="cat-cards">${active.map((c) => catCard(c, spentBy.get(c.id), planned.get(c.id), t.expense)).join('')}
        ${unknown.map((r) => `<div class="cat-card"><div class="cat-card-head"><span class="tx-icon">❔</span><span class="cat-card-name">ไม่ระบุหมวด</span></div><div class="cat-card-amt">${U.formatMoney(r.total)}</div></div>`).join('')}</div>`
        : '<div class="empty"><div class="empty-icon">🗂️</div><p>ยังไม่มีรายจ่ายในเดือนนี้</p><button class="btn primary" data-act="add">+ บันทึกรายการ</button></div>'}
      ${idle.length ? `<div class="idle-cats"><span class="muted small">หมวดที่ยังไม่มีรายการ</span>${idle.map((c) => `<a class="chip" href="#/categories/${encodeURIComponent(c.id)}">${esc(c.icon)} ${esc(c.name)}</a>`).join('')}</div>` : ''}
      <section class="card mt"><h2>รายรับตามหมวด</h2>${categoryTable(U.byCategory(txs, 'income'), t.income, 'income')}</section>`;
  }

  function overviewCard(t, pt) {
    const st = budgetStatus(t.expense, pt.expense);
    return `<section class="card overview">
      <h2>ภาพรวมเดือนนี้เทียบกับแผน</h2>
      <div class="ov-grid">
        <div><span class="ov-label">รายรับ</span><b>${U.formatMoney(t.income)}</b><span class="ov-sub">แผน ${U.formatMoney(pt.income)}</span></div>
        <div><span class="ov-label">ใช้จ่ายแล้ว</span><b>${U.formatMoney(t.expense)}</b><span class="ov-sub">แผน ${U.formatMoney(pt.expense)}</span></div>
        <div><span class="ov-label">คงเหลือ</span><b class="${moneyCls(t.net)}">${U.formatSigned(t.net)}</b><span class="ov-sub">ตามแผนเหลือเก็บ ${U.formatMoney(pt.free)}</span></div>
      </div>
      ${pt.expense ? `${meter(st, 'รายจ่ายเทียบแผน')}<div class="budget-msg">${st.icon} รายจ่ายรวม${st.msg.startsWith('เกิน') ? '' : 'ตามแผน'} ${st.msg}</div>` : ''}
    </section>`;
  }

  function catCard(c, spent, planned, totalExpense) {
    const amount = spent ? spent.total : 0;
    const count = spent ? spent.count : 0;
    let body;
    if (planned) {
      const st = planStatus(amount, planned);
      body = `${meter(st, c.name)}<div class="cat-card-msg">${st.icon} ${st.msg}</div>`;
    } else {
      const pct = totalExpense ? (amount / totalExpense) * 100 : 0;
      body = `<div class="pct-bar"><span style="width:${pct}%;background:${catColor(c)}"></span></div>
        <div class="cat-card-msg muted">${pct.toFixed(0)}% ของรายจ่าย · ไม่ได้ตั้งงบ</div>`;
    }
    return `<a class="cat-card" href="#/categories/${encodeURIComponent(c.id)}">
      <div class="cat-card-head"><span class="tx-icon" style="--cat:${catColor(c)}">${esc(c.icon)}</span>
        <span class="cat-card-name">${esc(c.name)}</span><span class="muted small">${count} รายการ ›</span></div>
      <div class="cat-card-amt">${U.formatMoney(amount)}${planned ? `<span class="muted"> / ${U.formatMoney(planned.total)}</span>` : ''}</div>
      ${body}
    </a>`;
  }

  /* ---------- One category: every entry with date & time ---------- */

  function renderCategoryDetail(id) {
    const cat = S.getCategory(id);
    if (!cat) {
      view.innerHTML = '<div class="empty"><p>ไม่พบหมวดหมู่นี้</p><a class="btn" href="#/categories">‹ กลับไปสรุปหมวดหมู่</a></div>';
      return;
    }
    const type = catType(cat);
    const inCat = (list) => list.filter((t) => t.categoryId === id);
    const txs = inCat(U.filterByMonth(S.transactions, state.year, state.month));
    const total = U.round2(txs.reduce((a, t) => a + t.amount, 0));
    const prevD = new Date(state.year, state.month - 1, 1);
    const prevTotal = U.round2(inCat(U.filterByMonth(S.transactions, prevD.getFullYear(), prevD.getMonth())).reduce((a, t) => a + t.amount, 0));
    const planned = type === 'expense' ? (U.planByCategory(S.plan).get(id) || null) : null;
    const dim = U.daysInMonth(state.year, state.month);
    const cur = isCurrentMonth();
    const future = new Date(state.year, state.month, 1) > today;
    const elapsed = cur ? today.getDate() : future ? 0 : dim;
    const daysLeft = cur ? dim - today.getDate() + 1 : 0;
    const verb = type === 'income' ? 'ได้รับ' : 'ใช้ไป';
    const st = planned ? planStatus(total, planned) : null;

    let hint = '';
    if (planned && planned.budget && cur && daysLeft > 0) {
      hint = st.left >= 0
        ? `<div class="card hint">💡 เหลือ <b>${U.formatMoney(st.left)}</b> ใช้ได้อีกประมาณ <b>วันละ ${U.formatMoney(st.left / daysLeft)}</b> (อีก ${daysLeft} วันรวมวันนี้)</div>`
        : `<div class="card hint critical">⛔ เกินงบ${esc(cat.name)}แล้ว ${U.formatMoney(-st.left)}</div>`;
    }

    const buckets = U.byTimeOfDay(txs).filter((b) => b.count);
    const days = Array.from({ length: dim }, () => 0);
    for (const t of txs) days[Number(t.date.slice(8, 10)) - 1] += t.amount;

    view.innerHTML = `
      <a class="back-link" href="#/categories">‹ สรุปหมวดหมู่</a>
      <div class="page-head cat-head">
        <h1 class="cat-title"><button type="button" class="tx-icon cat-title-icon" style="--cat:${catColor(cat)}" data-act="pick-icon" data-id="${esc(cat.id)}" aria-label="เปลี่ยนไอคอน ${esc(cat.name)}" title="เปลี่ยนไอคอน">${esc(cat.icon)}</button>${esc(cat.name)}</h1>
        <button class="btn primary" data-act="add-in-cat" data-id="${esc(id)}">+ บันทึก${esc(cat.name)}</button>
      </div>
      ${type === 'expense' ? quickMenusCard(cat) : ''}
      ${monthSwitcher()}
      <div class="stats four">
        ${stat(verb, U.formatMoney(total), type, deltaText(total, prevTotal, type === 'income'))}
        ${planned ? stat('งบเดือนนี้', U.formatMoney(planned.total), '', `<span>${st.icon} ${st.msg}</span>`) : stat('งบเดือนนี้', '—', '', '<a href="#/plan">ตั้งงบหมวดนี้ ›</a>')}
        ${stat('จำนวนรายการ', `${txs.length} ครั้ง`, '', txs.length ? `<span class="muted">เฉลี่ย ${U.formatMoney(total / txs.length)}/ครั้ง</span>` : '')}
        ${stat('เฉลี่ยต่อวัน', elapsed ? U.formatMoney(total / elapsed) : '—', '', elapsed ? `<span class="muted">จาก ${elapsed} วัน</span>` : '')}
      </div>
      ${planned ? `<div class="card budget">${meter(st, cat.name)}<div class="budget-msg">${verb} ${U.formatMoney(total)} จากงบ ${U.formatMoney(planned.total)} · ${st.icon} ${st.msg}</div></div>` : ''}
      ${hint}
      ${!txs.length ? `<div class="empty"><div class="empty-icon">${esc(cat.icon)}</div><p>ยังไม่มีรายการ${esc(cat.name)}ในเดือนนี้</p>
          <button class="btn primary" data-act="add-in-cat" data-id="${esc(id)}">+ บันทึก${esc(cat.name)}</button></div>` : `
      <div class="grid-2">
        <section class="card">
          <h2>ช่วงเวลาที่${type === 'income' ? 'ได้รับ' : 'ใช้จ่าย'}</h2>
          <table class="table">
            <thead><tr><th>ช่วงเวลา</th><th class="num">ครั้ง</th><th class="num">รวม</th><th class="num">เฉลี่ย/ครั้ง</th></tr></thead>
            <tbody>${buckets.map((b) => `<tr><td>${esc(b.label)} <span class="muted small">${esc(b.range)}</span>
                <div class="pct-bar"><span style="width:${total ? (b.total / total) * 100 : 0}%;background:${catColor(cat)}"></span></div></td>
              <td class="num">${b.count}</td><td class="num">${U.formatMoney(b.total)}</td><td class="num">${U.formatMoney(b.total / b.count)}</td></tr>`).join('')}</tbody>
          </table>
        </section>
        <section class="card">
          <h2>รายวัน</h2>
          ${C.bars(days.map((v, i) => ({ label: String(i + 1), values: [U.round2(v)], tip: `วันที่ ${i + 1}\n${verb} ${U.formatMoney(v)}` })),
            [{ label: cat.name, color: catColor(cat) }], { label: `${cat.name}รายวัน`, labelEvery: 5, height: 180, width: Math.min(chartWidth(), 460) })}
        </section>
      </div>
      ${type === 'expense' ? weeksOfMonthCard(cat, txs) : ''}
      <h2 class="section-title">รายการทั้งหมด (${txs.length})</h2>
      <div class="cat-entries">${txGroupsHTML(txs, { showCat: false })}</div>`}`;
  }

  /** Category page: menus as one-tap buttons that record the entry right away (now), with undo. */
  function quickMenusCard(cat) {
    const menus = S.menusOf(cat.id);
    const food = isFoodCat(cat);
    if (!menus.length) {
      if (!food) return ''; // other categories can still add menus from the entry form
      return `<div class="card quick-menus empty-menus no-print"><span class="muted small">${food ? '🍽️ เพิ่มเมนูอาหาร/เครื่องดื่มพร้อมราคา แล้วกดครั้งเดียวก็บันทึกได้เลย' : '⚡ เพิ่มรายการที่จ่ายบ่อยพร้อมราคา แล้วกดครั้งเดียวก็บันทึกได้เลย'}</span>
        <button class="btn btn-sm" data-act="edit-menus" data-id="${esc(cat.id)}">+ เพิ่ม${food ? 'เมนู' : 'รายการ'}</button></div>`;
    }
    return `<section class="card quick-menus no-print">
      <div class="card-head"><h2>${food ? '🍽️ เมนูลัด' : '⚡ รายการลัด'} <span class="muted small">กดเพื่อบันทึกทันที</span></h2>
        <button class="link-btn" data-act="edit-menus" data-id="${esc(cat.id)}">✏️ เพิ่ม/แก้ไข</button></div>
      <div class="menu-chips">${menus.map((m) => `<button class="chip menu-chip big" data-act="quick-menu" data-id="${esc(cat.id)}" data-menu="${esc(m.id)}">+ ${menuChipText(m)}</button>`).join('')}</div>
    </section>`;
  }

  /** Category page: how much went to this category in each Monday–Sunday week of the month. */
  function weeksOfMonthCard(cat, txs) {
    const unit = isFoodCat(cat) ? 'มื้อ' : 'ครั้ง';
    const todayISO = U.toISODate(today);
    const weeks = U.weeksOfMonth(state.year, state.month).filter((w) => w.start <= todayISO).map((w) => {
      const list = txs.filter((x) => x.date >= w.start && x.date <= w.end);
      return { ...w, total: U.round2(list.reduce((a, x) => a + x.amount, 0)), count: list.length };
    });
    const full = weeks.filter((w) => w.days === 7 && w.end < todayISO && w.count);
    const avg = full.length ? full.reduce((a, w) => a + w.total, 0) / full.length : null;
    const day = (iso) => Number(iso.slice(8));
    return `<section class="card">
      <div class="card-head"><h2>รายสัปดาห์</h2>${avg !== null ? `<span class="muted small">เฉลี่ยสัปดาห์ละ <b>${U.formatMoney(avg, { noDecimals: true })}</b> <span class="small">(สัปดาห์เต็ม)</span></span>` : ''}</div>
      <div class="table-wrap"><table class="table month-table">
        <thead><tr><th>สัปดาห์ (จ.–อา.)</th><th class="num">${unit}</th><th class="num">รวม</th><th class="num">เฉลี่ย/${unit}</th></tr></thead>
        <tbody>${weeks.map((w) => `<tr class="link${w.count ? '' : ' dim'}${todayISO >= w.start && todayISO <= w.end ? ' current' : ''}" data-act="goto-week" data-key="${U.weekStart(w.start)}" data-cat="${esc(cat.id)}" tabindex="0">
          <td class="nowrap">${day(w.start)}–${day(w.end)} ${esc(U.monthShort(state.month))}${w.days < 7 ? `<span class="muted small cell-sub">${w.days} วันในเดือนนี้</span>` : ''}</td>
          <td class="num">${w.count || '–'}</td><td class="num">${w.count ? U.formatMoney(w.total, { noDecimals: w.total % 1 === 0 }) : '–'}</td>
          <td class="num">${w.count ? U.formatMoney(w.total / w.count, { noDecimals: true }) : '–'}</td></tr>`).join('')}</tbody>
      </table></div>
      <p class="muted small">แตะแถวเพื่อดูสรุปรายสัปดาห์</p>
    </section>`;
  }

  /* ---------- Monthly plan editor ---------- */

  const PLAN_KINDS = [
    { kind: 'income', title: '💼 รายรับประจำ', desc: 'เช่น เงินเดือน · ทุกเดือนกด “ได้รับแล้ว” ในหน้ารายการเพื่อบันทึก', type: 'income' },
    { kind: 'fixed', title: '🏠 ค่าใช้จ่ายคงที่', desc: 'จ่ายเท่าเดิมทุกเดือน เช่น ค่าห้อง ค่าเน็ต · กด “จ่ายแล้ว” เดือนละครั้ง', type: 'expense' },
    { kind: 'budget', title: '🍜 งบรายหมวด', desc: 'ใช้ทีละรายการ เช่น ค่ากิน ค่าบันเทิง · บันทึกทุกมื้อ/ทุกครั้ง แล้วดูว่าเหลือเท่าไหร่', type: 'expense' },
  ];

  function defaultPlanDraft() {
    const pick = [['income', 'salary', 'เงินเดือน'], ['fixed', 'home', 'ค่าห้อง'], ['fixed', 'bills', 'ค่าน้ำ/ไฟ/เน็ต'],
      ['budget', 'food', ''], ['budget', 'transport', ''], ['budget', 'fun', '']];
    return pick.filter(([, c]) => S.getCategory(c)).map(([kind, categoryId, label]) => ({ id: U.uid(), kind, categoryId, amount: '', label }));
  }

  function renderPlan() {
    if (!planDraft) planDraft = S.plan.length ? S.plan.map((i) => ({ ...i })) : defaultPlanDraft();
    view.innerHTML = `
      ${dbNotice()}
      <a class="back-link" href="#/categories">‹ สรุปหมวดหมู่</a>
      <h1 class="page-title">แผนรายเดือน</h1>
      <p class="muted lead">กรอกครั้งเดียว ใช้ได้ทุกเดือน แก้ไขได้ตลอด ช่องที่เว้นว่างจะไม่ถูกบันทึก</p>
      <form id="planForm" novalidate>
        ${PLAN_KINDS.map((k) => `<section class="card plan-section">
          <h2>${k.title}</h2><p class="muted small">${k.desc}</p>
          <div class="plan-rows">${planDraft.map((row, idx) => (row.kind === k.kind ? planRowHTML(row, idx, k.type) : '')).join('')}</div>
          <button type="button" class="btn btn-sm ghost" data-act="plan-add-row" data-kind="${k.kind}">+ เพิ่ม</button>
        </section>`).join('')}
        <section class="card plan-summary" id="planSummary"></section>
        <p id="planErr" class="error" role="alert"></p>
        <div class="plan-actions"><a class="btn ghost" href="#/categories">ยกเลิก</a><button class="btn primary" type="submit">บันทึกแผน</button></div>
      </form>`;
    paintPlanSummary();
    const f = $('#planForm');
    f.addEventListener('input', (e) => {
      const rowEl = e.target.closest('.plan-row');
      if (!rowEl) return;
      const row = planDraft[Number(rowEl.dataset.idx)];
      if (e.target.name === 'amount') row.amount = e.target.value;
      if (e.target.name === 'label') row.label = e.target.value;
      if (e.target.name === 'cat') { row.categoryId = e.target.value; rowEl.querySelector('[name=label]').placeholder = catName(row.categoryId); }
      rowEl.classList.remove('invalid');
      paintPlanSummary();
    });
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      let bad = null;
      const items = [];
      planDraft.forEach((row, idx) => {
        const raw = String(row.amount).trim();
        if (!raw) return;
        const amount = U.parseAmount(raw);
        if (!amount) { bad = bad === null ? idx : bad; f.querySelector(`.plan-row[data-idx="${idx}"]`).classList.add('invalid'); return; }
        items.push({ id: row.id, kind: row.kind, categoryId: row.categoryId, amount, label: (row.label || '').trim() });
      });
      if (bad !== null) { $('#planErr').textContent = 'กรุณากรอกจำนวนเงินเป็นตัวเลขที่มากกว่า 0'; f.querySelector(`.plan-row[data-idx="${bad}"] [name=amount]`).focus(); return; }
      S.setPlan(items);
      planDraft = null;
      toast(items.length ? 'บันทึกแผนรายเดือนแล้ว' : 'ล้างแผนรายเดือนแล้ว');
      location.hash = '#/categories';
    });
  }

  function planRowHTML(row, idx, type) {
    return `<div class="plan-row" data-idx="${idx}">
      <select name="cat" aria-label="หมวดหมู่">${S.categories[type].map((c) => `<option value="${esc(c.id)}"${c.id === row.categoryId ? ' selected' : ''}>${esc(c.icon)} ${esc(c.name)}</option>`).join('')}</select>
      <input name="label" value="${esc(row.label || '')}" placeholder="${esc(catName(row.categoryId))}" maxlength="40" aria-label="ชื่อที่แสดง (ไม่บังคับ)">
      <label class="plan-amount"><span>฿</span><input name="amount" inputmode="decimal" value="${esc(row.amount)}" placeholder="0" aria-label="จำนวนเงินต่อเดือน"></label>
      <button type="button" class="icon-btn danger-text" data-act="plan-del-row" data-idx="${idx}" aria-label="ลบแถวนี้">✕</button>
    </div>`;
  }

  function paintPlanSummary() {
    const box = $('#planSummary');
    if (!box) return;
    const items = planDraft.map((r) => ({ kind: r.kind, amount: U.parseAmount(r.amount) || 0 }));
    const pt = U.planTotals(items);
    const share = (v) => (pt.income ? Math.max(0, (v / pt.income) * 100) : 0);
    box.innerHTML = `<h2>สรุปแผน</h2>
      <div class="plan-math">
        <div><span>รายรับประจำ</span><b>${U.formatMoney(pt.income)}</b></div>
        <div><span><i class="key" style="background:var(--s1)"></i>− ค่าใช้จ่ายคงที่</span><b>${U.formatMoney(pt.fixed)}</b></div>
        <div><span><i class="key" style="background:var(--s2)"></i>− งบรายหมวด</span><b>${U.formatMoney(pt.budget)}</b></div>
        <div class="plan-total"><span><i class="key" style="background:var(--s3)"></i>= เหลือเก็บ/ใช้อิสระ</span><b class="${moneyCls(pt.free)}">${U.formatSigned(pt.free)}</b></div>
      </div>
      ${pt.income ? `<div class="plan-bar" role="img" aria-label="สัดส่วนจากรายรับ">
          <span style="width:${share(pt.fixed)}%;background:var(--s1)"></span><span style="width:${share(pt.budget)}%;background:var(--s2)"></span><span style="width:${share(pt.free)}%;background:var(--s3)"></span></div>
        <p class="small ${pt.free < 0 ? 'neg' : 'muted'}">${pt.free < 0 ? `⛔ แผนรายจ่ายเกินรายรับ ${U.formatMoney(-pt.free)}` : `เหลือเก็บ ${(share(pt.free)).toFixed(0)}% ของรายรับ`}</p>` : '<p class="small muted">กรอกรายรับประจำเพื่อดูว่าจะเหลือเก็บเท่าไหร่</p>'}`;
  }

  /* ---------- Monthly summary ---------- */

  function categoryTable(rows, total, type) {
    if (!rows.length) return '<p class="muted pad">ไม่มีข้อมูล</p>';
    return `<table class="table cat-table">
      <thead><tr><th>หมวดหมู่</th><th class="num">จำนวนเงิน</th><th class="num">สัดส่วน</th></tr></thead>
      <tbody>${rows.map((r) => {
        const cat = S.getCategory(r.categoryId);
        const pct = total ? (r.total / total) * 100 : 0;
        return `<tr>
          <td><span class="swatch" style="background:${catColor(cat)}"></span>${esc(catIcon(r.categoryId))} ${esc(catName(r.categoryId))} <span class="muted small">(${r.count})</span>
            <div class="pct-bar"><span style="width:${pct}%;background:${catColor(cat)}"></span></div></td>
          <td class="num">${U.formatMoney(r.total)}</td>
          <td class="num">${pct.toFixed(1)}%</td></tr>`;
      }).join('')}</tbody>
      <tfoot><tr><td>รวม${type === 'income' ? 'รายรับ' : 'รายจ่าย'}</td><td class="num">${U.formatMoney(total)}</td><td class="num">100%</td></tr></tfoot>
    </table>`;
  }

  /** Donut segments in category order (color = entity); categories past slot 8 fold into "อื่นๆ". */
  function donutSegments(rows, type, total) {
    const byId = new Map(rows.map((r) => [r.categoryId, r.total]));
    const segs = [];
    let other = 0;
    for (const cat of S.categories[type]) {
      const v = byId.get(cat.id) || 0;
      byId.delete(cat.id);
      if (!v) continue;
      if (catColor(cat) === 'var(--s-other)') { other += v; continue; }
      segs.push({ label: cat.name, value: v, color: catColor(cat), tip: `${cat.icon} ${cat.name}\n${U.formatMoney(v)} (${((v / total) * 100).toFixed(1)}%)` });
    }
    for (const v of byId.values()) other += v; // deleted / unknown categories
    if (other) segs.push({ label: 'อื่นๆ', value: other, color: 'var(--s-other)', tip: `อื่นๆ\n${U.formatMoney(other)} (${((other / total) * 100).toFixed(1)}%)` });
    return segs;
  }

  function renderSummary() {
    const { year, month } = state;
    const txs = U.filterByMonth(S.transactions, year, month);
    const t = U.totals(txs);
    const prevD = new Date(year, month - 1, 1);
    const p = U.totals(U.filterByMonth(S.transactions, prevD.getFullYear(), prevD.getMonth()));
    const savingRate = t.income > 0 ? (t.net / t.income) * 100 : null;
    const exp = U.byCategory(txs, 'expense');
    const inc = U.byCategory(txs, 'income');

    const days = U.byDay(S.transactions, year, month);
    const elapsed = isCurrentMonth() ? today.getDate() : days.length;
    const avgDay = elapsed ? t.expense / elapsed : 0;
    const maxDayIdx = days.reduce((best, d, i) => (d.expense > days[best].expense ? i : best), 0);
    const top = txs.filter((x) => x.type === 'expense').sort((a, b) => b.amount - a.amount).slice(0, 5);

    view.innerHTML = `
      ${summaryTabs('summary')}
      <div class="page-head">${monthSwitcher()}<button class="btn ghost no-print" data-act="print">🖨️ พิมพ์/บันทึก PDF</button></div>
      <p class="print-only print-title">สรุปรายรับรายจ่าย ${esc(U.monthLabel(year, month))}</p>
      <div class="stats four">
        ${stat('รายรับ', U.formatMoney(t.income), 'income', deltaText(t.income, p.income, true))}
        ${stat('รายจ่าย', U.formatMoney(t.expense), 'expense', deltaText(t.expense, p.expense, false))}
        ${stat('คงเหลือ', `<span class="${moneyCls(t.net)}">${U.formatSigned(t.net)}</span>`, 'net', `<span class="muted">เดือนก่อน ${U.formatSigned(p.net)}</span>`)}
        ${stat('อัตราการออม', savingRate === null ? '—' : `<span class="${moneyCls(savingRate)}">${savingRate.toFixed(0)}%</span>`, '', '<span class="muted">ของรายรับที่เหลือเก็บ</span>')}
      </div>
      ${!txs.length ? '<div class="empty"><div class="empty-icon">📊</div><p>ยังไม่มีข้อมูลในเดือนนี้</p><button class="btn primary" data-act="add">+ บันทึกรายการ</button></div>' : `
      <div class="grid-2">
        <section class="card">
          <h2>รายจ่ายตามหมวดหมู่</h2>
          ${exp.length ? `<div class="donut-wrap">${C.donut(donutSegments(exp, 'expense', t.expense), { label: 'สัดส่วนรายจ่ายตามหมวดหมู่', centerTop: U.formatMoney(t.expense, { noDecimals: true }), centerBottom: 'รายจ่ายรวม' })}</div>` : ''}
          ${categoryTable(exp, t.expense, 'expense')}
        </section>
        <section class="card">
          <h2>รายรับตามหมวดหมู่</h2>
          ${categoryTable(inc, t.income, 'income')}
          <h2 class="mt">5 รายจ่ายสูงสุด</h2>
          ${top.length ? `<ol class="top-list">${top.map((x) => `<li><button class="tx compact" data-act="edit-tx" data-id="${esc(x.id)}">
            <span>${esc(catIcon(x.categoryId))}</span><span class="tx-main"><span class="tx-cat">${esc(x.note || catName(x.categoryId))}</span><span class="tx-note">${esc(U.dayLabel(x.date))} · ${esc(catName(x.categoryId))}</span></span>
            <span class="tx-amt">${U.formatMoney(x.amount)}</span></button></li>`).join('')}</ol>` : '<p class="muted pad">ไม่มีข้อมูล</p>'}
        </section>
      </div>
      <section class="card">
        <div class="card-head"><h2>รายจ่ายรายวัน</h2>
          <div class="mini-stats"><span>เฉลี่ย <b>${U.formatMoney(avgDay)}</b>/วัน</span>${days[maxDayIdx].expense ? `<span>สูงสุดวันที่ <b>${maxDayIdx + 1}</b> (${U.formatMoney(days[maxDayIdx].expense)})</span>` : ''}</div>
        </div>
        ${C.bars(days.map((d, i) => ({ label: String(i + 1), values: [d.expense], tip: `วันที่ ${i + 1}\nรายจ่าย ${U.formatMoney(d.expense)}${d.income ? `\nรายรับ ${U.formatMoney(d.income)}` : ''}` })),
          [{ label: 'รายจ่าย', color: 'var(--c-expense)' }], { label: 'รายจ่ายรายวัน', labelEvery: 5, height: 200, width: chartWidth() })}
      </section>`}`;
  }

  /* ---------- Weekly summary (Monday–Sunday), with a focus on food ---------- */

  const FOOD_RE = /กิน|อาหาร|ข้าว|มื้อ|food/i;
  function isFoodCat(cat) { return !!cat && (cat.id === 'food' || FOOD_RE.test(cat.name)); }

  /** The expense category the week page looks into: the one picked, else food. */
  function weekFocusCat() {
    const list = S.categories.expense;
    return list.find((c) => c.id === state.weekCat) || list.find((c) => c.id === 'food') || list.find(isFoodCat) || list[0];
  }

  /** Monthly plan budget for a category, spread over 7 days of the month the week mostly falls in. */
  function weeklyBudget(catId, startISO) {
    const planned = U.planByCategory(S.plan).get(catId);
    if (!planned || !planned.total) return null;
    const mid = U.parseISODate(U.addDays(startISO, 3));
    return { week: U.round2((planned.total * 7) / U.daysInMonth(mid.getFullYear(), mid.getMonth())), month: planned.total };
  }

  function shiftWeek(n) { state.week = U.addDays(state.week, 7 * n); render(); }

  function renderWeek() {
    const start = state.week, end = U.addDays(start, 6);
    const todayISO = U.toISODate(today);
    const isNow = start === U.weekStart(todayISO);
    const future = start > todayISO;
    const elapsed = isNow ? (today.getDay() + 6) % 7 + 1 : future ? 0 : 7;
    const txs = U.filterByRange(S.transactions, start, end);
    const t = U.totals(txs);
    const prevStart = U.addDays(start, -7);
    // A week in progress is compared with the same days of last week (Mon–today vs Mon–same weekday).
    const prevTxs = U.filterByRange(S.transactions, prevStart, U.addDays(prevStart, (isNow ? elapsed : 7) - 1));
    const p = U.totals(prevTxs);
    const period = isNow ? 'ช่วงเดียวกันสัปดาห์ก่อน' : 'สัปดาห์ก่อน';

    const cat = weekFocusCat();
    const food = isFoodCat(cat);
    const unit = food ? 'มื้อ' : 'ครั้ง';
    const label = cat ? cat.name : 'หมวดนี้';
    const inCat = (list) => list.filter((x) => x.type === 'expense' && cat && x.categoryId === cat.id);
    const catTxs = inCat(txs);
    const catTotal = U.round2(catTxs.reduce((a, x) => a + x.amount, 0));
    const prevCatTotal = U.round2(inCat(prevTxs).reduce((a, x) => a + x.amount, 0));
    const hist = U.weekSeries(S.transactions, start, 8, (x) => cat && x.categoryId === cat.id);
    const histDone = hist.filter((w) => w.count && w.start !== U.weekStart(todayISO));
    const avgWeek = histDone.length ? histDone.reduce((a, w) => a + w.total, 0) / histDone.length : null;
    const days = U.byWeekDays(catTxs, start);
    const buckets = U.byTimeOfDay(catTxs).filter((b) => b.count);
    const budget = cat ? weeklyBudget(cat.id, start) : null;
    const st = budget ? planStatus(catTotal, { total: budget.week, budget: budget.week }) : null;
    const exp = U.byCategory(txs, 'expense');
    const color = catColor(cat);
    const dayName = (iso) => U.WEEKDAYS[U.parseISODate(iso).getDay()];

    let hint = '';
    if (budget && isNow && 7 - elapsed + 1 > 0) {
      const left = 7 - elapsed + 1;
      hint = st.left >= 0
        ? `<p class="budget-msg">💡 เหลือ <b>${U.formatMoney(st.left)}</b> ใช้ได้อีกประมาณ <b>วันละ ${U.formatMoney(st.left / left)}</b> (อีก ${left} วันรวมวันนี้)</p>`
        : `<p class="budget-msg">⛔ เกินงบ${esc(label)}สัปดาห์นี้แล้ว ${U.formatMoney(-st.left)}</p>`;
    }

    view.innerHTML = `
      ${summaryTabs('week')}
      <div class="page-head">
        <div class="switcher">
          <button class="icon-btn" data-act="prev-week" aria-label="สัปดาห์ก่อน">‹</button>
          <h1>${esc(U.weekLabel(start))}<span class="h1-sub">จันทร์–อาทิตย์</span></h1>
          <button class="icon-btn" data-act="next-week" aria-label="สัปดาห์ถัดไป">›</button>
          ${isNow ? '' : '<button class="chip" data-act="this-week">สัปดาห์นี้</button>'}
        </div>
        <button class="btn ghost no-print" data-act="print">🖨️ พิมพ์/บันทึก PDF</button>
      </div>
      <p class="print-only print-title">สรุปรายสัปดาห์ ${esc(U.weekLabel(start))}</p>
      <div class="stats four">
        ${stat(`${esc(cat ? cat.icon : '')} ${esc(label)}สัปดาห์นี้`, U.formatMoney(catTotal), 'expense', deltaText(catTotal, prevCatTotal, false, period))}
        ${stat(`จำนวน${unit}`, `${catTxs.length} ${unit}`, '', catTxs.length ? `<span class="muted">เฉลี่ย ${U.formatMoney(catTotal / catTxs.length)}/${unit}</span>` : '')}
        ${stat(`${esc(label)}เฉลี่ย/วัน`, elapsed ? U.formatMoney(catTotal / elapsed) : '—', '', avgWeek === null ? (elapsed ? `<span class="muted">จาก ${elapsed} วัน</span>` : '') : `<span class="muted">ปกติสัปดาห์ละ ${U.formatMoney(avgWeek, { noDecimals: true })}</span>`)}
        ${stat('รายจ่ายทั้งหมดสัปดาห์นี้', U.formatMoney(t.expense), '', deltaText(t.expense, p.expense, false, period))}
      </div>
      ${isNow ? `<p class="muted small span-note">ℹ️ สัปดาห์นี้ยังไม่จบ จึงเทียบ จ.–${esc(dayName(todayISO))} กับช่วงเดียวกันของสัปดาห์ก่อน</p>` : ''}
      <section class="card week-focus">
        <div class="card-head"><h2>${esc(cat ? cat.icon : '')} ${esc(label)}รายวัน</h2>
          <a class="small" href="#/categories/${encodeURIComponent(cat ? cat.id : '')}">ดูทั้งเดือน ›</a></div>
        ${S.categories.expense.length > 1 ? `<div class="week-cats no-print" role="group" aria-label="เลือกหมวดที่จะดู">${S.categories.expense.map((c) =>
          `<button class="chip" data-act="week-cat" data-id="${esc(c.id)}" aria-pressed="${c === cat}">${esc(c.icon)} ${esc(c.name)}</button>`).join('')}</div>` : ''}
        ${budget ? `${meter(st, `${label}สัปดาห์นี้`)}<div class="budget-msg">${st.icon} ใช้ไป ${U.formatMoney(catTotal)} จากงบประมาณสัปดาห์ละ ${U.formatMoney(budget.week)} <span class="muted small">(งบเดือน ${U.formatMoney(budget.month, { noDecimals: true })})</span>${hint ? '' : ` · ${st.msg}`}</div>${hint}` : ''}
        ${!catTxs.length ? `<div class="empty small-empty"><p>ยังไม่มีรายการ${esc(label)}ในสัปดาห์นี้</p>${cat ? `<button class="btn primary" data-act="add-in-cat" data-id="${esc(cat.id)}">+ บันทึก${esc(label)}</button>` : ''}</div>` : `
        <div class="grid-2 flat">
          <div>${C.bars(days.map((d) => ({ label: dayName(d.date), values: [d.total], tip: `${U.dayLabel(d.date)}\n${d.count} ${unit} · ${U.formatMoney(d.total)}` })),
            [{ label, color }], { label: `${label}รายวันของสัปดาห์`, height: 190, width: Math.min(chartWidth(), 460) })}</div>
          <table class="table">
            <thead><tr><th>${food ? 'มื้อ' : 'ช่วงเวลา'}</th><th class="num">${unit}</th><th class="num">รวม</th><th class="num">เฉลี่ย/${unit}</th></tr></thead>
            <tbody>${buckets.map((b) => `<tr><td>${esc(food && b.meal ? b.meal : b.label)} <span class="muted small">${esc(b.range)}</span>
                <div class="pct-bar"><span style="width:${catTotal ? (b.total / catTotal) * 100 : 0}%;background:${color}"></span></div></td>
              <td class="num">${b.count}</td><td class="num">${U.formatMoney(b.total, { noDecimals: b.total % 1 === 0 })}</td><td class="num">${U.formatMoney(b.total / b.count, { noDecimals: true })}</td></tr>`).join('')}</tbody>
            <tfoot><tr><td>รวม</td><td class="num">${catTxs.length}</td><td class="num">${U.formatMoney(catTotal, { noDecimals: catTotal % 1 === 0 })}</td><td class="num">${U.formatMoney(catTotal / catTxs.length, { noDecimals: true })}</td></tr></tfoot>
          </table>
        </div>`}
      </section>
      <section class="card">
        <div class="card-head"><h2>${esc(label)}ย้อนหลัง 8 สัปดาห์</h2>${avgWeek !== null ? `<span class="muted small">เฉลี่ยสัปดาห์ละ <b>${U.formatMoney(avgWeek, { noDecimals: true })}</b></span>` : ''}</div>
        ${C.bars(hist.map((w) => ({ label: `${Number(w.start.slice(8))}/${Number(w.start.slice(5, 7))}`, values: [w.total], key: 'w:' + w.start,
          tip: `${U.weekLabel(w.start)}\n${label} ${U.formatMoney(w.total)}\n${w.count} ${unit}\n(แตะเพื่อดูสัปดาห์นี้)` })),
          [{ label, color }], { label: `${label}ต่อสัปดาห์ ย้อนหลัง 8 สัปดาห์`, height: 190, width: chartWidth(), labelEvery: chartWidth() < 480 ? 2 : 1 })}
        <div class="table-wrap"><table class="table month-table">
          <thead><tr><th>สัปดาห์</th><th class="num">รวม</th><th class="num">${unit}</th><th class="num">เฉลี่ย/${unit}</th><th class="num">เทียบสัปดาห์ก่อน</th></tr></thead>
          <tbody>${hist.map((w, i) => `<tr class="link${w.start === start ? ' current' : ''}${w.count ? '' : ' dim'}" data-act="goto-week" data-key="${w.start}" tabindex="0">
            <td class="nowrap">${esc(U.weekLabel(w.start, true))}${w.start === U.weekStart(todayISO) ? '<span class="muted small cell-sub">ยังไม่จบ</span>' : ''}</td>
            <td class="num">${w.count ? U.formatMoney(w.total, { noDecimals: true }) : '–'}</td>
            <td class="num">${w.count || '–'}</td>
            <td class="num">${w.count ? U.formatMoney(w.total / w.count, { noDecimals: true }) : '–'}</td>
            <td class="num">${i && (w.count || hist[i - 1].count) ? changeCell(w.total, hist[i - 1].total, false) : '<span class="muted">–</span>'}</td></tr>`).reverse().join('')}</tbody>
        </table></div>
      </section>
      <section class="card">
        <h2>รายจ่ายสัปดาห์นี้ตามหมวดหมู่</h2>
        ${categoryTable(exp, t.expense, 'expense')}
      </section>
      ${catTxs.length ? `<h2 class="section-title">${food ? 'มื้ออาหาร' : 'รายการ' + esc(label)}สัปดาห์นี้ (${catTxs.length})</h2>
      <div class="cat-entries">${txGroupsHTML(catTxs, { showCat: false })}</div>` : ''}`;
  }

  /* ---------- Yearly summary ---------- */

  function renderYear() {
    const y = state.yearView;
    const months = U.byMonth(S.transactions, y);
    const t = U.totals(U.filterByYear(S.transactions, y));
    const active = months.filter((m) => m.count).length;
    const exp = U.byCategory(U.filterByYear(S.transactions, y), 'expense');
    const best = months.filter((m) => m.count).sort((a, b) => b.net - a.net)[0];

    view.innerHTML = `
      ${summaryTabs('year')}
      <div class="page-head">
        <div class="switcher">
          <button class="icon-btn" data-act="prev-year" aria-label="ปีก่อน">‹</button>
          <h1>ปี ${esc(U.yearLabel(y))}</h1>
          <button class="icon-btn" data-act="next-year" aria-label="ปีถัดไป">›</button>
        </div>
        <button class="btn ghost no-print" data-act="print">🖨️ พิมพ์/บันทึก PDF</button>
      </div>
      <p class="print-only print-title">สรุปรายรับรายจ่ายประจำปี ${esc(U.yearLabel(y))}</p>
      <div class="stats four">
        ${stat('รายรับทั้งปี', U.formatMoney(t.income), 'income')}
        ${stat('รายจ่ายทั้งปี', U.formatMoney(t.expense), 'expense')}
        ${stat('คงเหลือ', `<span class="${moneyCls(t.net)}">${U.formatSigned(t.net)}</span>`, 'net')}
        ${stat('รายจ่ายเฉลี่ย/เดือน', active ? U.formatMoney(t.expense / active) : '—', '', best ? `<span class="muted">เดือนที่เก็บได้มากสุด: ${esc(U.monthShort(best.month))}</span>` : '')}
      </div>
      <section class="card">
        <div class="card-head"><h2>รายรับ vs รายจ่าย รายเดือน</h2>${incomeExpenseLegend()}</div>
        ${C.bars(months.map((m) => ({ label: U.monthShort(m.month), values: [m.income, m.expense], key: String(m.month),
          tip: `${U.monthLabel(y, m.month)}\nรายรับ ${U.formatMoney(m.income)}\nรายจ่าย ${U.formatMoney(m.expense)}\nคงเหลือ ${U.formatSigned(m.net)}\n(แตะเพื่อดูสรุปเดือน)` })),
          [{ label: 'รายรับ', color: 'var(--c-income)' }, { label: 'รายจ่าย', color: 'var(--c-expense)' }], { label: 'รายรับและรายจ่ายรายเดือน', width: chartWidth(), labelEvery: chartWidth() < 480 ? 2 : 1 })}
      </section>
      <div class="grid-2">
        <section class="card">
          <h2>ตารางสรุปรายเดือน</h2>
          <div class="table-wrap"><table class="table month-table">
            <thead><tr><th>เดือน</th><th class="num">รายรับ</th><th class="num">รายจ่าย</th><th class="num">คงเหลือ</th></tr></thead>
            <tbody>${months.map((m) => `<tr class="${m.count ? 'link' : 'dim'}" ${m.count ? `data-act="goto-month" data-key="${m.month}" tabindex="0"` : ''}>
              <td>${esc(U.monthShort(m.month))}</td><td class="num">${m.income ? U.formatMoney(m.income, { noDecimals: true }) : '–'}</td>
              <td class="num">${m.expense ? U.formatMoney(m.expense, { noDecimals: true }) : '–'}</td><td class="num ${moneyCls(m.net)}">${m.count ? U.formatSigned(m.net, { noDecimals: true }) : '–'}</td></tr>`).join('')}</tbody>
            <tfoot><tr><td>รวม</td><td class="num">${U.formatMoney(t.income, { noDecimals: true })}</td><td class="num">${U.formatMoney(t.expense, { noDecimals: true })}</td><td class="num ${moneyCls(t.net)}">${U.formatSigned(t.net, { noDecimals: true })}</td></tr></tfoot>
          </table></div>
        </section>
        <section class="card">
          <h2>รายจ่ายตามหมวดหมู่ทั้งปี</h2>
          ${categoryTable(exp, t.expense, 'expense')}
        </section>
      </div>
      <section class="card">
        <h2>สรุปรายไตรมาส</h2>
        ${quarterTable(y, -1)}
      </section>`;
  }

  /** The 4 quarters of a year; rows open that quarter. */
  function quarterTable(year, currentQ) {
    const qs = U.byQuarter(S.transactions, year);
    return `<div class="table-wrap"><table class="table month-table">
      <thead><tr><th>ไตรมาส</th><th class="num">รายรับ</th><th class="num">รายจ่าย</th><th class="num">คงเหลือ</th><th class="num">ออมได้</th></tr></thead>
      <tbody>${qs.map((q) => `<tr class="${q.count ? 'link' : 'dim'}${q.quarter === currentQ ? ' current' : ''}" ${q.count ? `data-act="goto-quarter" data-year="${year}" data-key="${q.quarter}" tabindex="0"` : ''}>
        <td>Q${q.quarter + 1} <span class="muted small">${esc(U.quarterMonths(q.quarter))}</span></td>
        <td class="num">${q.income ? U.formatMoney(q.income, { noDecimals: true }) : '–'}</td>
        <td class="num">${q.expense ? U.formatMoney(q.expense, { noDecimals: true }) : '–'}</td>
        <td class="num ${moneyCls(q.net)}">${q.count ? U.formatSigned(q.net, { noDecimals: true }) : '–'}</td>
        <td class="num">${q.count ? rateText(savingRateOf(q)) : '–'}</td></tr>`).join('')}</tbody>
    </table></div>`;
  }

  /* ---------- Quarterly summary ---------- */

  function renderQuarter() {
    const year = state.year, q = U.quarterOf(state.month);
    const txs = U.filterByQuarter(S.transactions, year, q);
    const t = U.totals(txs);
    const pq = U.shiftQuarter(year, q, -1);
    const isNow = year === today.getFullYear() && q === U.quarterOf(today.getMonth());
    // A quarter in progress is compared with the same span of the previous one (e.g. 1 Oct–17 Nov vs 1 Jul–17 Aug).
    const mIn = today.getMonth() % 3, dayNow = today.getDate();
    const fair = (list) => (isNow ? U.cutQuarter(list, mIn, dayNow) : list);
    const prevTxs = fair(U.filterByQuarter(S.transactions, pq.year, pq.q));
    const p = U.totals(prevTxs);
    const period = isNow ? 'ช่วงเดียวกันของไตรมาสก่อน' : 'ไตรมาสก่อน';
    const spanNote = isNow ? `เทียบช่วงเดียวกัน: 1 ${U.monthShort(q * 3)}–${dayNow} ${U.monthShort(q * 3 + mIn)} กับ 1 ${U.monthShort(pq.q * 3)}–${dayNow} ${U.monthShort(pq.q * 3 + mIn)} เพราะไตรมาสนี้ยังไม่จบ` : '';
    const months = U.byMonth(S.transactions, year).slice(q * 3, q * 3 + 3);
    const active = months.filter((m) => m.count).length;
    const exp = U.byCategory(txs, 'expense');
    const prevExp = new Map(U.byCategory(prevTxs, 'expense').map((r) => [r.categoryId, r.total]));
    const best = months.filter((m) => m.count).sort((a, b) => b.net - a.net)[0];

    view.innerHTML = `
      ${summaryTabs('quarter')}
      <div class="page-head">
        <div class="switcher">
          <button class="icon-btn" data-act="prev-quarter" aria-label="ไตรมาสก่อน">‹</button>
          <h1>${esc(U.quarterLabel(year, q))}<span class="h1-sub">${esc(U.quarterMonths(q))}</span></h1>
          <button class="icon-btn" data-act="next-quarter" aria-label="ไตรมาสถัดไป">›</button>
          ${isNow ? '' : '<button class="chip" data-act="this-quarter">ไตรมาสนี้</button>'}
        </div>
        <button class="btn ghost no-print" data-act="print">🖨️ พิมพ์/บันทึก PDF</button>
      </div>
      <p class="print-only print-title">สรุปรายรับรายจ่าย ${esc(U.quarterLabel(year, q))} (${esc(U.quarterMonths(q))})</p>
      <div class="stats four">
        ${stat('รายรับ', U.formatMoney(t.income), 'income', deltaText(t.income, p.income, true, period))}
        ${stat('รายจ่าย', U.formatMoney(t.expense), 'expense', deltaText(t.expense, p.expense, false, period))}
        ${stat('คงเหลือ', `<span class="${moneyCls(t.net)}">${U.formatSigned(t.net)}</span>`, 'net', `<span class="muted">${period} ${U.formatSigned(p.net)}</span>`)}
        ${stat('อัตราการออม', rateText(savingRateOf(t)), '', `<span class="muted">${period} ${savingRateOf(p) === null ? '—' : savingRateOf(p).toFixed(0) + '%'}</span>`)}
      </div>
      ${spanNote ? `<p class="muted small span-note">ℹ️ ${esc(spanNote)}</p>` : ''}
      ${!txs.length ? '<div class="empty"><div class="empty-icon">🗓️</div><p>ยังไม่มีข้อมูลในไตรมาสนี้</p></div>' : `
      <section class="card">
        <div class="card-head"><h2>3 เดือนในไตรมาส</h2>${incomeExpenseLegend()}</div>
        <div class="mini-stats"><span>รายจ่ายเฉลี่ย <b>${U.formatMoney(active ? t.expense / active : 0)}</b>/เดือน</span>${best ? `<span>เดือนที่เก็บได้มากสุด <b>${esc(U.monthShort(best.month))}</b> (${U.formatSigned(best.net, { noDecimals: true })})</span>` : ''}</div>
        ${C.bars(months.map((m) => ({ label: U.monthShort(m.month), values: [m.income, m.expense], key: `${year}-${m.month}`,
          tip: `${U.monthLabel(year, m.month)}\nรายรับ ${U.formatMoney(m.income)}\nรายจ่าย ${U.formatMoney(m.expense)}\nคงเหลือ ${U.formatSigned(m.net)}\n(แตะเพื่อดูสรุปเดือน)` })),
          [{ label: 'รายรับ', color: 'var(--c-income)' }, { label: 'รายจ่าย', color: 'var(--c-expense)' }], { label: 'รายรับและรายจ่ายของแต่ละเดือนในไตรมาส', width: chartWidth(), height: 200 })}
        <div class="table-wrap"><table class="table month-table">
          <thead><tr><th>เดือน</th><th class="num">รายรับ</th><th class="num">รายจ่าย</th><th class="num">คงเหลือ</th><th class="num">ออมได้</th></tr></thead>
          <tbody>${months.map((m) => `<tr class="${m.count ? 'link' : 'dim'}" ${m.count ? `data-act="goto-month" data-year="${year}" data-key="${m.month}" tabindex="0"` : ''}>
            <td>${esc(U.monthShort(m.month))}</td><td class="num">${m.income ? U.formatMoney(m.income, { noDecimals: true }) : '–'}</td>
            <td class="num">${m.expense ? U.formatMoney(m.expense, { noDecimals: true }) : '–'}</td><td class="num ${moneyCls(m.net)}">${m.count ? U.formatSigned(m.net, { noDecimals: true }) : '–'}</td>
            <td class="num">${m.count ? rateText(savingRateOf(m)) : '–'}</td></tr>`).join('')}</tbody>
          <tfoot><tr><td>รวม</td><td class="num">${U.formatMoney(t.income, { noDecimals: true })}</td><td class="num">${U.formatMoney(t.expense, { noDecimals: true })}</td><td class="num ${moneyCls(t.net)}">${U.formatSigned(t.net, { noDecimals: true })}</td><td class="num">${rateText(savingRateOf(t))}</td></tr></tfoot>
        </table></div>
      </section>
      <section class="card">
        <h2>รายจ่ายตามหมวดหมู่ เทียบไตรมาสก่อน</h2>
        <div class="grid-2 flat">
          ${exp.length ? `<div class="donut-wrap">${C.donut(donutSegments(exp, 'expense', t.expense), { label: 'สัดส่วนรายจ่ายตามหมวดหมู่ของไตรมาส', centerTop: U.formatMoney(t.expense, { noDecimals: true }), centerBottom: 'รายจ่ายรวม' })}</div>` : '<p class="muted pad">ไม่มีรายจ่าย</p>'}
          <div class="table-wrap"><table class="table">
            <thead><tr><th>หมวดหมู่</th><th class="num">ไตรมาสนี้</th><th class="num">เฉลี่ย/เดือน</th><th class="num">เทียบ Q${pq.q + 1}${isNow ? '*' : ''}</th></tr></thead>
            <tbody>${exp.map((r) => {
              const cat = S.getCategory(r.categoryId);
              return `<tr><td><span class="swatch" style="background:${catColor(cat)}"></span>${esc(catIcon(r.categoryId))} ${esc(catName(r.categoryId))}</td>
                <td class="num">${U.formatMoney(r.total, { noDecimals: true })}</td>
                <td class="num">${U.formatMoney(r.total / (active || 1), { noDecimals: true })}</td>
                <td class="num">${changeCell(r.total, prevExp.get(r.categoryId) || 0, false)}</td></tr>`;
            }).join('')}</tbody>
          </table>${isNow ? `<p class="muted small">* ช่วงเดียวกันของ Q${pq.q + 1}</p>` : ''}</div>
        </div>
      </section>`}
      <section class="card">
        <h2>ทั้ง 4 ไตรมาสของ${esc(U.yearLabel(year))}</h2>
        ${quarterTable(year, q)}
      </section>`;
  }

  /* ---------- Analysis ---------- */

  function renderInsights() {
    const { year, month } = state;
    const cur = isCurrentMonth();
    const days = U.daysInMonth(year, month);
    const upto = cur ? today.getDate() : days;
    const txs = U.filterByMonth(S.transactions, year, month);
    const t = U.totals(txs);
    const series = U.monthSeries(S.transactions, year, month, 6);
    const withIncome = series.filter((m) => m.income > 0);
    const sumInc = withIncome.reduce((a, m) => a + m.income, 0);
    const avgRate = sumInc ? (withIncome.reduce((a, m) => a + m.net, 0) / sumInc) * 100 : null;
    const proj = U.projectMonth(S.transactions, year, month, upto);
    const budget = effectiveBudget();
    const cmp = U.categoryVsAverage(S.transactions, year, month, 3, cur ? upto : 0);
    const earliest = S.transactions.reduce((m, x) => (x.date < m ? x.date : m), U.toISODate(today));
    const from = [U.toISODate(new Date(year, month - 2, 1)), earliest].sort()[1];
    const to = U.toISODate(cur ? today : new Date(year, month, days));
    const wk = from <= to ? U.byWeekday(S.transactions.filter((x) => !U.isPlanTx(x)), from, to) : [];
    const freq = U.frequentNotes(txs, 6);
    const pt = U.planTotals(S.plan);
    const fixedBase = t.income || pt.income;
    const fixedRatio = pt.fixed && fixedBase ? (pt.fixed / fixedBase) * 100 : null;
    const insights = buildInsights({ cur, upto, days, t, avgRate, proj, budget, cmp, wk, freq, txs });

    view.innerHTML = `
      ${monthSwitcher()}
      <div class="stats four">
        ${stat('อัตราการออม', rateText(savingRateOf(t)), '', `<span class="muted">เฉลี่ย 6 เดือน ${avgRate === null ? '—' : avgRate.toFixed(0) + '%'}</span>`)}
        ${stat('ใช้จ่ายทั่วไป/วัน', U.formatMoney(proj.everyday / proj.elapsed), '', '<span class="muted">ไม่นับรายการประจำ เช่น ค่าห้อง</span>')}
        ${cur ? stat('คาดการณ์รายจ่ายสิ้นเดือน', U.formatMoney(proj.projected, { noDecimals: true }), 'expense', budget ? `<span class="muted">งบ ${U.formatMoney(budget, { noDecimals: true })}</span>` : `<span class="muted">จากการใช้จ่าย ${proj.elapsed} วันที่ผ่านมา</span>`)
          : stat('รายจ่ายทั้งเดือน', U.formatMoney(t.expense, { noDecimals: true }), 'expense', budget ? `<span class="muted">งบ ${U.formatMoney(budget, { noDecimals: true })}</span>` : '')}
        ${stat('ค่าใช้จ่ายคงที่ต่อรายรับ', fixedRatio === null ? '—' : `${fixedRatio.toFixed(0)}%`, '', fixedRatio === null ? '<a href="#/plan">ตั้งแผนรายเดือนเพื่อดู ›</a>' : `<span class="muted">${fixedRatio > 50 ? '⚠️ สูงกว่า 50% ที่แนะนำ' : '✅ ไม่เกิน 50% ที่แนะนำ'}</span>`)}
      </div>
      ${!S.transactions.length ? '<div class="empty"><div class="empty-icon">🔍</div><p>บันทึกรายการสักพัก แล้วจะมีบทวิเคราะห์ให้ดูที่นี่</p><button class="btn primary" data-act="add">+ บันทึกรายการ</button></div>' : `
      <section class="card">
        <h2>สิ่งที่น่าสังเกต${cur ? 'เดือนนี้' : ''}</h2>
        ${insights.length ? `<ul class="insights">${insights.map((i) => `<li class="${i.tone}"><span class="ins-icon" aria-hidden="true">${i.icon}</span><div><b>${i.title}</b>${i.detail ? `<div class="muted small">${i.detail}</div>` : ''}</div></li>`).join('')}</ul>`
          : '<p class="muted pad">ยังไม่มีข้อสังเกตที่ชัดเจน ลองบันทึกต่ออีกสักระยะ</p>'}
      </section>
      <section class="card">
        <div class="card-head"><h2>แนวโน้ม 6 เดือน</h2>${incomeExpenseLegend()}</div>
        ${C.bars(series.map((m) => ({ label: U.monthShort(m.month), values: [m.income, m.expense], key: `${m.year}-${m.month}`,
          tip: `${U.monthLabel(m.year, m.month)}\nรายรับ ${U.formatMoney(m.income)}\nรายจ่าย ${U.formatMoney(m.expense)}\nออมได้ ${savingRateOf(m) === null ? '—' : savingRateOf(m).toFixed(0) + '%'}\n(แตะเพื่อดูสรุปเดือน)` })),
          [{ label: 'รายรับ', color: 'var(--c-income)' }, { label: 'รายจ่าย', color: 'var(--c-expense)' }], { label: 'รายรับและรายจ่าย 6 เดือนล่าสุด', width: chartWidth(), height: 200 })}
        <div class="table-wrap"><table class="table month-table">
          <thead><tr><th>เดือน</th><th class="num">รายรับ</th><th class="num">รายจ่าย</th><th class="num">ออมได้</th></tr></thead>
          <tbody>${series.map((m) => `<tr class="${m.count ? 'link' : 'dim'}${m.year === year && m.month === month ? ' current' : ''}" ${m.count ? `data-act="goto-month" data-year="${m.year}" data-key="${m.month}" tabindex="0"` : ''}>
            <td>${esc(U.monthShort(m.month))}</td><td class="num">${m.income ? U.formatMoney(m.income, { noDecimals: true }) : '–'}</td>
            <td class="num">${m.expense ? U.formatMoney(m.expense, { noDecimals: true }) : '–'}</td><td class="num">${m.count ? rateText(savingRateOf(m)) : '–'}</td></tr>`).join('')}</tbody>
        </table></div>
      </section>
      <div class="grid-2">
        <section class="card">
          <h2>ใช้จ่ายตามวันในสัปดาห์</h2>
          <p class="muted small">เฉลี่ยต่อวัน ${esc(U.dayLabel(from))} – ${esc(U.dayLabel(to))} · ไม่นับรายการประจำ</p>
          ${wk.length ? C.bars(wk.map((d) => ({ label: d.label, values: [d.avg], tip: `วัน${d.label}\nเฉลี่ย ${U.formatMoney(d.avg)}/วัน\nรวม ${U.formatMoney(d.total)} (${d.days} วัน)` })),
            [{ label: 'เฉลี่ยต่อวัน', color: 'var(--c-expense)' }], { label: 'รายจ่ายเฉลี่ยตามวันในสัปดาห์', width: Math.min(chartWidth(), 420), height: 180 }) : ''}
        </section>
        <section class="card">
          <h2>จ่ายบ่อยที่สุด${cur ? 'เดือนนี้' : ''}</h2>
          ${freq.length ? `<table class="table">
            <thead><tr><th>รายการ</th><th class="num">ครั้ง</th><th class="num">รวม</th><th class="num">เฉลี่ย/ครั้ง</th></tr></thead>
            <tbody>${freq.map((f) => `<tr><td>${esc(catIcon(f.categoryId))} ${esc(f.note)}</td><td class="num">${f.count}</td><td class="num">${U.formatMoney(f.total, { noDecimals: true })}</td><td class="num">${U.formatMoney(f.avg, { noDecimals: true })}</td></tr>`).join('')}</tbody>
          </table>` : '<p class="muted pad">ยังไม่มีรายการที่ซ้ำกัน · ใส่บันทึกช่วยจำ (เช่น กาแฟ) เพื่อให้จับกลุ่มได้</p>'}
        </section>
      </div>
      <section class="card">
        <h2>เทียบหมวดหมู่กับค่าเฉลี่ย</h2>
        <p class="muted small">${cmp.months ? `เทียบกับค่าเฉลี่ย ${cmp.months} เดือนก่อนหน้า${cur ? ` · ใช้เฉพาะวันที่ 1–${upto} ของทุกเดือน เพื่อให้เทียบกับเดือนที่ยังไม่จบได้ยุติธรรม` : ''}` : 'ยังไม่มีข้อมูลเดือนก่อนหน้าให้เทียบ'}</p>
        ${cmp.rows.length ? `<div class="table-wrap"><table class="table">
          <thead><tr><th>หมวดหมู่</th><th class="num">${cur ? 'เดือนนี้' : esc(U.monthShort(month))}</th><th class="num">ค่าเฉลี่ย</th><th class="num">เปลี่ยนแปลง</th></tr></thead>
          <tbody>${cmp.rows.map((r) => {
            const cat = S.getCategory(r.categoryId);
            return `<tr class="link" data-act="goto-cat" data-id="${esc(r.categoryId)}" tabindex="0"><td><span class="swatch" style="background:${catColor(cat)}"></span>${esc(catIcon(r.categoryId))} ${esc(catName(r.categoryId))}</td>
              <td class="num">${U.formatMoney(r.curr, { noDecimals: true })}</td><td class="num">${cmp.months ? U.formatMoney(r.avg, { noDecimals: true }) : '–'}</td>
              <td class="num">${cmp.months ? changeCell(r.curr, r.avg, false) : '–'}</td></tr>`;
          }).join('')}</tbody>
        </table></div>` : ''}
      </section>`}`;
  }

  /** Plain-language findings, most important first. Every tone carries an icon and words, never color alone. */
  function buildInsights(d) {
    const out = [];
    const money = (n) => U.formatMoney(n, { noDecimals: true });
    const left = d.days - d.upto;
    if (d.cur && d.budget && d.proj.spent > 0) {
      const perDay = left > 0 ? Math.max(0, d.budget - d.proj.spent) / left : 0;
      if (d.proj.projected > d.budget) out.push({ tone: 'critical', icon: '⛔', title: `ถ้าใช้จ่ายแบบนี้ต่อ สิ้นเดือนจะใช้ประมาณ ${money(d.proj.projected)} เกินงบ ${money(d.proj.projected - d.budget)}`,
        detail: d.proj.spent >= d.budget ? `ตอนนี้ใช้เกินงบ ${money(d.budget)} ไปแล้ว` : `เหลืออีก ${left} วัน ควรใช้ไม่เกินวันละ ${money(perDay)}` });
      else out.push({ tone: 'good', icon: '✅', title: `คาดว่าสิ้นเดือนจะใช้ประมาณ ${money(d.proj.projected)} ยังอยู่ในงบ ${money(d.budget)}`,
        detail: left > 0 ? `ใช้ได้อีกวันละ ${money(perDay)} โดยไม่เกินงบ` : '' });
    } else if (!d.cur && d.budget && d.t.expense > 0) {
      if (d.t.expense > d.budget) out.push({ tone: 'warning', icon: '⚠️', title: `เดือนนี้ใช้เกินงบ ${money(d.t.expense - d.budget)}`, detail: `ใช้ไป ${money(d.t.expense)} จากงบ ${money(d.budget)}` });
      else out.push({ tone: 'good', icon: '✅', title: `ใช้จ่ายต่ำกว่างบ ${money(d.budget - d.t.expense)}`, detail: `ใช้ไป ${money(d.t.expense)} จากงบ ${money(d.budget)}` });
    }

    const rate = savingRateOf(d.t);
    if (rate !== null) {
      const avg = d.avgRate === null ? '' : `ค่าเฉลี่ย 6 เดือนคือ ${d.avgRate.toFixed(0)}%`;
      if (rate < 0) out.push({ tone: 'critical', icon: '⛔', title: `รายจ่ายมากกว่ารายรับ ${money(-d.t.net)}`, detail: avg });
      else if (rate < 10) out.push({ tone: 'warning', icon: '⚠️', title: `เก็บเงินได้ ${rate.toFixed(0)}% ของรายรับ`, detail: `แนะนำให้เก็บอย่างน้อย 10–20%${avg ? ' · ' + avg : ''}` });
      else out.push({ tone: 'good', icon: '✅', title: `เก็บเงินได้ ${rate.toFixed(0)}% ของรายรับ (${money(d.t.net)})`, detail: avg });
    } else if (d.t.expense > 0) {
      out.push({ tone: 'info', icon: 'ℹ️', title: 'ยังไม่มีรายรับที่บันทึกไว้ในเดือนนี้', detail: 'บันทึกเงินเดือนเพื่อดูอัตราการออม' });
    }

    if (d.cmp.months) {
      const sig = (r) => Math.abs(r.diff) >= Math.max(300, r.avg * 0.2) && r.avg > 0;
      const up = d.cmp.rows.filter((r) => r.diff > 0 && sig(r)).sort((a, b) => b.diff - a.diff)[0];
      const down = d.cmp.rows.filter((r) => r.diff < 0 && sig(r)).sort((a, b) => a.diff - b.diff)[0];
      const span = d.cur ? ` (ช่วงวันที่ 1–${d.upto})` : '';
      if (up) out.push({ tone: 'warning', icon: '📈', title: `${esc(catName(up.categoryId))}สูงกว่าปกติ ${up.pct.toFixed(0)}% (+${money(up.diff)})`,
        detail: `${money(up.curr)} เทียบค่าเฉลี่ย ${money(up.avg)} ของ ${d.cmp.months} เดือนก่อน${span}` });
      if (down) out.push({ tone: 'good', icon: '📉', title: `${esc(catName(down.categoryId))}ลดลง ${Math.abs(down.pct).toFixed(0)}% (−${money(-down.diff)})`,
        detail: `${money(down.curr)} เทียบค่าเฉลี่ย ${money(down.avg)} ของ ${d.cmp.months} เดือนก่อน${span}` });
    }

    if (d.wk.length) {
      const sum = (rows, k) => rows.reduce((a, r) => a + r[k], 0);
      const we = d.wk.slice(5), wd = d.wk.slice(0, 5);
      const weAvg = sum(we, 'days') ? sum(we, 'total') / sum(we, 'days') : 0;
      const wdAvg = sum(wd, 'days') ? sum(wd, 'total') / sum(wd, 'days') : 0;
      const peak = [...d.wk].sort((a, b) => b.avg - a.avg)[0];
      if (sum(we, 'days') >= 2 && wdAvg > 0 && weAvg > wdAvg * 1.25) out.push({ tone: 'info', icon: '🗓️', title: `เสาร์–อาทิตย์ใช้จ่ายมากกว่าวันธรรมดา ${(((weAvg - wdAvg) / wdAvg) * 100).toFixed(0)}%`,
        detail: `เฉลี่ยวันละ ${money(weAvg)} เทียบกับ ${money(wdAvg)} · วันที่ใช้มากสุดคือวัน${peak.label}` });
      else if (weAvg > 0 && wdAvg > weAvg * 1.25) out.push({ tone: 'info', icon: '🗓️', title: `วันธรรมดาใช้จ่ายมากกว่าเสาร์–อาทิตย์ ${(((wdAvg - weAvg) / weAvg) * 100).toFixed(0)}%`,
        detail: `เฉลี่ยวันละ ${money(wdAvg)} เทียบกับ ${money(weAvg)} · วันที่ใช้มากสุดคือวัน${peak.label}` });
    }

    const f = d.freq[0];
    if (f && f.count >= 4) out.push({ tone: 'info', icon: '🔁', title: `"${esc(f.note)}" ${f.count} ครั้ง รวม ${money(f.total)}`,
      detail: `เฉลี่ยครั้งละ ${money(f.avg)} · ถ้าลดลงครึ่งหนึ่งจะเหลือเงินเพิ่มประมาณ ${money(f.total / 2)}` });

    const everyday = d.txs.filter((x) => x.type === 'expense' && !U.isPlanTx(x));
    const everydayTotal = everyday.reduce((a, x) => a + x.amount, 0);
    const big = everyday.sort((a, b) => b.amount - a.amount)[0];
    if (big && big.amount >= 1000 && big.amount >= everydayTotal * 0.25) out.push({ tone: 'info', icon: '💸', title: `รายจ่ายก้อนใหญ่สุด: ${esc(big.note || catName(big.categoryId))} ${money(big.amount)}`,
      detail: `คิดเป็น ${((big.amount / everydayTotal) * 100).toFixed(0)}% ของรายจ่ายทั่วไป · ${esc(U.dayLabel(big.date))}` });

    if (d.txs.length) {
      const free = U.noSpendDays(S.transactions, state.year, state.month, d.upto);
      if (free >= 3) out.push({ tone: 'good', icon: '🌿', title: `มีวันที่ไม่ได้ใช้เงินเลย ${free} วัน`, detail: `จาก ${d.upto} วัน${d.cur ? 'ที่ผ่านมา' : 'ของเดือน'}` });
    }
    return out;
  }

  /* ---------- Settings ---------- */

  function renderSettings() {
    const catSection = (type, title) => `
      <section class="card">
        <h2>${title}</h2>
        <ul class="cat-list">
          ${S.categories[type].map((c) => `<li>
            <span class="swatch" style="background:${catColor(c)}"></span>
            <button type="button" class="cat-icon-btn" data-act="pick-icon" data-id="${esc(c.id)}" aria-label="เปลี่ยนไอคอน ${esc(c.name)}" title="เปลี่ยนไอคอน">${esc(c.icon)}</button>
            <input class="cat-name-input" value="${esc(c.name)}" maxlength="30" data-cat-name="${esc(c.id)}" aria-label="ชื่อหมวดหมู่">
            <span class="muted small">${S.usageCount(c.id)} รายการ</span>
            ${c.other ? '<span class="small muted">ค่าเริ่มต้น</span>' : `<button class="icon-btn danger-text" data-act="del-cat" data-type="${type}" data-id="${esc(c.id)}" aria-label="ลบ ${esc(c.name)}">✕</button>`}
          </li>`).join('')}
        </ul>
        <form class="add-cat" data-type="${type}">
          <button type="button" class="cat-icon-btn suggested" data-act="pick-new-icon" aria-label="เลือกไอคอนหมวดใหม่" title="เลือกไอคอน">${defaultIcon(type)}</button>
          <input type="hidden" name="icon">
          <input name="name" placeholder="ชื่อหมวดหมู่ใหม่" maxlength="30" required aria-label="ชื่อหมวดหมู่ใหม่">
          <button class="btn">เพิ่ม</button>
        </form>
      </section>`;

    view.innerHTML = `
      <h1 class="page-title">ตั้งค่า</h1>
      ${dbNotice()}
      ${migrationBanner()}
      ${sampleBanner()}
      ${accountSection()}
      ${planSettingsCard()}
      <section class="card">
        <h2>งบประมาณรายจ่ายรวมต่อเดือน</h2>
        <form id="budgetForm" class="row">
          <input id="budgetInput" inputmode="decimal" placeholder="เช่น 20000 (เว้นว่าง = ไม่ใช้งบ)" value="${S.settings.budget || ''}" aria-label="งบประมาณ">
          <button class="btn primary">บันทึก</button>
        </form>
        <p class="muted small">แสดงแถบงบประมาณในหน้ารายการ และเตือนเมื่อใช้เกิน 80% · ถ้าเว้นว่าง จะใช้ยอดค่าใช้จ่ายคงที่ + งบรายหมวดจากแผนรายเดือน</p>
      </section>
      <div class="grid-2">${catSection('expense', 'หมวดหมู่รายจ่าย')}${catSection('income', 'หมวดหมู่รายรับ')}</div>
      <section class="card">
        <h2>ข้อมูล</h2>
        <p class="muted small">${Cloud.user ? `ข้อมูลทั้งหมด ${S.transactions.length} รายการ ซิงก์กับบัญชีของคุณ` : `ข้อมูลทั้งหมดถูกเก็บไว้ในเบราว์เซอร์นี้เท่านั้น (ทั้งหมด ${S.transactions.length} รายการ) แนะนำให้สำรองข้อมูลเป็นระยะ`}</p>
        <div class="btn-row">
          <button class="btn" data-act="export-csv">⬇️ ส่งออก CSV (Excel)</button>
          <button class="btn" data-act="export-json">💾 สำรองข้อมูล (JSON)</button>
          <label class="btn">📂 กู้คืนจากไฟล์สำรอง<input type="file" id="importFile" accept="application/json,.json" hidden></label>
          ${S.sampleData().transactions.length
            ? '<button class="btn" data-act="remove-sample">↩️ ลบข้อมูลตัวอย่าง</button>'
            : '<button class="btn ghost" data-act="sample">✨ เพิ่มข้อมูลตัวอย่าง</button>'}
          <button class="btn danger" data-act="reset">🗑️ ลบข้อมูลทั้งหมด</button>
        </div>
      </section>`;

    const cfgForm = $('#cfgForm');
    if (cfgForm) cfgForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const url = cfgForm.url.value.trim(), key = cfgForm.key.value.trim();
      if (!/^https:\/\/.+/.test(url) || key.length < 20) return toast('กรุณากรอก URL และ key ให้ถูกต้อง');
      Cloud.saveConfig(url, key);
      Cloud.leaveLocalMode();
      location.reload();
    });

    $('#budgetForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const raw = $('#budgetInput').value.trim();
      const v = raw ? U.parseAmount(raw) : 0;
      if (raw && !v) return toast('กรุณากรอกตัวเลขที่ถูกต้อง');
      S.setBudget(v);
      toast(v ? `ตั้งงบ ${U.formatMoney(v)} ต่อเดือนแล้ว` : 'ปิดการใช้งบประมาณแล้ว');
    });
    view.querySelectorAll('.add-cat').forEach((f) => f.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = f.name.value.trim();
      if (!name) return;
      S.addCategory(f.dataset.type, name, f.icon.value || U.suggestIcon(name) || defaultIcon(f.dataset.type));
      toast(`เพิ่มหมวดหมู่ "${name}" แล้ว`);
      render();
    }));
    view.querySelectorAll('[data-cat-name]').forEach((inp) => inp.addEventListener('change', () => {
      const v = inp.value.trim();
      if (v) { S.updateCategory(inp.dataset.catName, { name: v }); toast('บันทึกชื่อแล้ว'); }
    }));
    // Until an icon is picked, the new-category button previews one guessed from the name.
    view.querySelectorAll('.add-cat').forEach((f) => f.name.addEventListener('input', () => {
      if (!f.icon.value) f.querySelector('.cat-icon-btn').textContent = U.suggestIcon(f.name.value) || defaultIcon(f.dataset.type);
    }));
    $('#importFile').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (!confirm('การกู้คืนจะแทนที่ข้อมูลปัจจุบันทั้งหมด ต้องการดำเนินการต่อหรือไม่?')) { e.target.value = ''; return; }
      try {
        const n = S.importJSON(await file.text());
        toast(`กู้คืนข้อมูลสำเร็จ ${n} รายการ`);
        render();
      } catch (err) {
        toast('ไม่สามารถอ่านไฟล์ได้: ' + err.message);
      }
    });
  }

  function accountSection() {
    if (Cloud.user) {
      const n = Cloud.pendingCount();
      return `<section class="card">
        <h2>บัญชีและการซิงก์</h2>
        <div class="account-row"><span class="avatar">${esc((Cloud.user.email || '?')[0].toUpperCase())}</span>
          <div><div><b>${esc(Cloud.user.email || '')}</b></div><div class="small">${syncText()}${n ? ` · รอส่ง ${n} รายการ` : ''}</div></div></div>
        <p class="muted small">เข้าสู่ระบบด้วยอีเมลนี้บนอุปกรณ์อื่น ข้อมูลจะตรงกันอัตโนมัติ</p>
        <div class="btn-row">
          ${Cloud.available ? '<button class="btn" data-act="sync-now">🔄 ซิงก์ตอนนี้</button><button class="btn" data-act="change-password">🔑 เปลี่ยนรหัสผ่าน</button>' : ''}
          <button class="btn danger" data-act="sign-out">ออกจากระบบ</button>
        </div>
      </section>`;
    }
    if (Cloud.configured) {
      return `<section class="card">
        <h2>บัญชีและการซิงก์</h2>
        <p class="muted small">ตอนนี้ใช้งานแบบไม่ล็อกอิน ข้อมูลอยู่ในเครื่องนี้เท่านั้น เข้าสู่ระบบเพื่อใช้ข้อมูลเดียวกันได้ทุกอุปกรณ์</p>
        ${Cloud.available ? '<button class="btn primary" data-act="go-login">เข้าสู่ระบบ / สมัครสมาชิก</button>' : '<p class="small">⚠️ เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ (ออฟไลน์?) ลองใหม่เมื่อออนไลน์</p>'}
        ${Cloud.configSource === 'browser' ? '<button class="btn ghost" data-act="clear-config">ยกเลิกการเชื่อมต่อ Supabase</button>' : ''}
      </section>`;
    }
    return `<section class="card">
      <h2>ซิงก์ข้ามอุปกรณ์ (Supabase)</h2>
      <p class="muted small">ยังไม่ได้เชื่อมต่อ ข้อมูลอยู่ในเครื่องนี้เท่านั้น ใส่ค่าจากโปรเจกต์ Supabase ของคุณ (Project Settings → API) เพื่อเปิดใช้การล็อกอินและซิงก์
      — หรือใส่ไว้ในไฟล์ <code>js/config.js</code> เพื่อให้ทุกอุปกรณ์ใช้ได้ทันที</p>
      <form id="cfgForm" class="cfg-form">
        <input name="url" placeholder="https://xxxx.supabase.co" autocomplete="off" aria-label="Supabase URL">
        <input name="key" placeholder="anon / publishable key" autocomplete="off" aria-label="Supabase anon key">
        <button class="btn primary">เชื่อมต่อ</button>
      </form>
    </section>`;
  }

  function planSettingsCard() {
    const pt = U.planTotals(S.plan);
    return `<section class="card">
      <h2>แผนรายเดือน</h2>
      ${S.plan.length
        ? `<p class="small">รายรับ ${U.formatMoney(pt.income)} · ค่าใช้จ่ายคงที่ ${U.formatMoney(pt.fixed)} · งบรายหมวด ${U.formatMoney(pt.budget)} · เหลือเก็บ <span class="${moneyCls(pt.free)}">${U.formatSigned(pt.free)}</span></p>`
        : '<p class="muted small">ยังไม่ได้ตั้ง กรอกเงินเดือน ค่าห้อง ค่ากิน ฯลฯ เพื่อดูว่าแต่ละหมวดใช้ไปเท่าไหร่ และเหลือเท่าไหร่</p>'}
      <a class="btn primary" href="#/plan">${S.plan.length ? '✏️ แก้ไขแผน' : 'ตั้งแผนรายเดือน'}</a>
    </section>`;
  }

  /* ---------- Sign-in screen ---------- */

  let authTab = 'signin';
  function renderAuth() {
    const signup = authTab === 'signup';
    view.innerHTML = `
      <div class="auth">
        <div class="auth-card card">
          <div class="auth-logo"><span class="brand-mark big">฿</span></div>
          <h1>${signup ? 'สร้างบัญชี AITRACK' : 'เข้าสู่ระบบ AITRACK'}</h1>
          <p class="muted">บันทึกรายรับรายจ่าย ดูได้ทุกอุปกรณ์</p>
          <div class="seg auth-tabs">
            <button type="button" data-act="auth-tab" data-tab="signin" aria-selected="${!signup}">เข้าสู่ระบบ</button>
            <button type="button" data-act="auth-tab" data-tab="signup" aria-selected="${signup}">สมัครสมาชิก</button>
          </div>
          <form id="authForm" class="auth-form">
            <label class="field"><span class="field-label">อีเมล</span><input type="email" name="email" autocomplete="email" required></label>
            <label class="field"><span class="field-label">รหัสผ่าน</span><input type="password" name="password" minlength="6" autocomplete="${signup ? 'new-password' : 'current-password'}" required></label>
            <p id="authMsg" class="error" role="alert"></p>
            <button class="btn primary block" type="submit">${signup ? 'สมัครสมาชิก' : 'เข้าสู่ระบบ'}</button>
          </form>
          ${signup ? '' : '<button class="link-btn" data-act="forgot">ลืมรหัสผ่าน?</button>'}
          <div class="divider"><span>หรือ</span></div>
          <button class="btn ghost block" data-act="use-local">ใช้งานโดยไม่ล็อกอิน (เก็บในเครื่องนี้เท่านั้น)</button>
        </div>
      </div>`;
    const f = $('#authForm');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const msg = $('#authMsg');
      const btn = f.querySelector('button[type=submit]');
      msg.textContent = ''; msg.classList.remove('ok');
      const email = f.email.value.trim(), password = f.password.value;
      if (!email || password.length < 6) { msg.textContent = 'กรอกอีเมล และรหัสผ่านอย่างน้อย 6 ตัวอักษร'; return; }
      btn.disabled = true; btn.textContent = 'กำลังดำเนินการ…';
      try {
        if (signup) {
          const needConfirm = await Cloud.signUp(email, password);
          if (needConfirm) {
            authTab = 'signin';
            render();
            $('#authMsg').classList.add('ok');
            $('#authMsg').textContent = `ส่งลิงก์ยืนยันไปที่ ${email} แล้ว กดยืนยันในอีเมลแล้วกลับมาเข้าสู่ระบบ`;
            $('#authForm').email.value = email;
            return;
          }
        } else {
          await Cloud.signIn(email, password);
        }
        toast('เข้าสู่ระบบแล้ว');
        if (currentRoute() === 'home') render(); else location.hash = '#/';
      } catch (err) {
        msg.textContent = err.message;
        btn.disabled = false; btn.textContent = signup ? 'สมัครสมาชิก' : 'เข้าสู่ระบบ';
      }
    });
  }

  /* ---------- Sync badge ---------- */

  function syncText() {
    const n = Cloud.pendingCount();
    switch (Cloud.status) {
      case 'synced': return '☁️ ซิงก์แล้ว';
      case 'syncing': return '⏳ กำลังซิงก์…';
      case 'offline': return `📴 ออฟไลน์${n ? ` (รอส่ง ${n})` : ''}`;
      case 'error': return '⚠️ ซิงก์ไม่สำเร็จ จะลองใหม่อัตโนมัติ';
      default: return '';
    }
  }
  function paintSyncBadge() {
    const b = $('#syncBadge');
    if (!b) return;
    const show = !!Cloud.user;
    b.hidden = !show;
    if (!show) return;
    b.dataset.status = Cloud.status;
    b.textContent = syncText();
    b.title = Cloud.lastError ? String(Cloud.lastError.message || Cloud.lastError) : (Cloud.user.email || '');
  }

  /* ---------- Add / edit dialog ---------- */

  /* ---------- Icon picker ---------- */

  const iconDlg = $('#iconDialog');
  let onIconPick = null;
  {
    const groups = U.EMOJI_GROUPS;
    $('#iconTabs').innerHTML = groups.map((g, i) => `<button type="button" class="chip" role="tab" data-icon-tab="${i}" aria-selected="${i === 0}">${g.list[0]} ${esc(g.name)}</button>`).join('');
    $('#iconGroups').innerHTML = groups.map((g, i) => `<section class="icon-group" data-icon-group="${i}"><h3>${esc(g.name)}</h3><div class="emoji-grid">${
      g.list.map((e) => `<button type="button" class="emoji-btn" data-emoji="${e}" aria-label="${e}" aria-pressed="false">${e}</button>`).join('')}</div></section>`).join('');
    const box = $('#iconGroups');
    const choose = (emoji) => { const fn = onIconPick; onIconPick = null; iconDlg.close(); if (fn && emoji) fn(emoji); };
    iconDlg.addEventListener('click', (e) => {
      if (e.target === iconDlg || e.target.closest('[data-icon-close]')) return iconDlg.close();
      const btn = e.target.closest('[data-emoji]');
      if (btn) return choose(btn.dataset.emoji);
      const tab = e.target.closest('[data-icon-tab]');
      if (tab) box.querySelector(`[data-icon-group="${tab.dataset.iconTab}"]`).scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
    // Keep the active tab in step with what is scrolled into view.
    box.addEventListener('scroll', () => {
      const top = box.getBoundingClientRect().top + 8;
      let cur = 0;
      box.querySelectorAll('[data-icon-group]').forEach((sec, i) => { if (sec.getBoundingClientRect().top <= top) cur = i; });
      $('#iconTabs').querySelectorAll('[data-icon-tab]').forEach((t, i) => t.setAttribute('aria-selected', String(i === cur)));
    }, { passive: true });
    $('#iconCustom').addEventListener('input', (e) => { $('#iconPreview').textContent = U.firstGrapheme(e.target.value) || $('#iconPreview').dataset.current; });
    $('#iconForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const v = U.firstGrapheme($('#iconCustom').value);
      if (!v) return $('#iconCustom').focus();
      choose(v);
    });
    iconDlg.addEventListener('close', () => { onIconPick = null; });
  }

  function openIconPicker(current, title, onPick) {
    onIconPick = onPick;
    $('#iconTitle').textContent = title;
    $('#iconPreview').textContent = current;
    $('#iconPreview').dataset.current = current;
    $('#iconCustom').value = '';
    iconDlg.querySelectorAll('[data-emoji]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.emoji === current)));
    iconDlg.showModal();
    const sel = iconDlg.querySelector('[aria-pressed="true"]');
    const box = $('#iconGroups');
    box.scrollTop = 0;
    if (sel) box.scrollTop = sel.closest('[data-icon-group]').offsetTop - box.offsetTop;
    box.dispatchEvent(new Event('scroll'));
  }

  const dlg = $('#txDialog');
  const form = $('#txForm');
  let editing = null;
  let formType = 'expense';
  let formCat = null;

  /** preset (new entries only): {type, categoryId} e.g. "+ บันทึกค่ากิน" from a category page. */
  function openDialog(tx, preset) {
    preset = preset || {};
    editing = tx || null;
    formType = tx ? tx.type : (preset.type || (state.type === 'income' ? 'income' : 'expense'));
    formCat = tx ? tx.categoryId : (preset.categoryId || null);
    $('#txTitle').textContent = tx ? 'แก้ไขรายการ' : 'บันทึกรายการใหม่';
    $('#fAmount').value = tx ? String(tx.amount) : (preset.amount ? String(preset.amount) : '');
    $('#fDate').value = tx ? tx.date : (isCurrentMonth() ? U.toISODate(today) : U.toISODate(new Date(state.year, state.month, 1)));
    $('#fTime').value = tx ? (tx.time || '') : U.nowHHMM();
    $('#fNote').value = tx ? tx.note : (preset.note || '');
    $('#fDelete').hidden = !tx;
    $('#fErr').textContent = '';
    menuEdit = !!preset.editMenus;
    $('#fMenuAdd').hidden = true;
    paintForm();
    dlg.showModal();
    if (preset.editMenus) { $('#fMenus').scrollIntoView({ block: 'center' }); return; }
    setTimeout(() => $('#fAmount').focus(), 50);
  }

  function paintForm() {
    form.dataset.type = formType;
    form.querySelectorAll('[data-ftype]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ftype === formType)));
    const cats = S.categories[formType];
    if (!cats.some((c) => c.id === formCat)) formCat = cats[0].id;
    $('#fCats').innerHTML = cats.map((c) => `<button type="button" class="cat-chip" data-cat="${esc(c.id)}" aria-pressed="${c.id === formCat}">
      <span class="cat-chip-icon">${esc(c.icon)}</span><span>${esc(c.name)}</span></button>`).join('');
    paintMenus();
    paintNoteChips();
  }

  function isFoodCategory(id) { return isFoodCat(S.getCategory(id)); }

  /* Menus with prices: tap to fill the amount and note; add, re-price or remove them right here. */
  let menuEdit = false;
  function menuChipText(m) { return `${esc(m.name)}${m.price ? ` <b>${U.formatMoney(m.price, { noDecimals: m.price % 1 === 0 })}</b>` : ''}`; }

  function paintMenus() {
    const box = $('#fMenus');
    box.hidden = formType !== 'expense';
    if (box.hidden) return;
    const cat = S.getCategory(formCat);
    const menus = S.menusOf(formCat);
    const food = isFoodCat(cat);
    $('#fMenuTitle').textContent = food ? 'เมนูอาหาร / เครื่องดื่ม' : `รายการประจำของ${cat ? cat.name : 'หมวดนี้'}`;
    $('#fMenuEdit').hidden = !menus.length;
    $('#fMenuEdit').setAttribute('aria-pressed', String(menuEdit));
    $('#fMenuEdit').textContent = menuEdit ? '✓ เสร็จ' : '✏️ แก้ไข';
    box.classList.toggle('editing', menuEdit);
    const note = $('#fNote').value.trim();
    $('#fMenuList').innerHTML = menus.map((m) => menuEdit
      ? `<span class="chip menu-chip edit"><button type="button" data-menu-load="${esc(m.id)}" aria-label="แก้ราคา ${esc(m.name)}">${menuChipText(m)}</button><button type="button" class="menu-del" data-menu-del="${esc(m.id)}" aria-label="ลบเมนู ${esc(m.name)}">✕</button></span>`
      : `<button type="button" class="chip menu-chip${m.name === note ? ' picked' : ''}" data-menu="${esc(m.id)}">${menuChipText(m)}</button>`).join('')
      + (menuEdit ? '' : `<button type="button" class="chip menu-add-chip" data-menu-new>${menus.length ? '+ เพิ่ม' : food ? '+ เพิ่มเมนูอาหาร/เครื่องดื่ม พร้อมราคา' : '+ เพิ่มรายการพร้อมราคา'}</button>`);
    if (menuEdit && $('#fMenuAdd').hidden) openMenuAdd();
    if (!menuEdit && !menus.length) $('#fMenuAdd').hidden = true;
  }

  /** Open the add box, filled from what was typed in the form (so "save this as a menu" is one tap). */
  function openMenuAdd(m) {
    const amt = U.parseAmount($('#fAmount').value);
    $('#fMenuName').value = m ? m.name : (menuEdit ? '' : $('#fNote').value.trim());
    $('#fMenuPrice').value = m ? (m.price || '') : (menuEdit ? '' : (amt || ''));
    $('#fMenuSave').textContent = m ? 'บันทึกราคา' : 'เพิ่ม';
    $('#fMenuAdd').hidden = false;
    setTimeout(() => (m ? $('#fMenuPrice') : $('#fMenuName')).focus(), 30);
  }

  function saveMenuFromBox() {
    const name = $('#fMenuName').value.trim();
    const raw = $('#fMenuPrice').value.trim();
    const price = raw ? U.parseAmount(raw) : 0;
    if (!name) { $('#fMenuName').focus(); return; }
    if (raw && !price) { $('#fErr').textContent = 'ราคาเมนูต้องเป็นตัวเลขที่มากกว่า 0'; $('#fMenuPrice').focus(); return; }
    const m = S.saveMenu(formCat, name, price);
    if (!m) { $('#fErr').textContent = 'เพิ่มเมนูได้สูงสุด 40 รายการต่อหมวด'; return; }
    pendingRender = true; // the page behind shows menus too; redraw it when the form closes
    $('#fErr').textContent = '';
    $('#fMenuName').value = ''; $('#fMenuPrice').value = ''; $('#fMenuSave').textContent = 'เพิ่ม';
    if (!menuEdit) {
      // Adding from the form: use it for this entry straight away.
      $('#fMenuAdd').hidden = true;
      $('#fNote').value = m.name;
      if (m.price) $('#fAmount').value = String(m.price);
    }
    paintMenus(); paintNoteChips();
    if (menuEdit) $('#fMenuName').focus(); // ready for the next one
  }

  /** One-tap notes: meals for food, plus notes used recently in this category. */
  function paintNoteChips() {
    const chips = [];
    let suggested = null;
    if (formType === 'expense' && isFoodCategory(formCat)) {
      chips.push('มื้อเช้า', 'มื้อกลางวัน', 'มื้อเย็น', 'มื้อดึก', 'ของว่าง', 'เครื่องดื่ม');
      const b = U.timeBucket($('#fTime').value);
      if (b && !editing) suggested = b.meal;
    }
    const seen = new Set([...chips, ...S.menusOf(formCat).map((m) => m.name)]);
    let recent = 0;
    const history = S.transactions.filter((t) => t.categoryId === formCat && t.note)
      .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));
    for (const t of history) {
      if (recent >= 6) break;
      if (!seen.has(t.note)) { seen.add(t.note); chips.push(t.note); recent++; }
    }
    $('#fChips').innerHTML = chips.map((n) => `<button type="button" class="chip note-chip${n === suggested ? ' suggested' : ''}" data-note="${esc(n)}">${esc(n)}</button>`).join('');
  }

  form.addEventListener('click', (e) => {
    const t = e.target.closest('[data-ftype]');
    if (t) { formType = t.dataset.ftype; paintForm(); return; }
    const c = e.target.closest('[data-cat]');
    if (c) { formCat = c.dataset.cat; menuEdit = false; $('#fMenuAdd').hidden = true; form.querySelectorAll('[data-cat]').forEach((b) => b.setAttribute('aria-pressed', String(b === c))); paintMenus(); paintNoteChips(); return; }
    const mn = e.target.closest('[data-menu]');
    if (mn) {
      const m = S.menusOf(formCat).find((x) => x.id === mn.dataset.menu);
      if (!m) return;
      $('#fNote').value = m.name;
      if (m.price) $('#fAmount').value = String(m.price);
      $('#fErr').textContent = '';
      paintMenus();
      if (!m.price) $('#fAmount').focus();
      return;
    }
    if (e.target.closest('[data-menu-new]')) { $('#fMenuAdd').hidden ? openMenuAdd() : ($('#fMenuAdd').hidden = true); return; }
    if (e.target.closest('#fMenuEdit')) { menuEdit = !menuEdit; $('#fMenuAdd').hidden = true; paintMenus(); return; }
    if (e.target.closest('#fMenuSave')) { saveMenuFromBox(); return; }
    const ld = e.target.closest('[data-menu-load]');
    if (ld) { openMenuAdd(S.menusOf(formCat).find((x) => x.id === ld.dataset.menuLoad)); return; }
    const del = e.target.closest('[data-menu-del]');
    if (del) {
      const m = S.menusOf(formCat).find((x) => x.id === del.dataset.menuDel);
      if (m && confirm(`ลบเมนู "${m.name}"?\nรายการที่บันทึกไปแล้วจะไม่ถูกลบ`)) { S.removeMenu(formCat, m.id); pendingRender = true; if (!S.menusOf(formCat).length) menuEdit = false; paintMenus(); paintNoteChips(); }
      return;
    }
    const n = e.target.closest('[data-note]');
    if (n) { $('#fNote').value = n.dataset.note; form.querySelectorAll('[data-note]').forEach((b) => b.classList.toggle('picked', b === n)); paintMenus(); }
  });
  // Enter in the menu box adds the menu instead of saving the whole entry.
  ['#fMenuName', '#fMenuPrice'].forEach((sel) => $(sel).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveMenuFromBox(); } }));
  $('#fTime').addEventListener('change', paintNoteChips);

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const amount = U.parseAmount($('#fAmount').value);
    const date = $('#fDate').value;
    if (!amount) { $('#fErr').textContent = 'กรุณากรอกจำนวนเงินที่มากกว่า 0'; $('#fAmount').focus(); return; }
    if (!date) { $('#fErr').textContent = 'กรุณาเลือกวันที่'; return; }
    const payload = { type: formType, amount, categoryId: formCat, date, time: $('#fTime').value || '', note: $('#fNote').value.trim() };
    if (editing) { S.updateTransaction(editing.id, payload); toast('แก้ไขรายการแล้ว'); }
    else { S.addTransaction(payload); toast(`บันทึก${formType === 'income' ? 'รายรับ' : 'รายจ่าย'} ${U.formatMoney(amount)} แล้ว`); }
    // Jump to the month of the saved item so the user sees it.
    const d = U.parseISODate(date);
    state.year = d.getFullYear(); state.month = d.getMonth();
    dlg.close();
    render();
  });

  $('#fCancel').addEventListener('click', () => dlg.close());
  $('#fDelete').addEventListener('click', () => {
    if (!editing) return;
    const removed = S.deleteTransaction(editing.id);
    dlg.close();
    render();
    toast('ลบรายการแล้ว', 'เลิกทำ', () => { S.restoreTransaction(removed); render(); });
  });
  // Close when clicking the backdrop.
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });

  /* ---------- Global actions ---------- */

  /** Salary/rent recorded today when viewing this month, otherwise on the 1st of the viewed month. */
  function planRecordDate() {
    return isCurrentMonth() ? U.toISODate(today) : U.toISODate(new Date(state.year, state.month, 1));
  }

  function download(name, content, mime) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type: mime }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }

  const actions = {
    'prev-month': () => shiftMonth(-1),
    'next-month': () => shiftMonth(1),
    'this-month': () => { state.year = today.getFullYear(); state.month = today.getMonth(); render(); },
    'prev-year': () => { state.yearView--; render(); },
    'next-year': () => { state.yearView++; render(); },
    'filter-type': (el) => { state.type = el.dataset.type; view.querySelectorAll('[data-act="filter-type"]').forEach((b) => b.setAttribute('aria-selected', String(b === el))); renderList(); },
    'edit-tx': (el) => { const tx = S.transactions.find((t) => t.id === el.dataset.id); if (tx) openDialog(tx); },
    'add': () => openDialog(),
    'goto-month': (el) => { state.year = el.dataset.year ? Number(el.dataset.year) : state.yearView; state.month = Number(el.dataset.key); location.hash = '#/summary'; },
    'goto-quarter': (el) => { state.year = Number(el.dataset.year); state.month = Number(el.dataset.key) * 3; if (currentRoute() === 'quarter') render(); else location.hash = '#/quarter'; },
    'goto-cat': (el) => { location.hash = '#/categories/' + encodeURIComponent(el.dataset.id); },
    'prev-week': () => shiftWeek(-1),
    'next-week': () => shiftWeek(1),
    'this-week': () => { state.week = U.weekStart(U.toISODate(today)); render(); },
    'goto-week': (el) => {
      state.week = el.dataset.key;
      if (el.dataset.cat) state.weekCat = el.dataset.cat;
      if (currentRoute() === 'week') render(); else location.hash = '#/week';
    },
    'week-cat': (el) => { state.weekCat = el.dataset.id; render(); },
    'prev-quarter': () => shiftMonth(-3),
    'next-quarter': () => shiftMonth(3),
    'this-quarter': () => { state.year = today.getFullYear(); state.month = today.getMonth(); render(); },
    'summary-tab': (el) => {
      // Keep looking at the same period when switching month / quarter / year.
      const from = currentRoute(), to = el.dataset.route;
      if (from === 'year') state.year = state.yearView;
      if (from === 'week') { const mid = U.parseISODate(U.addDays(state.week, 3)); state.year = mid.getFullYear(); state.month = mid.getMonth(); }
      if (to === 'year') state.yearView = state.year;
      if (to === 'week' && from !== 'week') {
        // Open the week of today when looking at this month, else the first week of the month in view.
        state.week = U.weekStart(isCurrentMonth() ? U.toISODate(today) : U.toISODate(new Date(state.year, state.month, 1)));
      }
      location.hash = '#/' + el.dataset.route;
    },
    'print': () => window.print(),
    'export-csv': () => download(`aitrack-${U.toISODate(new Date())}.csv`, U.toCSV(S.transactions, catName), 'text/csv;charset=utf-8'),
    'export-json': () => download(`aitrack-backup-${U.toISODate(new Date())}.json`, S.exportJSON(), 'application/json'),
    'sample': () => { S.loadSample(); render(); toast('เพิ่มข้อมูลตัวอย่าง 6 เดือนแล้ว', 'เอาออก', () => { S.removeSample(); render(); }); },
    'remove-sample': () => {
      const n = S.sampleData().transactions.length;
      if (!confirm(`ลบข้อมูลตัวอย่าง ${n.toLocaleString('th-TH')} รายการ?\nรายการที่คุณบันทึกเองจะไม่ถูกลบ`)) return;
      const removed = S.removeSample();
      render();
      toast(`ลบข้อมูลตัวอย่าง ${removed.transactions.length.toLocaleString('th-TH')} รายการแล้ว`, 'เลิกทำ', () => { S.restoreSample(removed); render(); });
    },
    'reset': () => { if (confirm('ลบข้อมูลทั้งหมดรวมถึงหมวดหมู่ที่ตั้งไว้? การกระทำนี้ย้อนกลับไม่ได้')) { S.reset(); toast('ลบข้อมูลทั้งหมดแล้ว'); render(); } },
    'edit-menus': (el) => { const cat = S.getCategory(el.dataset.id); if (cat) openDialog(null, { type: 'expense', categoryId: cat.id, editMenus: true }); },
    'quick-menu': (el) => {
      const cat = S.getCategory(el.dataset.id);
      const m = S.menusOf(el.dataset.id).find((x) => x.id === el.dataset.menu);
      if (!cat || !m) return;
      // No price saved: open the form with the name filled so only the amount is left to type.
      if (!m.price) return openDialog(null, { type: 'expense', categoryId: cat.id, note: m.name });
      const now = new Date();
      const tx = S.addTransaction({ type: 'expense', amount: m.price, categoryId: cat.id, date: U.toISODate(now), time: U.nowHHMM(now), note: m.name });
      state.year = now.getFullYear(); state.month = now.getMonth();
      render();
      toast(`บันทึก ${m.name} ${U.formatMoney(m.price, { noDecimals: m.price % 1 === 0 })} แล้ว (วันนี้ ${tx.time})`, 'เลิกทำ', () => { S.deleteTransaction(tx.id); render(); });
    },
    'add-in-cat': (el) => { const cat = S.getCategory(el.dataset.id); if (cat) openDialog(null, { type: catType(cat), categoryId: cat.id }); },
    'plan-record': (el) => {
      const item = S.plan.find((i) => i.id === el.dataset.id);
      if (!item) return;
      const tx = S.recordPlanItem(item, state.year, state.month, planRecordDate());
      render();
      toast(`บันทึก${item.label || catName(item.categoryId)} ${U.formatMoney(tx.amount)} แล้ว`, 'แก้ไขยอด', () => openDialog(tx));
    },
    'plan-record-all': () => {
      const pending = S.plan.filter((i) => i.kind !== 'budget' && !S.planTx(i.id, state.year, state.month));
      pending.forEach((i) => S.recordPlanItem(i, state.year, state.month, planRecordDate()));
      render();
      toast(`บันทึกรายการประจำ ${pending.length} รายการแล้ว`);
    },
    'plan-add-row': (el) => {
      const kind = el.dataset.kind;
      const type = kind === 'income' ? 'income' : 'expense';
      const used = new Set(planDraft.map((r) => r.categoryId));
      const cat = S.categories[type].find((c) => !used.has(c.id) && !c.other) || S.categories[type][0];
      planDraft.push({ id: U.uid(), kind, categoryId: cat.id, amount: '', label: '' });
      renderPlan();
      const rows = view.querySelectorAll('.plan-row');
      const last = [...rows].reverse().find((r) => planDraft[Number(r.dataset.idx)].kind === kind);
      if (last) last.querySelector('[name=amount]').focus();
    },
    'plan-del-row': (el) => { planDraft.splice(Number(el.dataset.idx), 1); renderPlan(); },
    'dismiss-plan-cta': () => { lsSet('aitrack.planCtaDismissed', '1'); render(); },
    'auth-tab': (el) => { authTab = el.dataset.tab; render(); },
    'use-local': () => { Cloud.useLocalMode(); render(); },
    'go-login': () => { Cloud.leaveLocalMode(); authTab = 'signin'; render(); },
    'forgot': async () => {
      const email = ($('#authForm') && $('#authForm').email.value.trim()) || prompt('อีเมลที่ใช้สมัคร');
      if (!email) return;
      try { await Cloud.resetPassword(email); toast(`ส่งลิงก์ตั้งรหัสผ่านใหม่ไปที่ ${email} แล้ว`); }
      catch (err) { toast(err.message); }
    },
    'change-password': async () => {
      const pw = prompt('รหัสผ่านใหม่ (อย่างน้อย 6 ตัวอักษร)');
      if (!pw) return;
      try { await Cloud.updatePassword(pw); toast('เปลี่ยนรหัสผ่านแล้ว'); } catch (err) { toast(err.message); }
    },
    'sign-out': async () => {
      const n = Cloud.pendingCount();
      if (!confirm(n ? `ยังมี ${n} รายการที่ยังไม่ได้ซิงก์ (อาจออฟไลน์อยู่) ออกจากระบบตอนนี้ข้อมูลส่วนนั้นจะหายไป ต้องการออกจากระบบหรือไม่?` : 'ออกจากระบบ? ข้อมูลยังอยู่ในบัญชี เข้าสู่ระบบอีกครั้งเพื่อดูได้')) return;
      await Cloud.signOut();
      location.hash = '#/';
      render();
    },
    'sync-now': async () => { toast('กำลังซิงก์…'); await Cloud.syncNow(); toast(Cloud.status === 'synced' ? 'ซิงก์เรียบร้อย' : syncText()); render(); },
    'clear-config': () => { if (confirm('ยกเลิกการเชื่อมต่อ Supabase ในเบราว์เซอร์นี้?')) { Cloud.clearConfig(); location.reload(); } },
    'migrate': () => { const n = Cloud.migrateLocalData(); toast(`ย้ายข้อมูล ${n} รายการขึ้นบัญชีแล้ว`); render(); },
    'skip-migrate': () => { Cloud.skipMigration(); render(); },
    'pick-icon': (el) => {
      const cat = S.getCategory(el.dataset.id);
      if (!cat) return;
      openIconPicker(cat.icon, `ไอคอนของ "${cat.name}"`, (icon) => {
        if (icon === cat.icon) return;
        S.updateCategory(cat.id, { icon });
        render();
        toast(`เปลี่ยนไอคอน ${cat.name} เป็น ${icon} แล้ว`);
      });
    },
    'pick-new-icon': (el) => {
      const f = el.closest('form');
      openIconPicker(el.textContent, f.name.value.trim() ? `ไอคอนของ "${f.name.value.trim()}"` : 'ไอคอนหมวดใหม่', (icon) => {
        f.icon.value = icon;
        el.textContent = icon;
        el.classList.remove('suggested');
        f.name.focus();
      });
    },
    'del-cat': (el) => {
      const cat = S.getCategory(el.dataset.id);
      const n = S.usageCount(el.dataset.id);
      if (!confirm(`ลบหมวดหมู่ "${cat.name}"?${n ? `\n${n} รายการในหมวดนี้จะถูกย้ายไป "อื่นๆ"` : ''}`)) return;
      S.deleteCategory(el.dataset.type, el.dataset.id);
      render();
    },
  };

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (el && actions[el.dataset.act]) { e.preventDefault(); actions[el.dataset.act](el); }
  });
  // Bar slots in the yearly chart open that month's summary.
  view.addEventListener('click', (e) => {
    const slot = e.target.closest('.hit-slot[data-key]');
    if (!slot) return;
    if (slot.dataset.key.startsWith('w:')) { state.week = slot.dataset.key.slice(2); render(); return; }
    const [y, m] = slot.dataset.key.split('-');
    if (m !== undefined) { state.year = Number(y); state.month = Number(m); location.hash = '#/summary'; } else if (currentRoute() === 'year') actions['goto-month'](slot);
  });
  view.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('tr[data-act]')) actions[e.target.dataset.act](e.target);
  });
  document.addEventListener('keydown', (e) => {
    if (dlg.open || e.target.matches('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'n' || e.key === '+') { e.preventDefault(); openDialog(); }
    const step = { home: 1, summary: 1, categories: 1, insights: 1, quarter: 3 }[currentRoute()];
    if (currentRoute() === 'week' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) shiftWeek(e.key === 'ArrowLeft' ? -1 : 1);
    if (step) {
      if (e.key === 'ArrowLeft') shiftMonth(-step);
      if (e.key === 'ArrowRight') shiftMonth(step);
    }
  });
  $('#addBtn').addEventListener('click', () => openDialog());

  /* ---------- Tooltip ---------- */

  const tip = $('#tip');
  function showTip(text, x, y) {
    tip.textContent = text;
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    const left = Math.min(Math.max(8, x - r.width / 2), window.innerWidth - r.width - 8);
    const top = y - r.height - 14 < 8 ? y + 18 : y - r.height - 14;
    tip.style.transform = `translate(${left}px, ${top}px)`;
  }
  function hideTip() { tip.hidden = true; document.querySelectorAll('.hovered').forEach((n) => n.classList.remove('hovered')); }
  document.addEventListener('pointermove', (e) => {
    const el = e.target.closest && e.target.closest('[data-tip]');
    if (el && el.dataset.tip) {
      if (!el.classList.contains('hovered')) { hideTip(); el.classList.add('hovered'); }
      showTip(el.dataset.tip, e.clientX, e.clientY);
    } else if (!tip.hidden) hideTip();
  });
  window.addEventListener('scroll', hideTip, { passive: true });

  /* ---------- Toast ---------- */

  const toastEl = $('#toast');
  let toastTimer;
  function toast(msg, actionLabel, onAction) {
    clearTimeout(toastTimer);
    toastEl.innerHTML = `<span>${esc(msg)}</span>${actionLabel ? `<button>${esc(actionLabel)}</button>` : ''}`;
    if (actionLabel) toastEl.querySelector('button').onclick = () => { onAction(); toastEl.classList.remove('show'); };
    toastEl.classList.add('show');
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), actionLabel ? 5000 : 2500);
  }

  /* ---------- Boot ---------- */

  let resizeTimer, lastW = window.innerWidth;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (Math.abs(window.innerWidth - lastW) > 40 && !dlg.open && ['summary', 'year'].includes(currentRoute())) { lastW = window.innerWidth; render(); } }, 200);
  });
  window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });

  /* ---------- Live updates from other devices ---------- */

  let remoteTimer;
  /** Re-render after a remote change without stealing focus from an input or closing the dialog. */
  function scheduleRender() {
    clearTimeout(remoteTimer);
    remoteTimer = setTimeout(() => {
      const typing = document.activeElement && view.contains(document.activeElement) && document.activeElement.matches('input, textarea, select');
      if (dlg.open || typing) { pendingRender = true; return; }
      render();
    }, 150);
  }
  dlg.addEventListener('close', () => { if (pendingRender) render(); });
  view.addEventListener('focusout', () => setTimeout(() => {
    if (pendingRender && !(document.activeElement && view.contains(document.activeElement))) render();
  }, 0));
  Cloud.onRemoteChange(scheduleRender);
  Cloud.onStatus(() => {
    paintSyncBadge();
    const n = $('.account-row .small');
    if (n) n.textContent = syncText() + (Cloud.pendingCount() ? ` · รอส่ง ${Cloud.pendingCount()} รายการ` : '');
  });
  Cloud.onAuth(async (event) => {
    if (event === 'password-recovery') {
      const pw = prompt('ตั้งรหัสผ่านใหม่ (อย่างน้อย 6 ตัวอักษร)');
      if (pw) { try { await Cloud.updatePassword(pw); toast('ตั้งรหัสผ่านใหม่แล้ว'); } catch (err) { toast(err.message); } }
    }
    scheduleRender();
  });
  $('#syncBadge').addEventListener('click', () => { location.hash = '#/settings'; });

  Cloud.init().catch((e) => console.error('Cloud init failed', e)).finally(render);

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    // Pick up a new version without the person having to refresh twice: check when the app comes back
    // into view, and reload once the new worker takes over (after any open form is closed).
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    const reloadNow = () => { if (!reloading) { reloading = true; location.reload(); } };
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) return;
      const open = [dlg, iconDlg].find((d) => d.open);
      if (open) open.addEventListener('close', reloadNow, { once: true }); else reloadNow();
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    }).catch(() => {});
  }
})();
