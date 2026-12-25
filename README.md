# dsh-plugin-reviewer-mode

DeepSeek Harness（DSH）「审查者模式」一体化插件 —— 把 **QA 交付质量门禁**（qa-review）做成可开关的硬约束。

## 这是什么

产出文件类任务（文档 / 网页 / 代码 / 数据等）交付用户前，强制走三步门禁：

1. **先写验收单**（`qa/<任务名>.acceptance.md`）：需求背景 + 逐条可判定验收条款 + 成品路径；
2. **独立审查**：由独立审查者按 `qa-review` 技能 SOP 审查（不得自查自过），含视觉验收（Office 逐页渲染读图、网页真实浏览器截图）；
3. **PASS 才交付**：FAIL 出返工单，修复复审全清零后连同审查报告一起交付。

插件一体化包含五个部分：

| 组成 | 说明 |
| --- | --- |
| 写入硬拦截 guard | 服务端拦截写入，未走门禁流程时阻断交付（通过 bundle patch 挂载） |
| `reviewer_mode` 工具 | 会话级开关：`status / enable / disable / enableGlobal / disableGlobal` |
| 设置页可视化 | Web 客户端注入（settings + conversation），设置页/composer 直接开关 |
| `qa-review` 技能 | 独立质量审查者 SOP：验收单逐条核对、自动化验证、截图视觉检查、PASS/FAIL + 返工单 |
| QA 审查官预设 | 用于派发独立审查子代理 |

豁免机制：`~/.dsh/reviewer-mode.json` 的 `enabled` 字段与会话级覆盖；用户明说的单点小修可跳过门禁。

## 安装

要求 DSH >= 0.3.0-rc.1（`engines.dsh`）。

```bash
git clone https://github.com/XJPeng12/dsh-plugin-reviewer-mode.git
```

然后两步：

1. **落位配套组件**：`powershell -File .\install.ps1`——把 qa-review 技能复制到 `~/.dsh/skills/qa-review/`，把 QA 审查官预设复制到 `~/.dsh/presets/qa-reviewer-preset/`（跟随 DSH 主目录，无盘符依赖；路径可用 `-DshHome` / `-PresetTarget` 参数覆盖）；
2. **安装插件本体**：在 DSH 中以本地 bundle 方式安装 `<clone>/bundle` 目录（插件管理页导入，或通过插件管理工具 `install_bundle` 指向该路径）。

装好后说一句「打开审查者模式」，或调用 `reviewer_mode enableGlobal` 开启门禁。

## 使用

- **会话内开关**：对 Agent 说「打开/关闭审查者模式」，或直接调用 `reviewer_mode` 工具；
- **全局默认**：`reviewer_mode` 工具的 `enableGlobal / disableGlobal`，未单独覆盖的会话跟随全局；
- **设置页**：DSH 设置页「审查者模式」面板可视化开关；
- **门禁生效标志**：`~/.dsh/AGENTS.md` 中的 `<!-- QA-GATE:START/END -->` 段由本插件管理，请勿手工编辑。

## 目录结构

```
skills/qa-review/SKILL.md  # qa-review 技能（独立审查者 SOP，install.ps1 落位）
preset/                    # QA 审查官预设（cordis.patch.yml + package.json，install.ps1 落位）
install.ps1                # 一键部署脚本（技能 + 预设落位）
bundle/
├── package.json      # @local/reviewer-mode，dsh.client 注入 + cordis.patch.yml bundle patch
├── index.js          # 服务端：guard 拦截 + reviewer_mode 工具 + 门禁规则注入
├── client.js         # Web 客户端：设置页 / composer 可视化
├── cordis.patch.yml  # bundle patch：guard 挂载点
├── icon.svg          # 插件图标
└── pnpm-lock.yaml
```

## 配置（可选）

在 profile 的 patch 层为 `include:reviewer-mode` 覆写 cordis 入口配置：

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `route` | `/reviewer-mode-config` | 设置页同源 API 路径 |
| `exemptDirs` | `[]` | 追加豁免**目录**：这些目录下的写入不触发验收单检查（新机器适配用） |
| `exemptExact` | `[]` | 追加豁免**文件**（精确路径） |

内置豁免（无需配置）：DSH 主目录、用户主目录、插件自身目录；另保留历史机器的固定路径（其他机器不存在、无副作用）。

## 版本

- v3.1.1
  - 预设落位默认目录改为 `~/.dsh/presets/qa-reviewer-preset/`（跟随 DSH 主目录，跨机器可移植；旧 E 盘路径仅作状态检测回退）；
  - guard 豁免区去除硬编码依赖：内置插件自身目录（可移植），历史固定路径保留兼容本机，支持 cordis 配置 `exemptDirs` / `exemptExact` 追加。
- v3.1.0
  - 验收单强化：用户指定技能/规范中的规则（如 Word 编辑规则）必须逐条转化为验收条款并注明来源；
  - 修复 `reviewer_mode` 工具 `output.render` 位置错误导致的 `userRender is not a function`；
  - 修复 systemPrompt 门禁规则注入引用未定义 `RULES_TEXT` 而静默失效的问题；
  - 清理 v2 遗留引用（qa-gate-v2 hooks、`.dsh/qa-gate.json` 旧开关路径，改为实际的 `~/.dsh/reviewer-mode.json`）；
  - qa-review 技能与预设随仓库分发，`install.ps1` 一键落位。
- v3.0.0（一体化版本，原 qa-gate / qa-gate-ui 拆分组件已合并）
