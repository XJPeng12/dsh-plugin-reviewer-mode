/**
 * Client half of 审查者模式 (@local/reviewer-mode) v3.1.0
 *
 * Registers a settings page ("审查者模式") and a composer toolbar toggle:
 *   - Settings page: 门禁状态卡 + 全局默认开关 + 按会话覆盖列表（POST /reviewer-mode-config）
 *   - Composer toggle: 只控制当前会话的门禁（inject(sessionId) 由宿主注入；不影响其他会话与全局默认）
 *
 * Styles use only --dsw-alias-* theme tokens so light/dark follows the host.
 */
window.__ModuleLoader__.load({
  id: '@local/reviewer-mode',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const ROUTE_PATH = '/reviewer-mode-config';

    const T = {
      zh: {
        label: '审查者模式',
        intro: '交付质量门禁：产出文件的任务需先写验收单（qa/ 目录）、经独立审查 PASS 后才交付。开启后硬拦截会对新会话的成品写入生效（qa/ 子目录与豁免区不受限）。',
        stateOn: '门禁生效中',
        stateOff: '门禁已关闭',
        globalTitle: '全局默认（新会话跟随）',
        on: '开启门禁',
        off: '关闭门禁',
        sessionsTitle: '按会话覆盖',
        sessionsHint: '列表为近期会话；每行可单独开关，互不影响其他会话。「跟随全局」表示删除该会话的单独设置。',
        followGlobal: '跟随全局',
        sessionOn: '开启',
        sessionOff: '关闭',
        live: '进行中',
        untitled: '(未命名会话)',
        componentsTitle: '组件状态',
        compAgents: 'AGENTS.md 门禁规则',
        compSkill: 'qa-review 审查技能',
        compPreset: 'QA 审查官预设',
        compHooks: '硬拦截（对新会话生效）',
        installed: '已安装',
        missing: '未安装',
        saving: '应用中…',
        loadError: '加载失败',
        retry: '重试',
        empty: '（暂无会话记录）',
      },
      en: {
        label: 'Reviewer Mode',
        intro: 'Delivery quality gate: file-producing tasks need an acceptance sheet (qa/ folder) and an independent review PASS before delivery. When enabled, the hard hook applies to new sessions (qa/ subtree and exempt areas stay unrestricted).',
        stateOn: 'Gate active',
        stateOff: 'Gate off',
        globalTitle: 'Global default (new sessions follow)',
        on: 'Enable gate',
        off: 'Disable gate',
        sessionsTitle: 'Per-session overrides',
        sessionsHint: 'Recent sessions; toggle each one independently. "Follow global" removes the per-session override.',
        followGlobal: 'Follow global',
        sessionOn: 'On',
        sessionOff: 'Off',
        live: 'live',
        untitled: '(untitled session)',
        componentsTitle: 'Components',
        compAgents: 'AGENTS.md gate rule',
        compSkill: 'qa-review skill',
        compPreset: 'QA reviewer preset',
        compHooks: 'Hard hook (new sessions)',
        installed: 'installed',
        missing: 'missing',
        saving: 'applying…',
        loadError: 'Failed to load',
        retry: 'Retry',
        empty: '(no session records)',
      },
    };

    const CSS = [
      '.qag-page{display:flex;flex-direction:column;gap:16px;padding:4px 2px 24px;max-width:640px}',
      '.qag-card{display:flex;flex-direction:column;gap:12px;padding:16px;border-radius:10px;',
      'background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1)}',
      '.qag-intro{font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary)}',
      '.qag-title{font-size:13px;font-weight:700;color:var(--dsw-alias-label-primary)}',
      '.qag-state{display:flex;align-items:center;gap:10px}',
      '.qag-dot{width:10px;height:10px;border-radius:99px;background:var(--dsw-alias-state-success-primary)}',
      '.qag-dot.off{background:var(--dsw-alias-state-error-primary)}',
      '.qag-state-text{font-size:14px;font-weight:700}',
      '.qag-comps{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.qag-comp-row{display:flex;justify-content:space-between;gap:8px}',
      '.qag-btn{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:600;',
      'color:var(--dsw-alias-brand-primary);padding:7px 16px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1)}',
      '.qag-btn:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.qag-btn:disabled{opacity:.45;cursor:default}',
      '.qag-ok{font-size:12px;color:var(--dsw-alias-state-success-primary)}',
      '.qag-err{font-size:13px;color:var(--dsw-alias-state-error-primary)}',
      /* composer 工具行 toggle（与「完全权限」并排） */
      '.qag-chip{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:7px;font-size:12px;',
      'color:var(--dsw-alias-label-secondary);padding:4px 8px;border-radius:8px}',
      '.qag-chip:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
      '.qag-chip:disabled{opacity:.5;cursor:default}',
      '.qag-chip-label{font-weight:600;white-space:nowrap}',
      '.qag-switch{position:relative;display:inline-block;width:30px;height:16px;border-radius:99px;',
      'background:var(--dsw-alias-border-l1);transition:background .15s;vertical-align:middle}',
      '.qag-switch.on{background:var(--dsw-alias-state-success-primary)}',
      '.qag-knob{position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:99px;background:#fff;',
      'box-shadow:0 1px 2px rgba(0,0,0,.25);transition:left .15s}',
      '.qag-switch.on .qag-knob{left:16px}',
      /* composer dock 版（会话下拉+滑块，备用形态） */
      '.qag-dock{display:inline-flex;align-items:center;gap:8px;padding:2px 4px}',
      '.qag-dock-sel{all:unset;cursor:pointer;max-width:180px;font-size:11.5px;color:var(--dsw-alias-label-secondary);',
      'padding:3px 8px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1)}',
      '.qag-dock-hint{font-size:11px;color:var(--dsw-alias-label-secondary)}',
      '.qag-dock-btn{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:7px;font-size:12px;',
      'color:var(--dsw-alias-label-secondary);padding:3px 8px;border-radius:8px}',
      '.qag-dock-btn .qag-chip-label{font-weight:600;white-space:nowrap}',
      '.qag-dock-btn .qag-switch{position:relative;display:inline-block;width:28px;height:15px;border-radius:99px;',
      'background:var(--dsw-alias-border-l1);transition:background .15s;vertical-align:middle}',
      '.qag-dock-btn .qag-switch.on{background:var(--dsw-alias-state-success-primary)}',
      '.qag-dock-btn .qag-knob{position:absolute;top:1.5px;left:2px;width:12px;height:12px;border-radius:99px;background:#fff;',
      'box-shadow:0 1px 2px rgba(0,0,0,.25);transition:left .15s}',
      '.qag-dock-btn .qag-switch.on .qag-knob{left:14px}',
    ].join('');

    const DOCK_CSS = [
      '.qag-dock{display:inline-flex;align-items:center;gap:8px;padding:2px 4px}',
      '.qag-dock-sel{all:unset;cursor:pointer;max-width:180px;font-size:11.5px;color:var(--dsw-alias-label-secondary);',
      'padding:3px 8px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1)}',
      '.qag-dock-sel:hover{color:var(--dsw-alias-label-primary)}',
      '.qag-dock-hint{font-size:11px;color:var(--dsw-alias-label-secondary)}',
      '.qag-dock-btn{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:7px;font-size:12px;',
      'color:var(--dsw-alias-label-secondary);padding:3px 8px;border-radius:8px}',
      '.qag-dock-btn:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
      '.qag-dock-btn:disabled{opacity:.5;cursor:default}',
      '.qag-dock-btn .qag-chip-label{font-weight:600;white-space:nowrap}',
      '.qag-dock-btn .qag-switch{position:relative;display:inline-block;width:28px;height:15px;border-radius:99px;',
      'background:var(--dsw-alias-border-l1);transition:background .15s;vertical-align:middle}',
      '.qag-dock-btn .qag-switch.on{background:var(--dsw-alias-state-success-primary)}',
      '.qag-dock-btn .qag-knob{position:absolute;top:1.5px;left:2px;width:12px;height:12px;border-radius:99px;background:#fff;',
      'box-shadow:0 1px 2px rgba(0,0,0,.25);transition:left .15s}',
      '.qag-dock-btn .qag-switch.on .qag-knob{left:14px}',
    ].join('');

    function langOf(ctx) {
      try {
        const snap = ctx.locale && ctx.locale.getSnapshot ? ctx.locale.getSnapshot() : null;
        const id = (snap && (snap.active || snap.locale || snap.id || snap.current)) || '';
        return typeof id === 'string' && id.toLowerCase().startsWith('en') ? 'en' : 'zh';
      } catch { return 'zh'; }
    }

    /* ---------- 会话门禁状态缓存：切换会话时先按上次已知状态秒渲染，再后台校准 ---------- */

    const STATE_CACHE_KEY = 'qag.gateCache.v1';

    function cacheRead() {
      try {
        const raw = localStorage.getItem(STATE_CACHE_KEY);
        const obj = raw ? JSON.parse(raw) : null;
        return obj && typeof obj === 'object'
          ? { global: typeof obj.global === 'string' ? obj.global : null, sessions: (obj.sessions && typeof obj.sessions === 'object') ? obj.sessions : {} }
          : { global: null, sessions: {} };
      } catch { return { global: null, sessions: {} }; }
    }

    function cacheWrite(mutate) {
      try {
        const c = cacheRead();
        mutate(c);
        localStorage.setItem(STATE_CACHE_KEY, JSON.stringify(c));
      } catch { /* localStorage 不可用时退化为无缓存行为 */ }
    }

    function cachedFor(sessionId) {
      const c = cacheRead();
      return (sessionId && c.sessions[sessionId]) || c.global || null;
    }

    /* ---------- Settings 页（全局默认 + 会话覆盖） ---------- */

    function GatePage(props) {
      const ctx = props.ctx;
      const lang = langOf(ctx);
      const t = T[lang] || T.zh;
      const [state, setState] = React.useState({ phase: 'loading', message: null });
      const [gate, setGate] = React.useState(null);
      const [sessions, setSessions] = React.useState([]);
      const [busy, setBusy] = React.useState(false);
      const [saved, setSaved] = React.useState(false);

      const load = React.useCallback(async () => {
        setState({ phase: 'loading', message: null });
        try {
          const res = await fetch(ROUTE_PATH, { cache: 'no-store' });
          const body = await res.json();
          if (body && body.ok === true) {
            setGate(body.gate || null);
            setSessions(Array.isArray(body.sessions) ? body.sessions : []);
            setState({ phase: 'ready', message: null });
          } else {
            setState({ phase: 'error', message: (body && body.error) || t.loadError });
          }
        } catch { setState({ phase: 'error', message: t.loadError }); }
      }, [t]);

      React.useEffect(() => { load(); }, [load]);

      const post = async (bodyObj) => {
        setBusy(true); setSaved(false);
        try {
          const res = await fetch(ROUTE_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(bodyObj),
          });
          const body = await res.json().catch(() => null);
          if (body && body.ok === true) {
            setGate(body.gate || null);
            if (Array.isArray(body.sessions)) setSessions(body.sessions);
            setSaved(true);
          } else {
            setState({ phase: 'ready', message: (body && body.error) || t.loadError });
          }
        } catch { setState({ phase: 'ready', message: t.loadError }); }
        setBusy(false);
      };

      const enabled = !!(gate && gate.enabled);
      const comps = gate && gate.components ? gate.components : {};

      const sessionRow = (s) => {
        const seg = [
          ['default', t.followGlobal], ['on', t.sessionOn], ['off', t.sessionOff],
        ].map(([val, label]) =>
          h('button', {
            key: val,
            className: (s.override === val || (val === 'default' && s.override === null) ? 'sel' : ''),
            disabled: busy,
            onClick: () => post({ sessionId: s.sessionId, gate: val }),
          }, label),
        );
        const name = typeof s.title === 'string' && s.title ? s.title : (typeof s.cwd === 'string' && s.cwd ? s.cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop() : s.sessionId);
        return h('div', { className: 'qag-srow', key: s.sessionId },
          h('span', { className: 'qag-srow-name' }, name + (s.live ? '  ●' + t.live : '')),
          h('span', { className: 'qag-tag ' + (s.gate === 'on' ? 'on' : 'off') }, s.gate === 'on' ? t.sessionOn : t.sessionOff),
          h('span', { className: 'qag-seg' }, seg),
        );
      };

      return h('div', { className: 'qag-page' },
        h('style', null, CSS),
        h('div', { className: 'qag-card' },
          h('div', { className: 'qag-intro' }, t.intro),
          state.phase === 'error'
            ? h('div', { className: 'qag-err' }, state.message,
                h('button', { className: 'qag-btn', style: { marginLeft: 10 }, onClick: load }, t.retry))
            : null,
          h('div', { className: 'qag-state' },
            h('span', { className: 'qag-dot' + (enabled ? '' : ' off') }),
            h('span', { className: 'qag-state-text' }, enabled ? t.stateOn : t.stateOff),
            busy ? h('span', { className: 'qag-hint' }, t.saving) : null,
            saved ? h('span', { className: 'qag-ok' }, '✓') : null,
          ),
          h('div', { className: 'qag-comps' },
            h('div', { className: 'qag-comp-row' }, h('span', null, t.compAgents), h('span', null, comps.agentsRule || '')),
            h('div', { className: 'qag-comp-row' }, h('span', null, t.compSkill), h('span', null, comps.skill || '')),
            h('div', { className: 'qag-comp-row' }, h('span', null, t.compPreset), h('span', null, comps.preset || '')),
            h('div', { className: 'qag-comp-row' }, h('span', null, t.compHooks), h('span', null, comps.hooks || '')),
          ),
          enabled
            ? h('button', { className: 'qag-btn', disabled: busy, onClick: () => post({ enabled: false }) }, t.off)
            : h('button', { className: 'qag-btn primary', disabled: busy, onClick: () => post({ enabled: true }) }, t.on),
        ),
        h('div', { className: 'qag-card' },
          h('div', { className: 'qag-title' }, t.sessionsTitle),
          h('div', { className: 'qag-hint' }, t.sessionsHint),
          sessions.length === 0
            ? h('div', { className: 'qag-empty' }, t.empty)
            : h('div', { className: 'qag-sessions' }, sessions.map(sessionRow)),
        ),
      );
    }

    /* ---------- composer 工具行 toggle：只控制当前会话的门禁 ---------- */

    function QaGateDock(props) {
      const sessionId = props.sessionId;
      const [effective, setEffective] = React.useState(null); // 'on' | 'off' | null(未知)
      const [loading, setLoading] = React.useState(true);

      const refresh = React.useCallback(() => {
        return fetch(ROUTE_PATH, { cache: 'no-store' })
          .then((r) => r.json())
          .then((b) => {
            if (!b || b.ok !== true) return;
            const row = (b.sessions || []).find((s) => s.sessionId === sessionId);
            const g = row ? (row.override ?? (b.gate && b.gate.enabled ? 'on' : 'off')) : (b.gate && b.gate.enabled ? 'on' : 'off');
            setEffective(g);
          })
          .catch(() => {});
      }, [sessionId]);

      React.useEffect(() => {
        refresh();
        const timer = setInterval(refresh, 15000);
        return () => clearInterval(timer);
      }, [sessionId, refresh]);

      const flip = () => {
        if (loading) return;
        const target = effective === 'on' ? 'off' : 'on';
        fetch(ROUTE_PATH, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId: sessionId, gate: target }),
        })
          .then((r) => r.json())
          .then(() => { setEffective(target); })
          .catch(() => {});
      };

      const on = effective === 'on';
      return h('button', {
        type: 'button',
        className: 'qag-chip',
        title: on
          ? '审查者模式：本会话开启中，点击关闭（仅本会话，不影响其他会话与全局默认）'
          : '审查者模式：本会话已关闭，点击开启（仅本会话）',
        disabled: loading,
        onClick: flip,
      },
        h('span', { className: 'qag-chip-label' }, '审查者模式'),
        h('span', { className: 'qag-switch' + (on ? ' on' : '') },
          h('span', { className: 'qag-knob' }),
        ),
      );
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        /* 全局样式注入一次（Settings 页 + composer 控件共用） */
        try {
          const styleEl = document.createElement('style');
          styleEl.textContent = CSS + '\n' + DOCK_CSS;
          document.head.appendChild(styleEl);
          ctx.on('dispose', () => { try { styleEl.remove(); } catch (e) {} });
        } catch (e) {}

        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            {
              name: 'settings.section',
              id: 'reviewer-mode',
              order: 32,
              label: () => (langOf(ctx) === 'en' ? T.en.label : T.zh.label),
            },
            function QaGatePage(props) {
              return h(GatePage, { ...props, ctx });
            },
          ),
        );

        /* composer 工具行 toggle：只控制当前会话的门禁（全局默认开关在设置页） */
        ctx.slots.inject('conversation.input.left', () =>
          ctx.slots.register(
            {
              name: 'conversation.input.left',
              id: 'reviewer-mode',
              order: 50,
              inject: (sessionId) => ({ sessionId: sessionId }),
            },
            function QaGateToggle(props) {
              const sessionId = props.sessionId;
              const [effective, setEffective] = React.useState(() => cachedFor(sessionId));
              const [busy, setBusy] = React.useState(false);

              const refresh = React.useCallback(() => {
                return fetch(ROUTE_PATH, { cache: 'no-store' })
                  .then((r) => r.json())
                  .then((b) => {
                    if (!b || b.ok !== true) return;
                    const global = b.gate && b.gate.enabled ? 'on' : 'off';
                    // 优先读原始覆盖映射（不依赖会话清单服务），无覆盖时跟随全局
                    const override = sessionId && b.overrides ? b.overrides[sessionId] : undefined;
                    const g = override === 'on' || override === 'off' ? override : global;
                    cacheWrite((c) => { c.global = global; if (sessionId) c.sessions[sessionId] = g; });
                    setEffective(g);
                  })
                  .catch(() => {});
              }, [sessionId]);

              React.useEffect(() => {
                setEffective(cachedFor(sessionId)); // 会话切换：先按缓存稳住显示，再由 refresh 校准
                refresh();
                const timer = setInterval(refresh, 15000);
                return () => clearInterval(timer);
              }, [sessionId, refresh]);

              const flip = () => {
                if (busy || !sessionId) return;
                const target = effective === 'on' ? 'off' : 'on';
                setEffective(target); // 乐观更新 + 写缓存，切换会话也立即看到
                cacheWrite((c) => { c.sessions[sessionId] = target; });
                setBusy(true);
                fetch(ROUTE_PATH, {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ sessionId: sessionId, gate: target }),
                })
                  .then((r) => r.json())
                  .then(() => { refresh(); })
                  .catch(() => {})
                  .finally(() => { setBusy(false); });
              };

              const on = effective === 'on';
              return h('button', {
                type: 'button',
                className: 'qag-chip',
                title: on
                  ? '审查者模式：本会话开启中，点击关闭（仅本会话，不影响其他会话与全局默认）'
                  : '审查者模式：本会话已关闭，点击开启（仅本会话）',
                disabled: busy,
                onClick: flip,
              },
                h('span', { className: 'qag-chip-label' }, '审查者模式'),
                h('span', { className: 'qag-switch' + (on ? ' on' : '') },
                  h('span', { className: 'qag-knob' }),
                ),
              );
            },
          ),
        );
      },
    };
  },
});
