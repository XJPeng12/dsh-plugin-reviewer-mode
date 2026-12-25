# reviewer-mode 一键部署（bundle 之外的配套组件落位）
# 用法：在仓库根目录执行  powershell -File .\install.ps1
# 可选参数：-DshHome <DSH 主目录>  -PresetTarget <预设安装目录>
param(
    [string]$DshHome = "$HOME\.dsh",
    [string]$PresetTarget = ""
)
$ErrorActionPreference = "Stop"
$repoRoot = $PSScriptRoot

# 预设默认落位：跟随 DSH 主目录（跨机器通用），不再依赖任何盘符
if ([string]::IsNullOrWhiteSpace($PresetTarget)) {
    $PresetTarget = Join-Path $DshHome "presets\qa-reviewer-preset"
}

# 1) qa-review 技能 -> <DshHome>\skills\qa-review\SKILL.md
$skillSrc = Join-Path $repoRoot "skills\qa-review\SKILL.md"
$skillDir = Join-Path $DshHome "skills\qa-review"
New-Item -Path $skillDir -ItemType Directory -Force | Out-Null
Copy-Item $skillSrc (Join-Path $skillDir "SKILL.md") -Force
Write-Host "[ok] qa-review 技能 -> $skillDir\SKILL.md"

# 2) QA 审查官预设 -> <PresetTarget>（插件按 DSH 主目录解析同一路径做状态检测）
New-Item -Path $PresetTarget -ItemType Directory -Force | Out-Null
Copy-Item (Join-Path $repoRoot "preset\*") $PresetTarget -Force
Write-Host "[ok] QA 审查官预设 -> $PresetTarget"

# 3) bundle 需要在 DSH 内安装（这一步无法在脚本外完成）
Write-Host ""
Write-Host "下一步（在 DSH 中完成）："
Write-Host "  把 $repoRoot\bundle 安装为本地插件（设置页「插件」导入，或插件管理工具 install_bundle 指向该目录）。"
Write-Host "  装好后说一句「打开审查者模式」，或调用 reviewer_mode enableGlobal 开启门禁。"
