/**
 * 审查者模式一体化插件 (@local/reviewer-mode) v3.0.0 — Host half
 *
 * 能力（安装即生效，卸载即全部消失）：
 * 1. 硬拦截 guard：ctx.tools.guard 同步拦截 Write/Edit 类工具——reviewer-mode 开启时，
 *    会话工作目录 qa/ 下无验收单则拒绝（deny 原因回传模型）。支持每会话覆盖。
 * 2. reviewer_mode 工具：会话内一句话控制当前会话门禁（status/enable/disable）与全局（enableGlobal/disableGlobal）。
 * 3. /reviewer-mode-config route：设置页同源 API（GET 状态/会话清单，POST 全局与会话覆盖）。
 * 4. 门禁规则注入：ctx.systemPrompt.section 动态注入门禁规则（enabled 实时判定，关闭时为空文本）。
 * 5. 会话登记：写入类调用登记 knownSessions（设置页/下拉列出）。
 *
 * 数据模型（~/.dsh/qa-gate.json）：
 *   { enabled, sessions: {"<id>": "on"|"off"}, knownSessions: {"<id>": {cwd,firstSeen,lastSeen}} }
 * 生效判定：sessions[id] 覆盖优先（off=放行/on=强制），否则跟随 enabled。
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { defineTool } from "@deepseek-ai/dsh-tools";

export const name = "reviewer-mode";
export const inject = ["tools", "webServer", "profileContext", "sessionQuery", "systemPrompt"];

const ROUTE_DEFAULT = "/reviewer-mode-config";
const START = "<!-- QA-GATE:START";
const END = "<!-- QA-GATE:END -->";
const OFF_MARK = "<!-- QA-GATE disabled. 由 审查者模式插件管理；设置页或 reviewer_mode 工具可重新开启 -->";
const MAX_BODY_BYTES = 16 * 1024;
const WRITE_TOOLS = /^(write|edit|str_replace_editor|str-replace-editor|multi_edit|notebook_edit)$/i;
const LOOPBACK_HOST = /^(?:127(?:\.\d{1,3}){3}|localhost|\[::1\])(?::\d{1,5})?$/i;

/** 内置门禁条款段：AGENTS.md 备份缺失时的恢复来源；systemPrompt 注入共用。 */
const DEFAULT_SECTION = `<!-- QA-GATE:START（本段由 审查者模式插件管理，勿手工编辑；开关：设置页「审查者模式」或 reviewer_mode 工具） -->
## 交付质量门禁（qa-review）

> 生效开关：\`~/.dsh/reviewer-mode.json\` 的 \`enabled\` 字段与会话级覆盖（审查者模式设置页）。读到 \`"enabled": false\` 或本会话被单独关闭时，门禁对该会话豁免。

6. 任何**产出文件的任务**（文档、网页、代码、脚本、数据、图表等），交付用户前必须走三步门禁：
   - **先写验收单**：\`qa/<任务名>.acceptance.md\`（放任务工作目录），内容含需求背景（保留用户关键原话）、逐条可判定的验收条款（内容正确性 + 格式显示 + 交互行为）、成品路径；**用户指定技能/规范中的规则（如 Word 编辑规则、团队模板约定）必须逐条转化为验收条款并注明来源**；标准不明时先起草并请用户确认，不得在标准模糊时开写或开验。
   - **独立审查**：实现完成后由独立审查者按 \`qa-review\` 技能 SOP 审查（子代理/preset 会话均可，不得自查自过）。审查含视觉验收：Office 文档用 office 渲染逐页读图检查排版格式，网页用真实浏览器截图读图检查文字/布局/交互。
   - **PASS 才交付**：FAIL 时按返工单修复并复审，全清零后连同审查报告一起交付。
7. 审查者纪律：不轻信执行者自我报告、不修改被审产物、结论必须附可复现证据（截图/命令输出/行号）。
8. 豁免：用户明说的单点小修可跳过门禁；用户随时可要求对任何成品启动 qa-review 审查。

<!-- QA-GATE:END -->`;

/* ---------- 路径解析 ---------- */

function resolveProfileDir(ctx) {
	const fromEnv = process.env.DSH_PROFILE_DIR;
	if (typeof fromEnv === "string" && fromEnv.length > 0) return fromEnv;
	const profileName = process.env.DSH_PROFILE || "desktop";
	const fallback = join(homedir(), ".dsh", "profiles", profileName);
	return existsSync(fallback) ? fallback : undefined;
}

function resolveDshHome(ctx) {
	const profileDir = resolveProfileDir(ctx);
	if (profileDir) {
		const up2 = dirname(dirname(profileDir));
		if (basename(up2) === ".dsh") return up2;
	}
	return join(homedir(), ".dsh");
}

function paths(ctx) {
	const dsh = resolveDshHome(ctx);
	return {
		dsh,
		agents: join(dsh, "AGENTS.md"),
		switchFile: join(dsh, "reviewer-mode.json"),
		sectionFile: join(dsh, "reviewer-mode.section.md"),
		skill: join(dsh, "skills", "qa-review", "SKILL.md"),
		// 预设落位默认目录：跟随 DSH 主目录（跨机器可用）；旧版固定 E 盘路径仅作兼容回退
		preset: join(dsh, "presets", "qa-reviewer-preset", "cordis.patch.yml"),
		presetLegacy: "E:/deepseek/qa-reviewer-preset/cordis.patch.yml",
	};
}

function currentBundleDir() {
	try { return dirname(fileURLToPath(import.meta.url)); } catch { return undefined; }
}

/* ---------- 门禁模型 ---------- */

function readGate(ctx) {
	const p = paths(ctx);
	const model = { enabled: true, sessions: {}, knownSessions: {} };
	try {
		const raw = JSON.parse(readFileSync(p.switchFile, "utf8"));
		if (typeof raw.enabled === "boolean") model.enabled = raw.enabled;
		if (raw.sessions && typeof raw.sessions === "object") model.sessions = raw.sessions;
		if (raw.knownSessions && typeof raw.knownSessions === "object") model.knownSessions = raw.knownSessions;
	} catch (e) {}
	return model;
}

function writeGate(ctx, model) {
	const p = paths(ctx);
	mkdirSync(dirname(p.switchFile), { recursive: true });
	writeFileSync(p.switchFile, JSON.stringify({
		enabled: model.enabled,
		sessions: model.sessions || {},
		knownSessions: model.knownSessions || {},
		updated: new Date().toISOString(),
	}, null, 2), "utf8");
}

function effectiveGate(model, sessionId) {
	const override = sessionId !== undefined && model.sessions ? model.sessions[sessionId] : undefined;
	if (override === "off") return "off";
	if (override === "on") return "on";
	return model.enabled ? "on" : "off";
}

function gateStatus(ctx) {
	const model = readGate(ctx);
	return {
		enabled: model.enabled,
		agentsSection: hasAgentsSection(readAgents(paths(ctx).agents)),
		components: {
			agentsRule: hasAgentsSection(readAgents(paths(ctx).agents)) || existsSync(paths(ctx).sectionFile) ? "installed" : "missing",
			skill: existsSync(paths(ctx).skill) ? "installed" : "missing",
			preset: [paths(ctx).preset, paths(ctx).presetLegacy].some((p) => existsSync(p)) ? "installed" : "missing",
		},
	};
}

function registerKnown(ctx, model, sessionId, cwd) {
	if (!sessionId) return;
	model.knownSessions = model.knownSessions || {};
	const now = new Date().toISOString();
	if (!model.knownSessions[sessionId]) model.knownSessions[sessionId] = { cwd: cwd || "", firstSeen: now, lastSeen: now };
	else model.knownSessions[sessionId].lastSeen = now;
}

function hasAcceptance(cwd) {
	try {
		const qaDir = join(cwd, "qa");
		return readdirSync(qaDir).some((f) => f.toLowerCase().endsWith(".acceptance.md"));
	} catch (e) { return false; }
}

/* ---------- AGENTS.md 软门禁段（跟随全局） ---------- */

function readAgents(p) { return existsSync(p) ? readFileSync(p, "utf8") : ""; }
function hasAgentsSection(t) { return t.includes(START) && t.includes(END); }

function setAgentsSection(ctx, on) {
	const p = paths(ctx);
	const t = readAgents(p.agents);
	if (on) {
		if (hasAgentsSection(t)) return;
		const backup = existsSync(p.sectionFile) ? readFileSync(p.sectionFile, "utf8").trimEnd() : DEFAULT_SECTION;
		const out = t.includes(OFF_MARK) ? t.replace(OFF_MARK, backup) : t.trimEnd() + "\n\n" + backup + "\n";
		writeFileSync(p.agents, out, "utf8");
	} else {
		if (!hasAgentsSection(t)) return;
		const s = t.indexOf(START), e = t.indexOf(END) + END.length;
		mkdirSync(dirname(p.sectionFile), { recursive: true });
		writeFileSync(p.sectionFile, t.slice(s, e) + "\n", "utf8");
		writeFileSync(p.agents, t.slice(0, s) + OFF_MARK + t.slice(e), "utf8");
	}
}

function setGlobal(ctx, enabled) {
	const model = readGate(ctx);
	model.enabled = enabled;
	setAgentsSection(ctx, enabled);
	writeGate(ctx, model);
}

/* ---------- 硬拦截 guard（同步；返回拒绝原因=deny，undefined=放行） ---------- */

function within(fp, dir) {
	const n = String(fp).replace(/\//g, "\\").toLowerCase();
	const d = String(dir).replace(/\//g, "\\").toLowerCase();
	return n.startsWith(d.endsWith("\\") ? d : d + "\\") || n === d;
}

function installGuard(ctx, dshHome, config = {}) {
	/* 豁免区三层：内置可移植项（DSH 主目录 / 用户主目录 / 插件自身目录）
	   + 历史机器固定路径（他机不存在、判空无害，保留以兼容本机开发流）
	   + cordis 配置追加（exemptDirs / exemptExact，见 README）。 */
	const bundleDir = currentBundleDir();
	const extraDirs = Array.isArray(config.exemptDirs) ? config.exemptDirs.filter((p) => typeof p === "string" && p.length > 0) : [];
	const extraExact = Array.isArray(config.exemptExact) ? config.exemptExact.filter((p) => typeof p === "string" && p.length > 0) : [];
	const exemptExact = ["E:\\env.md", ...extraExact];
	const exemptDirs = [
		dshHome,
		homedir(),
		...(bundleDir !== undefined ? [bundleDir] : []),
		"E:\\tools",
		"E:\\deepseek\\my-plugins",
		"E:\\deepseek\\qa",
		"E:\\deepseek\\qa-reviewer-preset",
		"E:\\deepseek\\qa-gate-v2",
		"E:\\deepseek\\qa-gate-kit",
		...extraDirs,
	];
	return ctx.tools.guard((execution) => {
		try {
			const model = readGate(ctx);
			const sessionId = execution.agent?.sessionId;
			const override = sessionId !== undefined ? model.sessions?.[sessionId] : undefined;
			if (override === "off") return undefined;
			if (model.enabled === false && override !== "on") return undefined;

			const tool = String(execution.name || "");
			if (!WRITE_TOOLS.test(tool)) return undefined;
			const args = execution.arguments || {};
			const fp = String(args.file_path || args.notebook_path || args.path || "");
			if (!fp) return undefined;
			for (const d of exemptExact) if (within(fp, d)) return undefined;
			for (const d of exemptDirs) if (within(fp, d)) return undefined;
			if (/[/\\]qa[/\\]/i.test(fp)) return undefined;

			/* 验收单就近判定：从写入目标目录向上最多 4 层找 qa/*.acceptance.md；
			   找到 → 放行；找不到 → 拒绝。不依赖运行时 cwd（0.3.x 的 Agent 对象不带 cwd 属性）。 */
			let hasAcceptance = false;
			{
				let dir = dirname(fp);
				for (let i = 0; i < 4 && dir; i++) {
					const qa = join(dir, "qa");
					try {
						if (existsSync(qa) && readdirSync(qa).some((f) => f.toLowerCase().endsWith(".acceptance.md"))) { hasAcceptance = true; break; }
					} catch (e) {}
					const parent = dirname(dir);
					if (parent === dir) break;
					dir = parent;
				}
			}
			if (hasAcceptance) return undefined;

			registerKnown(ctx, model, sessionId, cwd);
			writeGate(ctx, model);
			return "[审查者模式] 已拦截对成品文件的写入：当前工作目录缺少验收单。请先创建 qa/<任务名>.acceptance.md" +
				"（需求背景 + 逐条可判定验收条款 + 成品路径），请用户确认后再产出文件。写验收单到 qa/ 目录不受限。" +
				"临时关闭：设置页「审查者模式」或 reviewer_mode 工具 disableGlobal。";
		} catch (error) {
			try { ctx.logger?.warn?.(`${name}: guard 异常放行（fail-open）: ${String(error)}`); } catch (e2) {}
			return undefined;
		}
	});
}

/* ---------- 门禁规则注入 ---------- */

function installSection(ctx) {
	const section = {
		name: "qa-gate-rules",
		order: 40,
		interpolate: false,
		text: () => {
			try {
				const model = readGate(ctx);
			return effectiveGate(model, undefined) === "on" ? DEFAULT_SECTION : "";
			} catch (e) { return ""; }
		},
	};
	return ctx.systemPrompt.section(section);
}

/* ---------- reviewer_mode 工具 ---------- */

function installTool(ctx) {
	return ctx.tools.register(defineTool({
		name: "reviewer_mode",
		description: "查看或设置 QA 交付质量门禁。action=status 查看当前会话与全局状态；enable/disable 只影响当前会话；enableGlobal/disableGlobal 影响所有未单独覆盖的会话。",
		parameters: {
			action: { type: "string", required: true, description: "status | enable | disable | enableGlobal | disableGlobal" },
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					ok: { type: "boolean", required: true, description: "是否成功" },
					summary: { type: "string", required: true, description: "给模型阅读的状态总结" },
				},
			},
			render: (_args, value) => [{ type: "text", text: String(value?.summary ?? "") }],
		},
		execute: async (args, exec) => {
			const action = String(args?.action || "status");
			const sessionId = exec?.agent?.sessionId;
			const model = readGate(ctx);
			const effective = effectiveGate(model, sessionId);
			const sessionLine = sessionId !== undefined
				? `当前会话有效门禁: ${effective === "on" ? "开启" : "关闭"}${model.sessions?.[sessionId] ? "（会话级覆盖）" : "（跟随全局）"}`
				: "当前会话: 未知";
			if (action === "status") {
				return { ok: true, summary:
					`全局默认门禁: ${model.enabled ? "开启" : "关闭"}\n${sessionLine}\n` +
					"硬拦截对新会话生效；本会话关闭后写文件不再要求验收单。可视化控制：设置页「审查者模式」。" };
			}
			if (action === "enable" || action === "disable") {
				if (sessionId === undefined) return { ok: false, summary: "无法定位当前会话 ID，请改用设置页「审查者模式」操作。" };
				const fresh = readGate(ctx);
				fresh.sessions = fresh.sessions || {};
				fresh.sessions[sessionId] = action === "enable" ? "on" : "off";
				writeGate(ctx, fresh);
				return { ok: true, summary: `当前会话门禁已${action === "enable" ? "开启" : "关闭"}（不影响其他会话，硬拦截即时生效）。` };
			}
			if (action === "enableGlobal" || action === "disableGlobal") {
				setGlobal(ctx, action === "enableGlobal");
				return { ok: true, summary: `全局默认门禁已${action === "enableGlobal" ? "开启" : "关闭"}（未单独覆盖的会话跟随全局）。` };
			}
			return { ok: false, summary: "未知 action：" + action };
		},
	}));
}

/* ---------- 设置 API（route） ---------- */

async function sessionList(ctx, model) {
	const rows = [];
	try {
		let records = ctx.sessionQuery?.listSessions?.();
		if (records && typeof records.then === "function") records = await records;
		for (const record of Array.isArray(records) ? records : []) {
			const header = record?.header;
			const sessionId = typeof header?.id === "string" ? header.id : undefined;
			if (sessionId === undefined) continue;
			rows.push({
				sessionId,
				title: typeof header?.title === "string" && header.title.length > 0 ? header.title : "(未命名会话)",
				live: record?.live === true,
				gate: effectiveGate(model, sessionId),
				override: model.sessions?.[sessionId] ?? null,
			});
		}
	} catch (error) { ctx.logger?.warn?.(`${name}: 会话清单获取失败: ${String(error)}`); }
	const knownRows = Object.entries(model.knownSessions || {}).map(([sessionId, meta]) => ({
		sessionId,
		title: "(硬拦截登记) " + (meta?.cwd || ""),
		live: false,
		gate: effectiveGate(model, sessionId),
		override: model.sessions?.[sessionId] ?? null,
	}));
	const merged = new Map();
	for (const r of [...rows, ...knownRows]) {
		if (!merged.has(r.sessionId)) merged.set(r.sessionId, r);
		else { const cur = merged.get(r.sessionId); if (cur.live !== true && r.live === true) merged.set(r.sessionId, r); }
	}
	return [...merged.values()].sort((a, b) => Number(b.live) - Number(a.live) || a.title.localeCompare(b.title, "zh"));
}

function requestRejection(ctx, req) {
	const headers = req.headers ?? {};
	const host = String(headers.host ?? "");
	const loopback = LOOPBACK_HOST.test(host);
	const connection = ctx.get("connection");
	if (connection !== undefined && typeof connection.requestRejection === "function") {
		let rejection;
		try { rejection = connection.requestRejection(req); } catch { return 403; }
		if (rejection === undefined) return undefined;
		return rejection === 401 && loopback ? undefined : rejection;
	}
	if (!loopback) return 403;
	if (String(headers["sec-fetch-site"] ?? "") === "cross-site") return 403;
	const origin = headers.origin;
	if (origin !== undefined) {
		try { if (new URL(origin).host !== host) return 403; } catch { return 403; }
	}
	return undefined;
}

/* ---------- 生命周期 ---------- */

export function apply(ctx, rawConfig) {
	const config = { enabled: true, route: ROUTE_DEFAULT, ...(rawConfig ?? {}) };
	const dshHome = resolveDshHome(ctx);
	ctx.logger?.info?.(`${name}: 激活（route=${config.route}，dshHome=${dshHome}）`);

	const disposeTool = installTool(ctx);
	const disposeGuard = installGuard(ctx, dshHome, config);
	const disposeSection = installSection(ctx);

	let disposeRoute = null;
	const registerRoute = (attempt) => {
		try {
			disposeRoute = ctx.webServer.register({
				kind: "exact",
				path: config.route,
				async handler(req, res) {
					const rejection = requestRejection(ctx, req);
					if (rejection !== undefined) {
						res.writeHead(rejection, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
						res.end(JSON.stringify({ ok: false, error: rejection === 403 ? "forbidden" : "unauthorized" }));
						return;
					}
					if (req.method === "GET" || req.method === "HEAD") {
						const model = readGate(ctx);
						const body = JSON.stringify({ ok: true, enabled: model.enabled, gate: gateStatus(ctx), sessions: await sessionList(ctx, model), overrides: model.sessions || {} });
						res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
						res.end(body);
						return;
					}
					if (req.method === "POST") {
						let body = "";
						req.on("data", (chunk) => {
							body += chunk;
							if (body.length > MAX_BODY_BYTES) req.destroy();
						});
						req.on("end", async () => {
							try {
								const parsed = JSON.parse(body || "{}");
								if (typeof parsed.enabled === "boolean") setGlobal(ctx, parsed.enabled);
								else if (typeof parsed.sessionId === "string" && ["on", "off", "default"].includes(parsed.gate)) {
									const model = readGate(ctx);
									model.sessions = model.sessions || {};
									if (parsed.gate === "default") delete model.sessions[parsed.sessionId];
									else model.sessions[parsed.sessionId] = parsed.gate;
									writeGate(ctx, model);
								} else {
									res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
									res.end(JSON.stringify({ ok: false, error: "body 需要 { enabled } 或 { sessionId, gate }" }));
									return;
								}
								const fresh = readGate(ctx);
								res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
								res.end(JSON.stringify({ ok: true, enabled: fresh.enabled, gate: gateStatus(ctx), sessions: await sessionList(ctx, fresh), overrides: fresh.sessions || {} }));
							} catch (error) {
								res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
								res.end(JSON.stringify({ ok: false, error: String(error) }));
							}
						});
						return;
					}
					res.writeHead(405, { "content-type": "application/json; charset=utf-8" });
					res.end(JSON.stringify({ ok: false, error: "method not allowed" }));
				},
			});
			ctx.logger?.info?.(`${name}: 设置路由已注册 ${config.route}`);
		} catch (error) {
			if (attempt < 10) {
				setTimeout(() => registerRoute(attempt + 1), 1000);
			} else {
				ctx.logger?.warn?.(`${name}: 设置路由注册失败: ${String(error)}`);
			}
		}
	};
	registerRoute(1);

	return () => {
		for (const d of [disposeTool, disposeGuard, disposeSection, disposeRoute]) {
			try { if (typeof d === "function") d(); } catch (e) {}
		}
	};
}
