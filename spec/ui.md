# UI 契约（桌面端界面、交互与设计系统）v1

桌面端 UI 的权威契约；改动 UI 边界、配置写入口、交互流或设计令牌时，先改本文及对应分册。

> **本文已切成小文件**：正文见下方分册一览；新增分册时同步本页索引表与节标题映射。

<!-- UI-INDEX:BEGIN -->
**3 个分册（分册索引；增删分册时同步本表）**

| 分册 | 主题 | 说明 |
|---|---|---|
| [01-ia-and-config-contract.md](ui/01-ia-and-config-contract.md) | 信息架构与单一配置写入契约 | 6 个 UI 表面边界、唯一可写配置键矩阵、简洁文案与删除清单 |
| [02-flows-and-edge-states.md](ui/02-flows-and-edge-states.md) | 核心交互流、窗口生命周期与边界状态矩阵 | macOS `Accessory` 窗口激活规则、核心路径与全量加载/错误/空态契约 |
| [03-design-system-and-task-cards.md](ui/03-design-system-and-task-cards.md) | 设计系统、单一 `ConfigStore` 与模块边界 | `ConfigStore` 真值源、控件与令牌基线、窗口与页面模块边界 |

**节标题 → 分册**

## 1. 界面边界（6 个界面） → [01-ia-and-config-contract.md](ui/01-ia-and-config-contract.md)
## 2. 单写者配置键矩阵 → [01-ia-and-config-contract.md](ui/01-ia-and-config-contract.md)
## 3. 精简文案规则 → [01-ia-and-config-contract.md](ui/01-ia-and-config-contract.md)
## 1. 窗口与激活生命周期（macOS `Accessory` 模式） → [02-flows-and-edge-states.md](ui/02-flows-and-edge-states.md)
## 2. 核心用户旅程 → [02-flows-and-edge-states.md](ui/02-flows-and-edge-states.md)
## 3. 边界 / 加载 / 错误 / 空状态契约矩阵 → [02-flows-and-edge-states.md](ui/02-flows-and-edge-states.md)
## 1. 单一配置真值源（`ConfigStore`） → [03-design-system-and-task-cards.md](ui/03-design-system-and-task-cards.md)
## 2. 统一控件与设计令牌基线 → [03-design-system-and-task-cards.md](ui/03-design-system-and-task-cards.md)
## 3. 窗口与核心页面模块边界 → [03-design-system-and-task-cards.md](ui/03-design-system-and-task-cards.md)
<!-- UI-INDEX:END -->
