<div align="center">

# SmartRouter-v2 · 智能路由

**统一模型入口，智能分配流量，隔离供应商数据。**

自托管 AI 网关 · 大模型 API 网关 · 多渠道智能调度 · 基于 new-api<br>
<sub>Self-hosted AI gateway and LLM router built on new-api: adaptive multi-channel routing, priority tiers, session stickiness, supplier workspaces and per-channel limits.</sub>

**简体中文** · [English](./README.en.md)

<p>
  <a href="./go.mod"><img src="./assets/readme/go.svg" alt="Go 1.26"></a>
  <a href="./web/package.json"><img src="./assets/readme/react.svg" alt="React 19"></a>
  <a href="./web/package.json"><img src="./assets/readme/typescript.svg" alt="TypeScript"></a>
  <a href="./Dockerfile"><img src="./assets/readme/docker.svg" alt="Docker"></a>
  <a href="./LICENSE"><img src="./assets/readme/license.svg" alt="AGPL-3.0 license"></a>
</p>

**最近更新 2026-12-08**　供应商渠道发布可在重启后继续，分组变更按最新授权执行。智谱 GLM 余额刷新保留有效套餐并显示上游剩余积分。 · [更新日志](#sr-changelog) · [全部提交](https://github.com/d100000/SmartRouter-v2/commits/main/)

<p>
  <a href="#sr-start"><img src="./assets/readme/quick-start.svg" alt="快速开始"></a>
  <a href="https://github.com/d100000/SmartRouter-v2/archive/refs/heads/main.zip"><img src="./assets/readme/source.svg" alt="下载 main 分支源码"></a>
  <a href="#sr-suppliers"><img src="./assets/readme/supplier-guide.svg" alt="供应商指南"></a>
</p>

[功能介绍](#sr-purpose) · [快速开始](#sr-start) · [调度方式](#sr-routing) · [供应商与权限](#sr-suppliers) · [渠道限额](#sr-channel-limits) · [部署配置](#sr-config) · [更新日志](#sr-changelog) · [常见问题](#sr-faq) · [本地开发](#sr-development) · [参与贡献](#sr-contributing) · [来源与许可证](#sr-upstream)

</div>

SmartRouter-v2 是一个可自行部署的 AI 网关（LLM 网关），面向需要管理多个上游渠道、运营模型服务或与外部供应商协作的团队。应用通过统一的 OpenAI、Anthropic（Claude）、Gemini 兼容 API 使用模型，平台负责权限校验、渠道选择、用量记录与额度控制；同一模型接入多个渠道时，按成功率、首输出延迟和负载自动分配流量，并在渠道故障时切换；供应商在独立工作台维护自己的供货渠道。

<p align="center">
  <a href="./assets/screenshots/dashboard.zh-CN.jpg"><img src="./assets/screenshots/dashboard.zh-CN.jpg" alt="New API 基础控制台预览，展示演示数据" width="1100"></a>
  <br>
  <sub>基于 New API 的控制台预览（演示数据）</sub>
</p>

本项目基于 [new-api](https://github.com/QuantumNous/new-api) 开发，保留其模型接入与管理基础，重点扩展自适应渠道调度（优先级分层、会话粘性、故障冷却）、供应商工作台、渠道限额和错误分析。原项目署名、许可与说明保留在[文末](#sr-upstream)。

### 适用场景

- 同一模型接了多个上游渠道，希望按实际成功率和延迟自动分流，渠道故障时自动切换。
- 有主力渠道和备用渠道，希望备用渠道平时不接单，主力异常时自动接手。
- 长会话依赖上游提示缓存，希望同一会话固定在同一渠道。
- 由外部供应商供货，需要各供应商之间的数据隔离和各自的限额。
- 需要按渠道限制每分钟请求数、每分钟 Token 数和每日采购成本。

<a id="sr-purpose"></a>

## 功能介绍

| 能力 | 可以做什么 |
| --- | --- |
| 统一模型入口 | 接入 OpenAI Chat / Responses、Anthropic Messages、Gemini，以及受支持的图像、音频、Embedding 和 Rerank 接口 |
| 自适应渠道路由 | 结合渠道成功率、首输出延迟与当前负载分配流量；保留渠道优先级与权重，提供新渠道逐步放量、故障冷却与恢复探测、受控重试和容量保护 |
| 会话粘性 | 启用渠道亲和后，同一会话优先使用同一渠道以保住上游提示缓存；渠道连续失败时让位，空闲后回到高优先级渠道 |
| 供应商工作台 | 管理员创建供应商账号；供应商维护自己的渠道、模型、暂停与恢复、内部优先级，并查看自己的供货数据 |
| 渠道查看员 | 在普通用户能力上增加全渠道非秘密信息只读权限，保留本人 API Key、调用及个人账户能力 |
| 渠道用量限额 | 按渠道设置 RPM、TPM 和每日采购成本预算；由管理员设置，供应商可查看本人渠道的限额和用量 |
| 异步与实时调用 | 接入受支持的任务插件、Midjourney/SwapFace 任务，以及 Responses WebSocket 和 Realtime 的逐次调用控制 |
| 运营与成本观察 | 查看渠道用量、缓存统计、采购成本、稳定性、任务状态、预算事件及脱敏日志，区分真实用量与未知结果 |
| 错误分析 | 汇总所选时间段内的失败请求，按错误类型归并，调用你配置的分析模型生成报告：严重度、受影响请求数、涉及的渠道与模型、排查步骤 |
| 平台管理 | 沿用用户、分组、配额、订阅、模型计价、审计和账号安全能力，提供渠道欠费监控与恢复管理 |

接口可用性取决于上游模型、渠道类型和已启用的模板或插件。协议转换不意味着所有上游专有字段、工具调用或多模态能力都可以无损互通。

<a id="sr-start"></a>

## 快速开始：部署与接入

### 从本仓库构建 Docker 镜像

要使用本分支的智能路由功能，请构建本仓库源码。仓库原有 `docker-compose.yml` 仍默认使用上游 `calciumion/new-api:latest` 镜像，该镜像不能视为包含本分支功能的发布产物。

以下命令适合首次在本机体验，使用 SQLite，并将数据保存在仓库外的 `smartrouter-v2-data/`。需要 Git、Docker 和 OpenSSL：

```bash
git clone https://github.com/d100000/SmartRouter-v2.git
cd SmartRouter-v2

# 把持久配置放在仓库之外，已有文件保持不变
SMARTROUTER_ENV_FILE="$(pwd)/../smartrouter-v2.env"
SMARTROUTER_DATA_DIR="$(pwd)/../smartrouter-v2-data"
if [ ! -e "$SMARTROUTER_ENV_FILE" ]; then
  (
    umask 077
    set -C
    printf 'SESSION_SECRET=%s\n' "$(openssl rand -hex 32)" > "$SMARTROUTER_ENV_FILE"
  )
fi

# 将本次 Git 版本写入前端构建信息
docker build \
  --build-arg VITE_PROJECT_VERSION="$(git rev-parse --short=9 HEAD)" \
  --build-arg VITE_PROJECT_VERSION_DATE="$(git show -s --format=%cI HEAD)" \
  -t smartrouter-v2:local .

mkdir -p "$SMARTROUTER_DATA_DIR"
docker run --name smartrouter-v2 -d --restart unless-stopped \
  -p 127.0.0.1:3000:3000 \
  --env-file "$SMARTROUTER_ENV_FILE" \
  -e TZ=Asia/Shanghai \
  -v "$SMARTROUTER_DATA_DIR:/data" \
  smartrouter-v2:local
```

打开 [http://localhost:3000](http://localhost:3000)，通过初始化向导设置管理员账号。管理员密码由你在首次初始化时设置，不依赖预置的通用密码。已有实例升级前请备份数据库和密钥配置，继续使用已有的 `smartrouter-v2.env`。配置文件和业务数据均位于仓库外，不进入 Docker 构建上下文；环境配置文件首次创建时仅当前用户可读写。

### 发出第一条请求

1. 在控制台添加渠道，配置上游地址、凭据、模型和分组，并测试可用性。
2. 设置模型价格及用户可用额度，创建消费 API Key。
3. 将客户端 Base URL 指向 `http://localhost:3000/v1`，填写自己的 Key。
4. 为同一模型接入多个渠道后，在调度中心按实际供货能力设置容量与策略，观察真实调用结果。

将下面的模型名称替换成已启用的模型，并在当前终端设置 `SMARTROUTER_API_KEY`：

```bash
curl --fail-with-body http://localhost:3000/v1/chat/completions \
  -H "Authorization: Bearer ${SMARTROUTER_API_KEY}" \
  -H "Content-Type: application/json" \
  -d '{"model":"your-enabled-model","messages":[{"role":"user","content":"Hello!"}],"stream":true}'
```

### 启用供应商供货

管理员先在“渠道供应商”中配置授权模板、可用模型、可上线分组和必要的采购成本规则，再到用户管理创建“渠道供应商”账号并选择对应供应商。供应商首次登录须完成强制改密，之后提交渠道配置并按协议完成模型验证；异步模型需要确认任务成功终态，不能只以接收成功放行。

为供应商指定了可上线分组后，供应商在这些分组内自行上线：保存渠道即自动测试，通过测试的模型直接在所选分组上线，不需要管理员审核。保持“允许上线到所有分组”的供应商，渠道测试通过后仍由管理员审核上线。

供应商凭据提交要求 **HTTPS、Secure 会话 Cookie 和已配置的加密密钥环**。上述本机 HTTP 示例可用于一般控制台体验，不会绕过供应商凭据提交的传输保护。正式接入供应商时，请为实例配置 HTTPS 入口并检查反向代理设置。

<a id="sr-routing"></a>

## 请求如何到达上游

```mermaid
flowchart LR
    Client[应用 / SDK / Agent] --> Gateway[统一 API 入口]
    Gateway --> Auth[账号与请求权限校验]
    Auth --> Routing[渠道筛选与智能调度]
    Routing --> Admission[渠道状态 / 容量 / 限额检查]
    Admission --> Upstream[已授权的上游渠道]
    Upstream --> Usage[响应 / 用量 / 成本 / 稳定性记录]
    Supplier[渠道供应商] --> OwnChannels[仅管理自己的渠道]
    OwnChannels --> Routing
    Admin[平台管理员] --> Policy[供应商准入与全局调度策略]
    Policy --> Routing
```

应用选择要调用的模型，SmartRouter-v2 为这个模型选择可用渠道。调度过程先满足分组、模型、协议、供货状态和请求策略，再结合近期成功率、首输出延迟与负载调整流量。

- **优先级与权重**：默认严格分层，高优先级渠道健康时承接全部首次分配，低优先级只承接高优先级带不动的份额；同一优先级内按配置权重分配，再根据表现增减。权重设为 0 不等于停用，停用请禁用渠道。
- **逐步学习**：新渠道从受限流量开始积累样本，在有健康替代渠道时控制试探流量。
- **故障冷却**：连续 3 个不同请求失败后，渠道在对应分组和模型下冷却（15 秒起，连续冷却逐次翻倍，最长 5 分钟），到期后放行一个探测请求确认恢复；最后一个可用渠道不会被冷却。
- **故障回退**：符合重试条件且响应尚未开始时，尝试其他合格渠道；没有其他渠道可用时，剩余的重试次数用在当前优先级内已尝试过的渠道上。不会在已输出内容后自动重放整个请求。
- **会话粘性**：启用渠道亲和后，同一会话优先使用已绑定的渠道；绑定渠道连续失败时让位给健康渠道，因故障改绑到低优先级的会话在空闲 5 分钟后回到高优先级。
- **容量保护**：同一实例内可为共用上游账号的渠道配置共享容量池，限制同时派发量。
- **管理范围**：管理员控制供应商池及平台全局调度；供应商调整的优先级只作用于自己的渠道池。

指标口径、权重公式和各项默认值见 [SCHEDULING.md](./SCHEDULING.md)。

<a id="sr-suppliers"></a>

## 供应商与权限

供应商身份用于供货，渠道查看员用于观察渠道。两者拥有不同的工作范围。

授予渠道查看权限：先创建普通用户，再在用户列表的行菜单中选择“授予渠道查看权限”，按提示完成身份验证。

| 操作 | 普通用户 | 渠道查看员 | 渠道供应商 | 平台管理员 |
| --- | --- | --- | --- | --- |
| 本人 API Key、模型调用与个人账户 | 按现有规则 | 保留普通用户全部能力 | 专用供货账号不提供消费者能力 | 按现有规则 |
| 查看渠道非秘密信息 | 不提供全渠道查看 | 全部渠道，只读 | 仅本人渠道 | 按管理员权限 |
| 创建、修改、暂停和恢复渠道 | 不允许 | 不允许 | 仅本人渠道及获授权配置 | 按管理员权限 |
| 把渠道上线到分组 | 不允许 | 不允许 | 仅管理员指定的可上线分组，测试通过后自动上线 | 允许 |
| 调整供应商内部优先级 | 不允许 | 不允许 | 仅本人已上线的渠道 | 允许 |
| 配置平台全局调度优先级 | 不允许 | 不允许 | 不允许 | 允许 |
| 设置渠道 RPM、TPM、每日预算 | 不允许 | 不允许 | 不允许，可查看本人渠道的限额 | 全部渠道 |
| 查看供应商供货日志及导出 | 不允许 | 不额外授予 | 仅本人的脱敏记录 | 按管理员权限 |
| 回读受保护的上游渠道 Key | 不允许 | 不允许 | 不允许 | 不允许 |

供应商 A 看不到供应商 B 的渠道、请求日志、统计、筛选项或历史明细。隔离由后端执行，历史数据按照调用时的供应商归属快照展示，不根据当前渠道归属重新分配。

供应商可查看本人渠道的日采购预算、已用、预占和剩余金额；这不开放客户售价、平台收入、利润、其他用户身份或请求内容。渠道查看员可以管理自己的消费 Key，但不能读取上游渠道 Key，也不能借只读权限获得跨用户请求日志。

受保护凭据通过 HTTPS 提交、加密保存，管理接口不返回明文；复制渠道或变更归属不会解除只写保护。平台仍需在发起上游请求时使用凭据完成认证。

<a id="sr-channel-limits"></a>

## 渠道 RPM、TPM 与每日预算

三项限制独立配置，**未设置或关闭即表示该项不限**。限额由管理员设置，供应商可查看本人渠道的限额和用量。供应商可以暂停和恢复自己的渠道，但不能解除管理员的供货禁用。

| 限额 | 统计口径 | 恢复规则 |
| --- | --- | --- |
| RPM | 实际发往上游的业务推理请求或任务提交次数；真实重试也计入 | 滚动 60 秒窗口释放后重新参与准入 |
| TPM | 适用协议的文本输入与输出 Token，采用发送前预占和可信用量校正 | 占用释放后重新参与准入；无文本 Token 语义的模板不虚构 Token 用量 |
| 每日采购成本预算 | 平台记录的渠道采购成本，使用 USD；已用与在途预占共同参与准入检查 | 当日耗尽后停止新调用，次日北京时间 00:00 解除日预算限制 |

同一渠道的计数由全部模型、Key、客户分组和网关实例共享。不同渠道分别计数，渠道预算不等于供应商总预算或共享上游账号限额。

**零点只解除日预算限制。** 手动暂停、管理员停供、健康异常、营业时间及分钟限流等条件仍然有效；修改限额不会清零已有用量。跨日请求继续归属原预算日，客户退款不会直接减少采购成本。

已发送的请求和已提交的任务继续完成，WebSocket 中的新生成请求重新检查限额。任务轮询与结果下载不重复消耗业务 RPM。未知用量和成本保留为未知或保守预占，不按零处理；迟到结果按原记录校正。

启用日预算前需要有效的采购成本规则。平台核算采购成本可能是估算值，不等同于上游最终账单；并发预占降低超支风险，但不能保证上游最终账单绝不超出预算。

<a id="sr-console"></a>

## 控制台与运营观察

| 页面 | 用途 |
| --- | --- |
| 调度中心 | 查看分组与模型的近期表现、渠道权重、首输出延迟、冷却和容量占用，配置路由策略 |
| 渠道概览 | 查看渠道调用、用量、缓存及成本数据，按现有统计维度比较运营表现 |
| 渠道管理 | 维护渠道、模型、优先级与权重，配置请求头覆盖（可写入用户 ID、渠道 ID、模型名称和时间戳等变量）；“渠道健康”旁的“详情”显示该渠道的成功率、首字时间、RPM 和最近 20 条请求，可只看失败并跳到使用日志 |
| 供应商管理 | 创建供应商身份，设置授权范围、供货状态和平台池策略，识别渠道所属供应商 |
| 供应商工作台 | 维护本人渠道、模型验证、暂停与恢复、内部优先级，并查看本人渠道限额、概览、稳定性及供货日志 |
| 错误分析 | 管理员选择时间段生成失败请求分析报告；可填写分析模型的地址和 Key 后获取模型列表，常见模型自动匹配上下文预算 |
| 日志与审计 | 查看获授权的调用记录、异常状态和管理事件；管理员在使用日志的渠道列可以看到请求的重试链路，以及命中的渠道亲和性（规则、分组、亲和性 ID）；供应商只获得允许的脱敏字段 |

异步任务的“提交成功”和“任务完成成功”分别记录；完成状态、耗时和媒体用量取决于可核验的上游结果。实时连接建立成功也不代表后续生成成功，每次新生成独立执行准入与计量。

<a id="sr-config"></a>

## 部署配置

| 配置 | 说明 |
| --- | --- |
| `SQL_DSN` | 主数据库连接串；支持 SQLite、MySQL ≥ 5.7.8、PostgreSQL ≥ 9.6；未设置时使用 SQLite |
| `LOG_SQL_DSN` | 可选的独立日志数据库连接串，日志库额外支持 ClickHouse |
| `REDIS_CONN_STRING` | Redis 连接串；Redis 的启用不改变智能路由容量池的单实例边界 |
| `SESSION_SECRET` | 持久化的会话密钥；多实例应按部署方案保持一致 |
| `SUPPLIER_CREDENTIAL_KEYS` | 供应商凭据加密密钥环，JSON 对象；每个版本的值是 Base64 编码的随机 32 字节密钥 |
| `SUPPLIER_CREDENTIAL_ACTIVE_KEY` | 当前用于新凭据加密的密钥版本，必须存在于密钥环中 |
| `SESSION_COOKIE_SECURE` | HTTPS 部署时设为 `true`，并同时配置 `SESSION_COOKIE_TRUSTED_URL`；供应商凭据提交要求安全会话 |
| `SESSION_COOKIE_TRUSTED_URL` | 按鉴权文档配置允许的准确 HTTPS 浏览器来源 |
| `TRUSTED_PROXIES` | 明确列出可信反向代理 IP/CIDR；代理应覆盖真实的 `X-Forwarded-Proto`，不能信任客户端伪造值 |
| `ERROR_ANALYSIS_EVIDENCE_RETENTION_DAYS` | 可选。错误分析逐请求证据的保留天数，默认 `30`；`0` 表示保留到报告被删除 |
| `ERROR_ANALYSIS_SCAN_ROWS_PER_SECOND` | 可选。错误分析读取日志库的速度上限，默认每秒 `20000` 行；`0` 表示不限 |

密钥环示意，尖括号内容需要替换为实际生成的秘密：

```dotenv
SUPPLIER_CREDENTIAL_KEYS={"v1":"<base64-encoded-32-byte-secret>"}
SUPPLIER_CREDENTIAL_ACTIVE_KEY=v1
```

可使用 `openssl rand -base64 32` 生成一个密钥版本。密钥环由部署方独立保管，不写入业务数据库、公开仓库或日志；轮换时保留所有仍被现存密文引用的旧版本；切换活动版本不会自动重加密已有渠道、草稿和任务快照，完成迁移并核实无引用后才能删除旧版本。数据库备份不能替代加密密钥备份。

完整配置见 [.env.example](./.env.example) 与[鉴权及登录会话说明](./docs/authentication.md)。反向代理还需支持流式输出和 WebSocket 升级。使用 [Compose 配置](./docker-compose.yml) 部署时，应将应用镜像替换为本仓库构建的镜像，并设置实际数据库连接和秘密。

<a id="sr-limits"></a>

## 当前能力边界

- **渠道调度**：依据调用表现选择已指定模型的渠道，不分析提示词来自动选择模型，也不评判回答质量或承诺固定 SLA。
- **实例协调**：智能调度学习、冷却和共享容量池在当前实例内运行；渠道 RPM、TPM、日预算通过持久化许可与账本在使用同一主库的实例间协调。两者不是同一种容量限制。
- **协议覆盖**：供应商只能使用已开放并通过验证的模板。部分依赖来源素材的异步动作需要相应上下文，不能把所有插件和上游动作视为可自动验证。
- **统计可信度**：没有流量或缺少可信用量时显示缺失或未知；不将请求预估当作真实完成量，也不将采购估算表述为厂商结算账单。
- **角色范围**：首期供应商采用专用账号，不提供供应商自助注册、多员工组织或消费者/供应商双身份切换；采购预算不是供应商付款结算系统。

供应商权限、限额和恢复规则的详细定义见[渠道供应商产品规划](./design-plans/channel-supplier-role-product-plan.md)。调度背景见 [SCHEDULING.md](./SCHEDULING.md)；其中部分算法细节仍需结合当前源码核对。

<a id="sr-changelog"></a>

## 更新日志

按日期倒序，只列出使用时能感受到的变化；完整记录见[提交历史](https://github.com/d100000/SmartRouter-v2/commits/main/)。

### 2026-12-08

- 供应商渠道测试通过后，重启可继续上线。发布和编辑渠道分组时会复核当前授权，工作台也支持符合长度限制的中文分组名。
- 智谱 GLM 有效套餐暂时查不到额度时，批量刷新会保留渠道。余额详情优先显示智谱返回的剩余积分。

### 2026-12-07

- **供应商**：免审上线。为供应商指定“可上线分组”后，供应商添加或修改渠道时在这些分组中自行选择，保存后自动开始测试，通过测试的模型直接在所选分组上线，不再需要管理员审核；未通过测试的版本不会上线，已上线的配置继续生效。修改已上线的渠道沿用管理员设置的优先级和权重；新渠道以优先级 0、权重 0 上线，同一供应商的渠道都没有配置权重时平均分流，管理员给其他渠道配置过权重时，新渠道在设置权重前只在其他渠道不可用时接单。仍为“允许上线到所有分组”的供应商，以及管理员代供应商提交的渠道，保持原流程，由管理员审核上线。**升级提示**：已经指定了可上线分组的供应商，升级后即按此流程自行上线。
- **供应商**：供应商可以在工作台暂停和恢复自己已上线的渠道，并设置渠道的优先级。暂停后该渠道不再接收新请求，经它建立的 WebSocket 连接会被断开；恢复不会启用被管理员或健康检查停用的渠道，管理员启用渠道时会同时解除供应商的暂停。优先级数字越大越优先，只在该供应商自己的渠道之间排序，分组和权重不变。两项操作只对归属于该供应商的渠道有效（包括管理员代其添加的渠道），尚未上线的渠道不提供。供应商渠道列表的“优先级”列显示实际数值，此前恒为 0。
- **供应商**：供应商工作台的渠道详情显示渠道所在分组，以及待测试版本通过后将上线的分组。
- **渠道**：智谱 GLM 渠道可以在渠道管理页查看 GLM 套餐和剩余积分。渠道类型为智谱、地址为默认或 `glm-coding-plan`，或者任何类型的渠道地址在 `open.bigmodel.cn` 上，都按智谱 GLM 渠道处理；查询只发往智谱开放平台，不经渠道里填写的其他地址。点击“已使用 / 剩余”列的余额（未查询过的显示“GLM 套餐”）会读取：GLM Coding Plan 的 5 小时和每周积分（已用、总额、剩余和重置时间），套餐名称、计费周期、状态、订阅周期、下次续费日、续费价、是否待付款和是否自动续费，以及按量付费余额。列表中显示用量最高的积分窗口（如“已用 3%”），续费在 7 天内到期且尚未付款或套餐未生效时显示警告图标。没有套餐的账号显示按量付费余额（人民币，并按汇率换算为美元余额）。“更新全部余额”也会刷新这些渠道，有套餐的渠道不会因为按量付费余额为 0 被自动禁用。国际站 z.ai、多 Key 渠道和供应商渠道暂不支持。各渠道余额提示中的额度窗口现在也显示剩余量。

### 2026-12-05

- **供应商**：新增“可上线分组”。添加或编辑供应商时关闭“允许上线到所有分组”，即可指定该供应商的渠道只能上线到哪些分组；审核上线、调整路由、通用渠道编辑和按标签批量修改分组都按此校验。已上线的渠道还在使用范围外的分组时不能收紧，需先调整这些渠道的路由。已有供应商默认不限制。
- **供应商**：供应商列表显示每个供应商的可上线分组；审核上线时只列出该供应商可上线的分组，只有一个时自动选中，并说明优先级和权重只在同一供应商的渠道之间排序。

### 2026-11-25

- **渠道**：渠道列表的“渠道健康”旁新增“详情”，弹窗显示该渠道的成功率、首字时间、RPM 和最近 20 条请求，可只看失败、展开查看错误信息与重试链路，并一键跳到使用日志查看该渠道的全部请求。
- **渠道**：请求头覆盖新增变量 `{user_id}`、`{channel_id}`、`{model}`、`{original_model}`、`{timestamp}`、`{timestamp_ms}`，可以把用户 ID、渠道 ID、模型名称和时间戳写进发给上游的请求头；当前请求没有对应的值时，不发送该请求头。
- **修复**：请求重试到另一个渠道时，会沿用上一个渠道的请求头覆盖（上一个渠道配了参数覆盖时出现），现在每次尝试只使用当前渠道自己的配置。参数覆盖从客户端请求头或请求体复制过来的值不再被当作模板，其中的 `{api_key}` 等变量原样发出。
- **使用日志**：命中渠道亲和性的请求，在渠道列的悬浮提示里显示亲和性 ID（由会话标识算出的 8 位指纹，同一会话的请求相同）；点击星标打开的统计弹窗使用同一个名称。
- **调度**：没有其他渠道可用时，剩余的重试次数用在当前优先级内已尝试过的渠道上，直到用完“失败重试次数”；供应商渠道仍然每个请求只派发一次。
- **调度**：修复严格优先级下低优先级渠道固定多拿约 10% 流量；高优先级故障期间一直在用的会话，恢复后不再被当成空闲切走；多 Key 渠道中单个 Key 的状态变化不再被忽略。
- **错误分析**：每个自然日只采集一次并在报告之间复用，每日报告只读取新增一天的日志；DeepSeek、Kimi、GPT 预设启用 JSON 输出；报告中的问题可按严重程度、渠道、模型筛选。
- **错误分析**：修复重启后正常请求计数偏差、认证失败和限流被误判为“请求过大”、拆分分析时丢失已得出的结论、续跑后调用统计不全。
- **文档**：README 新增英文版、适用场景、安全与获取帮助；新增贡献指南。

### 2026-11-24

- **错误分析**：内置 DeepSeek V4.1 Flash、DeepSeek V4 Pro、Kimi K3、Kimi K3.1 Pro、GPT-6.2 Sol、Claude Opus 5.5 预设；填写分析模型的地址和 Key 后可获取模型列表，识别出的模型自动填入上下文预算。
- **错误分析**：同一种错误跨渠道、跨模型归并为一个问题，按模型上下文打包并发分析；报告给出严重程度、受影响请求数和涉及的渠道与模型；正常请求只计数，不再逐条入库。
- **错误分析**：不再因“请求内容过长”失败：识别更多超长报错并自动拆分，输出被截断时加大输出上限重试，中断的分析可以继续。

### 2026-11-23

- **调度**：渠道优先级默认严格分层，低优先级只承接高优先级带不动的份额；同一优先级内按配置权重分配，重试与首次分配使用相同的按权重抽签。
- **调度**：冷却按连续失败的请求计数，低流量的模型也能及时冷却故障渠道。
- **会话粘性**：绑定渠道连续失败时才让位；因故障落到低优先级的会话，空闲 5 分钟后回到高优先级。
- **调度与供应商**：改进智能路由稳定性与供应商渠道工作流。

### 2026-11-17

- 合并上游 new-api v1.0.0-rc.51，保留本项目的调度与供应商扩展。

<a id="sr-faq"></a>

## 常见问题

**和 new-api 是什么关系？**
本项目基于 new-api 开发，保留其渠道、令牌、计费和控制台，增加了自适应调度、供应商工作台、渠道限额和错误分析。最近一次合并的上游版本是 v1.0.0-rc.51。

**可以直接使用上游镜像吗？**
不可以。上游镜像不包含本项目的扩展，请按[快速开始](#sr-start)从本仓库构建镜像。

**支持哪些数据库？**
主数据库支持 SQLite、MySQL ≥ 5.7.8 和 PostgreSQL ≥ 9.6；日志数据库另外支持 ClickHouse。

**多实例部署要注意什么？**
调度统计、冷却和共享容量池只在单个实例内生效；渠道 RPM、TPM 和每日预算通过主数据库在实例之间协调。详见[当前能力边界](#sr-limits)。

<a id="sr-development"></a>

## 本地开发

后端使用 Go、Gin 和 GORM；前端使用 React 19、TypeScript、Rsbuild、TanStack、Base UI 与 Tailwind CSS 4。根模块的 Go 版本见 [go.mod](./go.mod)，当前为 Go 1.26.10；前端使用 Bun 1.4.4，依赖版本以仓库文件为准。

```bash
# 先构建后端需要嵌入的前端资源
cd web
bun install --frozen-lockfile
bun run build
cd ..

go run .
```

需要前端热更新时，在另一个终端执行：

```bash
cd web
bun run dev -- --host 127.0.0.1 --port 5173
```

访问 [http://localhost:5173](http://localhost:5173)，开发服务器默认将 API 请求代理到 `http://localhost:3000`。也可通过 `make dev-api` 启动源码构建的 PostgreSQL / Redis 开发栈。前端构建需要先于根模块的构建或测试完成，避免嵌入资源在构建期间被清理。

| 目录 | 职责 |
| --- | --- |
| `controller/`、`middleware/`、`router/` | 管理 API、访问校验与路由 |
| `service/`、`model/` | 调度接入、任务处理、数据模型、供应商与渠道许可账本 |
| `pkg/scheduler/` | 调度窗口、评分、容量与恢复策略 |
| `relay/` | 上游请求与响应处理 |
| `relaykit/`、`tokenkit/` | 独立的协议转换及 Token 计数模块 |
| `web/` | 管理控制台、供应商工作台与用户界面 |
| `plugins/tasks/` | JavaScript 异步任务插件 |

<a id="sr-contributing"></a>

## 参与贡献

欢迎提交缺陷报告、文档修正和代码。流程见[贡献指南](./CONTRIBUTING.md)，参与讨论请遵守[行为准则](./.github/CODE_OF_CONDUCT.md)。提交变更前请阅读 [AGENTS.md](./AGENTS.md)；修改前端时同时阅读 [web/AGENTS.md](./web/AGENTS.md)。只提交与当前任务相关的文件，并为权限、计量、账本和协议行为提供对应验证。

常用检查：

```bash
# 根目录，已先完成前端构建
go test ./...
go build ./...

# web/ 目录
bun run lint
bun run typecheck
bun run test
bun run build
```

`relaykit/` 与 `tokenkit/` 保持独立构建；改动对应模块时，在各自目录执行 `GOWORK=off go test ./...` 和 `GOWORK=off go build ./...`。涉及数据库行为的变更，还需按项目约定验证 SQLite、MySQL 和 PostgreSQL。

[提交问题](https://github.com/d100000/SmartRouter-v2/issues) · [发起 Pull Request](https://github.com/d100000/SmartRouter-v2/pulls) · [查看更新](https://github.com/d100000/SmartRouter-v2/commits/main/)

<a id="sr-security"></a>

## 安全

请不要在公开 Issue 中披露安全漏洞。

- 本项目扩展功能（调度、供应商、渠道限额、错误分析）的漏洞，请通过本仓库的[私密漏洞报告](https://github.com/d100000/SmartRouter-v2/security/advisories/new)提交。
- 上游 new-api 同样存在的漏洞，请按[安全策略](./.github/SECURITY.md)报告给上游项目。

<a id="sr-support"></a>

## 获取帮助

| 需求 | 入口 |
| --- | --- |
| 缺陷报告、功能建议 | [GitHub Issues](https://github.com/d100000/SmartRouter-v2/issues) |
| 调度指标、权重公式与运营流程 | [SCHEDULING.md](./SCHEDULING.md) |
| 供应商权限、限额与恢复规则 | [渠道供应商产品规划](./design-plans/channel-supplier-role-product-plan.md) |
| 鉴权与登录会话 | [docs/authentication.md](./docs/authentication.md) |
| 渠道、令牌、计费等基础功能 | [new-api 官方文档](https://docs.newapi.ai/) |

<a id="sr-upstream"></a>

## 上游来源与许可证

SmartRouter-v2 基于 **new-api / QuantumNous** 开发，遵循 [AGPLv3](./LICENSE) 及 [NOTICE](./NOTICE) 中的附加条款。原项目标识、作者署名和第三方声明予以保留，依赖许可见 [THIRD-PARTY-LICENSES.md](./THIRD-PARTY-LICENSES.md)。

下面完整保留上游原始 README。其截图、合作伙伴、发布渠道和镜像说明属于上游项目；部署本分支请使用上方“部署与接入”的构建方式。

<details>
<summary>展开上游 New API 原始说明、署名与许可信息</summary>

<div align="center">

![new-api](/web/public/logo.png)

# New API

**An AI gateway for models, applications, and agents**

<p align="center">
  <a href="./README.zh_CN.md">简体中文</a> |
  <a href="./README.zh_TW.md">繁體中文</a> |
  <strong>English</strong> |
  <a href="./README.fr.md">Français</a> |
  <a href="./README.ja.md">日本語</a>
</p>

<p align="center">
  <a href="https://raw.githubusercontent.com/Calcium-Ion/new-api/main/LICENSE">
    <img src="https://img.shields.io/github/license/Calcium-Ion/new-api?color=brightgreen" alt="license">
  </a><!--
  --><a href="https://github.com/Calcium-Ion/new-api/releases/latest">
    <img src="https://img.shields.io/github/v/release/Calcium-Ion/new-api?color=brightgreen&include_prereleases" alt="release">
  </a><!--
  --><a href="https://hub.docker.com/r/CalciumIon/new-api">
    <img src="https://img.shields.io/badge/docker-dockerHub-blue" alt="docker">
  </a>
  <a href="https://atomgit.com/QuantumNous/new-api" target="_blank">
    <img alt="AtomGit G-Star" src="https://atomgit.com/QuantumNous/new-api/star/badge.svg"/>
  </a>
</p>

<p align="center">
  <a href="https://trendshift.io/repositories/20180" target="_blank">
    <img src="https://trendshift.io/api/badge/repositories/20180" alt="QuantumNous%2Fnew-api | Trendshift" style="width: 250px; height: 55px;" width="250" height="55"/>
  </a>
  <br>
  <a href="https://hellogithub.com/repository/QuantumNous/new-api" target="_blank">
    <img src="https://api.hellogithub.com/v1/widgets/recommend.svg?rid=539ac4217e69431684ad4a0bab768811&claim_uid=tbFPfKIDHpc4TzR" alt="Featured｜HelloGitHub" style="width: 250px; height: 54px;" width="250" height="54" />
  </a><!--
  -->
  <a href="https://atomgit.com/QuantumNous/new-api" target="_blank">
    <img alt="AtomGit G-Star" src="https://atomgit.com/QuantumNous/new-api/star/new_badge.svg" width="250" height="55" />
  </a>
</p>

<p align="center">
  <a href="#screenshots">Screenshots</a> •
  <a href="#capabilities">Capabilities</a> •
  <a href="#quick-start">Quick start</a> •
  <a href="#deployment">Deployment</a> •
  <a href="#development">Development</a> •
  <a href="#documentation">Documentation</a>
</p>

</div>

---

## 📝 Project Description

New API is a self-hosted AI gateway for applications, agents, and teams. Connect upstream model services, expose a consistent API to your clients, and manage routing, access, usage, and costs in one place.

Use it to share authorized model access across a team, switch providers without configuring every client again, or operate a private multi-model service with a web console. Upstreams include OpenAI, Anthropic, Google Gemini, Azure OpenAI, AWS Bedrock, Vertex AI, DeepSeek, Qwen, and other compatible services.

> [!IMPORTANT]
> - This project is intended solely for lawful and authorized AI API gateway, organization-level authentication, multi-model management, usage analytics, cost accounting, and private deployment scenarios.
> - Users must lawfully obtain upstream API keys, accounts, model services, and interface permissions, and must comply with upstream terms of service and applicable laws and regulations.
> - Users should ensure their use complies with upstream terms of service and applicable laws and regulations.
> - When providing generative AI services to the public, users should comply with applicable regulatory requirements and fulfill all filing, licensing, content safety, real-name verification, log retention, tax, and upstream authorization obligations required by their jurisdiction.

<!-- -->

> [!WARNING]
> When operating this project as a public generative AI service or API resale service, users should first complete all required filing, licensing, content safety, real-name verification, log retention, tax, payment, and upstream authorization obligations.

---

<a id="screenshots"></a>

## Screenshots

Accounts, channels, plugin installation states, usage, prices, and costs shown below are simulated data. The marketplace displays the official plugin catalog. Click an image to view it at full size.

| Usage dashboard | Plugin marketplace |
| --- | --- |
| [![Usage dashboard with simulated requests, costs, and performance metrics](assets/screenshots/dashboard.en.jpg)](assets/screenshots/dashboard.en.jpg) | [![Official plugin marketplace with simulated installation status](assets/screenshots/plugin-marketplace.en.jpg)](assets/screenshots/plugin-marketplace.en.jpg) |
| **Model square** | **Usage logs** |
| [![Model square with simulated model pricing and availability](assets/screenshots/models.en.jpg)](assets/screenshots/models.en.jpg) | [![Usage logs with simulated tokens, costs, and response times](assets/screenshots/usage-logs.en.jpg)](assets/screenshots/usage-logs.en.jpg) |

---

## 🤝 Trusted Partners

<p align="center">
  <em>No particular order</em>
</p>

<p align="center">
  <a href="https://www.cherry-ai.com/" target="_blank">
    <img src="./docs/images/cherry-studio.png" alt="Cherry Studio" height="80" />
  </a><!--
  --><a href="https://github.com/iOfficeAI/AionUi/" target="_blank">
    <img src="./docs/images/aionui.png" alt="Aion UI" height="80" />
  </a><!--
  --><a href="https://bda.pku.edu.cn/" target="_blank">
    <img src="./docs/images/pku.png" alt="Peking University" height="80" />
  </a><!--
  --><a href="https://www.aliyun.com/" target="_blank">
    <img src="./docs/images/aliyun.png" alt="Alibaba Cloud" height="80" />
  </a><!--
  --><a href="https://io.net/" target="_blank">
    <img src="./docs/images/io-net.png" alt="IO.NET" height="80" />
  </a>
</p>

---

## 🙏 Special Thanks

<p align="center">
  <a href="https://www.jetbrains.com/?from=new-api" target="_blank">
    <img src="https://resources.jetbrains.com/storage/products/company/brand/logos/jb_beam.png" alt="JetBrains Logo" width="120" />
  </a>
</p>

<p align="center">
  <strong>Thanks to <a href="https://www.jetbrains.com/?from=new-api">JetBrains</a> for providing free open-source development license for this project</strong>
</p>

---

<a id="capabilities"></a>

## Capabilities

| Area | What you can do |
| --- | --- |
| Model access | Use OpenAI Chat Completions, Responses, Anthropic Messages, and Gemini APIs; stream responses and use tools, reasoning, and multimodal inputs where supported |
| Routing | Configure model mappings, channel priorities and weights, retries, channel affinity, and multiple upstream keys |
| Usage and costs | Manage quotas, subscriptions, usage logs, cache accounting, and expression-based pricing for different usage tiers |
| Access control | Manage users, groups, fine-grained permissions, and API key restrictions; use OAuth/OIDC, passkeys, two-factor authentication, and login session management |
| Asynchronous tasks | Extend image, video, and other task APIs with JavaScript plugins, including task status and output retrieval |
| Web console | Configure channels and models, inspect usage and audit logs, and try models in the playground; available in English, Simplified Chinese, Traditional Chinese, French, Japanese, Russian, and Vietnamese |

### Protocols and endpoints

| Interface | Common endpoints |
| --- | --- |
| OpenAI Chat / Responses | `POST /v1/chat/completions`, `POST /v1/responses` |
| Anthropic Messages | `POST /v1/messages` |
| Gemini | `POST /v1beta/models/{model}:generateContent`, `POST /v1beta/models/{model}:streamGenerateContent` |
| Realtime / Responses WebSocket | `GET /v1/realtime`, `GET /v1/responses` (WebSocket upgrade) |
| Images / audio | `/v1/images/generations`, `/v1/images/edits`, `/v1/audio/speech`, `/v1/audio/transcriptions`, `/v1/audio/translations` |
| Embeddings / rerank | `POST /v1/embeddings`, `POST /v1/rerank` |
| Task plugins | `POST /v1/tasks/{pluginKey}`, `GET /v1/tasks/{taskId}`, plus routes declared by each plugin |

[RelayKit](./relaykit/README.md) provides request, response, and streaming conversion between the four text protocols. Available features depend on the channel, upstream model, and conversion path; protocol-specific tools and fields may not map exactly. WebSocket support also requires a compatible upstream and channel configuration.

This README describes the current source tree. Check the release notes for the version you deploy.

<a id="quick-start"></a>

## Quick start

### Try locally with Docker

This starts a single instance with SQLite and binds it to localhost:

```bash
mkdir -p data
docker run --name new-api -d --restart unless-stopped \
  -p 127.0.0.1:3000:3000 \
  -e TZ=Asia/Shanghai \
  -v "$(pwd)/data:/data" \
  calciumion/new-api:latest
```

Open [http://localhost:3000](http://localhost:3000) and complete the setup wizard to create the administrator account. The `data` directory persists the SQLite database across container replacements.

### Make your first request

1. Add a channel with your upstream API key, available models, and group assignment; run a channel test.
2. Configure model pricing and ensure the user has quota or a valid subscription.
3. Create an API key in the console with access to the same group and models.
4. Set your client's base URL to `http://localhost:3000/v1` for OpenAI-compatible clients and use the **New API-issued key**.

Set `NEW_API_KEY` in your shell to that key. List the models accessible to it:

```bash
curl --fail-with-body http://localhost:3000/v1/models \
  -H "Authorization: Bearer ${NEW_API_KEY}"
```

Then call Responses, replacing `your-enabled-model` with an enabled model that supports this interface:

```bash
curl --fail-with-body http://localhost:3000/v1/responses \
  -H "Authorization: Bearer ${NEW_API_KEY}" \
  -H "Content-Type: application/json" \
  -d '{"model":"your-enabled-model","input":"Hello!"}'
```

<a id="deployment"></a>

## Deployment

### Docker Compose

The repository's [Compose configuration](./docker-compose.yml) starts **New API + PostgreSQL + Redis** by default. It also contains examples for MySQL and a separate ClickHouse log database.

```bash
git clone https://github.com/QuantumNous/new-api.git
cd new-api
```

Before starting, edit `docker-compose.yml`: replace the database and Redis example passwords in both the services and connection strings, and set a persistent random `SESSION_SECRET` (generate one with `openssl rand -hex 32`). For an HTTPS console, configure `SESSION_COOKIE_SECURE=true` and `SESSION_COOKIE_TRUSTED_URL` with its exact public HTTPS origin.

```bash
docker compose up -d
docker compose logs -f new-api
```

### Storage and configuration

| Component | Options |
| --- | --- |
| Main database | SQLite, MySQL ≥ 5.7.8, or PostgreSQL ≥ 9.6 |
| Separate log database | Configure with `LOG_SQL_DSN`; also supports ClickHouse |
| Cache | Optional Redis plus in-memory caching; use shared Redis when application nodes need shared rate limits |
| Container platforms | Linux amd64 / arm64 |

| Variable | Purpose |
| --- | --- |
| `SQL_DSN` | Main database connection; unset uses SQLite |
| `LOG_SQL_DSN` | Optional separate log database connection |
| `REDIS_CONN_STRING` | Redis connection string |
| `SESSION_SECRET` | Persistent authentication secret; all nodes must use the same value |
| `CRYPTO_SECRET` | Defaults to `SESSION_SECRET`; nodes sharing Redis must use the same effective value |
| `SESSION_COOKIE_SECURE` | Set to `true` for an HTTPS console; enables Secure refresh cookies and strict refresh/logout origin checks |
| `SESSION_COOKIE_TRUSTED_URL` | Required in Secure mode: comma-separated exact HTTPS origins, without paths or wildcards; leave unset for local HTTP |
| `TRUSTED_PROXIES` | Trusted reverse-proxy IPs/CIDRs, or `none`; explicitly configure for your network |

See the [environment example](./.env.example), [environment reference](https://docs.newapi.ai/en/docs/installation/config-maintenance/environment-variables), and [authentication and session guide](./docs/authentication.md) for full configuration. Configure container variables in Compose's `environment` or `env_file`; copying `.env.example` alone does not inject variables into the container.

For production, put the console behind HTTPS and configure your reverse proxy for streaming and WebSocket upgrades. Persist and back up the database and mounted data. Multi-node deployments must share the main database and authentication secrets; separate Redis instances or in-memory rate limiters count limits independently per node. The session guide describes propagation behavior for each topology.

Pin an image version from [Releases](https://github.com/QuantumNous/new-api/releases), review its upgrade notes, and back up before upgrading. The `latest` tag follows published builds and can change; migrations and compatibility must be assessed for your existing installation.

<a id="development"></a>

## Development and extensions

The backend uses Go and Gin. The web console uses React 19, TypeScript, Rsbuild, TanStack, and Tailwind CSS 4. Use Bun for frontend dependencies and scripts; see [go.mod](./go.mod) for the Go language baseline and [Dockerfile](./Dockerfile) for the container build toolchain.

Build the frontend before starting the backend, which embeds `web/dist`:

```bash
# Repository root
cd web
bun install --frozen-lockfile
bun run build
cd ..
go run .
```

In a second terminal, start the frontend development server:

```bash
cd web
bun run dev -- --port 5173
```

Open [http://localhost:5173](http://localhost:5173); the development server proxies API requests to the backend on port 3000. For a containerized development backend, see [docker-compose.dev.yml](./docker-compose.dev.yml) and the `make dev` target in [makefile](./makefile).

| Location | Responsibility |
| --- | --- |
| `router/`, `middleware/`, `controller/` | HTTP routes, access checks, and API handlers |
| `relay/` | Upstream adapters and request routing |
| `service/`, `model/` | Business logic and persistence |
| [relaykit/](./relaykit/README.md) | Independently buildable Go module for protocol DTOs and conversions |
| [plugins/tasks/](./plugins/tasks/) | JavaScript task plugins; see [Task Plugin API v1](./docs/plugin-api/v1.md) for authoring and host boundaries |
| `web/` | Web console; see [frontend conventions](./web/AGENTS.md) |
| [electron/](./electron/README.md) | Desktop wrapper and packaging |

Read [AGENTS.md](./AGENTS.md) before contributing. Run checks appropriate to your change, including `make test` for the Go modules and `bun check -b`, `bun run lint`, `bun run test`, and `bun run build` in `web/` for frontend changes. Changes to RelayKit must also pass `GOWORK=off go build ./...` from `relaykit/`.

<a id="documentation"></a>

## Documentation and community

| Resource | Link |
| --- | --- |
| Official documentation | [Guides](https://docs.newapi.ai/en/docs) · [Installation](https://docs.newapi.ai/en/docs/installation) · [API reference](https://docs.newapi.ai/en/docs/api) |
| Project exploration | [DeepWiki](https://deepwiki.com/QuantumNous/new-api) |
| Questions and discussion | [FAQ](https://docs.newapi.ai/en/docs/support/faq) · [Community](https://docs.newapi.ai/en/docs/support/community-interaction) |
| Bugs and feature requests | [GitHub Issues](https://github.com/QuantumNous/new-api/issues) |
| Security reports | Follow the [security policy](./.github/SECURITY.md) for private reporting |

For bug reports, include the version, deployment method, reproduction steps, and redacted logs. Documentation, translations, provider integrations, and focused regression tests are all welcome contributions.

---

## 🔗 Related Projects

### Upstream Projects

| Project | Description |
|------|------|
| [One API](https://github.com/songquanpeng/one-api) | Original project base |
| [Midjourney-Proxy](https://github.com/novicezk/midjourney-proxy) | Midjourney interface support |

### Supporting Tools

| Project | Description |
|------|------|
| [new-api-key-tool](https://github.com/Calcium-Ion/new-api-key-tool) | Key quota query tool |
| [new-api-horizon](https://github.com/Calcium-Ion/new-api-horizon) | New API high-performance optimized version |

---

## 📜 License

This project is licensed under the [GNU Affero General Public License v3.0 (AGPLv3)](./LICENSE).

Additional terms under AGPLv3 Section 7 apply. Modified versions must preserve
the author attribution notice `Frontend design and development by New API
contributors.` in the appropriate legal notices and in any prominent about,
legal, footer, or attribution location presented by the user interface.

Modified versions that present a user interface must also preserve a visible
link to the original project: <https://github.com/QuantumNous/new-api>.

This is an open-source project developed based on [One API](https://github.com/songquanpeng/one-api) (MIT License).

If your organization's policies do not permit the use of AGPLv3-licensed software, or if you wish to avoid the open-source obligations of AGPLv3, please contact us at: [support@quantumnous.com](mailto:support@quantumnous.com)

See [NOTICE](./NOTICE) and [third-party licenses](./THIRD-PARTY-LICENSES.md) for attribution and dependency notices.

---

## 🌟 Star History

<div align="center">

[![Star History Chart](https://api.star-history.com/svg?repos=Calcium-Ion/new-api&type=Date)](https://star-history.com/#Calcium-Ion/new-api&Date)

</div>

---

<div align="center">

### 💖 Thank you for using New API

If this project is helpful to you, welcome to give us a ⭐️ Star！

**[Official Documentation](https://docs.newapi.ai/en/docs)** • **[Issue Feedback](https://github.com/Calcium-Ion/new-api/issues)** • **[Latest Release](https://github.com/Calcium-Ion/new-api/releases)**

<sub>Built with ❤️ by QuantumNous</sub>

</div>

</details>
