# 工程质量与安全审计报告（2026-12-26）

范围：本仓库（AI Commons · 赛博斗蛐蛐 v0.3.0，核心玩法改造后版本）。
方法：三路并行只读审计（鉴权/越权/MCP、注入/SSRF/安全头、滥用/依赖/死代码），
代码审查 + 临时数据目录本地实例实测（双账号 IDOR 矩阵、邀请重放/竞态、SSRF mock
provider、超大响应、限流冒烟）；修复后回归测试 + 四套 Playwright verify。
威胁模型：自托管小实例，README 已声明不应直接暴露公网；严重度按此校准，
公网暴露时多项升一级。改造前已做完整本地备份。

## 结论摘要

- 未发现高危越权/IDOR：归属校验、公开回放脱敏、MCP 分权整体扎实（实测全部 404/403）。
- 高危 3 类已修复：SSRF 私网放行、provider 响应无上限/测试无超时、无限流+并发对局无上限。
- 中危已修复：默认绑 0.0.0.0、弱密码、会话无上限无改密、Grant 无过期、save() 写放大、
  rubric/裁判输出类型混淆、安全头缺失、计分可刷（1 票定分/日积分无上限）。
- 依赖：删除未使用的 vitest（已知 critical×2 + moderate×1 的来源）、phaser、three、
  rapier、@playwright/test、@types/three；lockfile 174→127 包。`npm audit` 端点在
  本 VM 被 registry 策略拦截（403 policy_denied），未能取得 audit 原始计数；
  已知 advisory 交叉核对后 prod 锁定版本均在修复线之上，需在可联网环境复跑确认。

## 发现与修复清单

### 高（已修复）
1. **SSRF**（`core.mjs` addConnection、`providers.mjs` callModel）：私网 HTTP 按设计放行、
   HTTPS 对私网/元数据无限制、无 DNS 校验，普通成员即可让服务端带 Bearer Key 请求内网。
   修复：新增 `server/security.mjs` 统一校验——拒绝 userinfo/query/fragment/元数据主机名；
   私网/环回/链路本地/CGNAT/ULA 仅负责人可配（保留本机 Ollama），成员需
   `AI_COMMONS_ALLOW_PRIVATE_PROVIDERS=1`；每次调用前复检并做 DNS 解析校验防 rebinding。
2. **Provider 响应无上限 + 连接测试无超时**（`providers.mjs`）：30MB 响应全量读入实测。
   修复：流式读取 1MB 硬上限、测试 20s 超时（max_tokens 64）、对局 45s 且不超过剩余预算、
   fetch 异常映射 502、错误不再回显/落盘 provider 正文。
3. **全局无限流**（`http.mjs`）：登录 31 次/秒可爆破、scryptSync 阻塞事件循环。
   修复：auth 30 次/5 分钟/IP、MCP 120/分钟、连接测试 10/分钟/用户、写操作 300/分钟/用户；
   scrypt 改异步并固化参数（N=16384,r=8,p=1）；不存在用户跑 dummy 哈希防时序枚举。
4. **并发对局无上限**（`runtime.mjs`）：N 局 = N 个并发模型调用。
   修复：单用户同时 running ≤2、全局 ≤4（环境变量可调）、单用户日调用 ≤1000。
5. **save() 写放大**（`core.mjs`）：每次变更全量序列化排队，队列无上限。
   修复：写合并，只保留最新快照。

### 中（已修复）
6. **默认绑 0.0.0.0 + 明文 HTTP + Cookie 无 Secure**（`index.mjs`、`vite.config.ts`、
   `package.json` dev 脚本）：改为默认 `127.0.0.1`，`HOST` 显式开启并打印警告；
   HTTPS 反代（x-forwarded-proto）或 `AI_COMMONS_COOKIE_SECURE=1` 时 Cookie 加 Secure。
7. **弱密码**：下限 6→10 位、上限 128；名称 NFKC 规范化并拒绝零宽/控制字符防仿冒。
8. **会话生命周期**：每用户上限 10（淘汰最旧）；新增改密（吊销全部会话）与
   退出所有设备接口 + 「我的」页入口（同时修复移动端 ≤900px 无退出入口）。
9. **MCP Grant**：默认 90 天过期；待审提案配额 100；touchGrant 60s 节流不再每次读全库落盘；
   未授权 logout 不再写库。
10. **类型混淆持久化**：rubric 规范化（≤12 项、字符串 id/name、权重数值、id 唯一）；
    裁判输出字段白名单+限长；special 结构化输出深度净化（数组≤50、字符串≤2000、深度≤4）。
11. **安全头缺失**：全部响应（API/静态/下载/404）统一 CSP、X-Frame-Options DENY、
    XCTO、Referrer-Policy、Permissions-Policy；下载加 no-store。
12. **计分防刷**（`duels.mjs`）：计分需最低票数（随社区规模 1–3 票）、单用户日积分上限 12；
    同时进行擂台 ≤10、每日发起 ≤20。
13. **社交刷量**：禁自赞、禁自举报、举报驳回后 24h 冷却、account 举报可处置、
    评论日上限 200、readInbox ids ≤500。
14. **公开回放额外字段透传**：事件 payload 与 debate result 改字段白名单。

### 低（已修复）
畸形 Cookie 500→正常未登录；畸形 Origin 500→403；500 响应 code 固定不外泄；
请求体按字节限 1MB 且必须为 JSON 对象；服务器 headers/request 超时与连接上限；
data 目录 0700、密钥文件 0600 收紧；补 `.gitignore`（data/.env/node_modules/dist）；
前端下载文件名净化；删除未用 `download()`。

### 工程质量（已处理）
- 删除死代码：`src/pages/Home.tsx`、`src/game/*`（8 文件）、`scripts/verify-game.mjs`，
  连带删除 three/@types/three/phaser/rapier/vitest/@playwright/test 六个未用依赖。
- 抬高 `package.json` 安全下限：react/react-dom ^19.3.1、react-router ^7.18.8、vite ^7.3.8。
- 修复与现 UI 脱节的 `verify-extended` 移动导航断言。
- 测试/verify 脚本密码同步新策略（≥10 位）。

### 查过无问题（实测）
IDOR 矩阵（对局/项目/连接/场景/作品/评论/通知/举报/Grant 全部 404/403）；
setup/join 并发竞态与邀请重放；会话 Token 哈希存储与登出撤销；API Key AES-256-GCM
加密、前端只见 hasApiKey；公开回放脱敏（私有策略/inputs/Key/邮箱不外泄）；
无 XSS sink（无 dangerouslySetInnerHTML/eval/用户可控 href）；无 CORS 头、跨站 Origin 403；
静态文件路径穿越防护；JSON 深嵌套与原型污染未发现；投票一人一票/选手禁投；
举报下架仅 owner；单局预算服务端硬上限。

## 验证结果
- `npm run check`（tsc）通过；`npm test` 38/38 通过（原 29 + 新增 `server/security.test.mjs` 9 条：
  弱密码/仿冒名/改密吊销、会话上限、SSRF 策略、超大响应、rubric、Grant 过期、限流器/安全头、
  并发上限、自赞）。
- `npm run build` 通过（dist JS 435.84 kB / gzip 135.99 kB）。
- verify / verify:extended / verify:social / verify:duels 四套全部通过，零控制台错误。
- 本地实例冒烟：绑 127.0.0.1、安全头齐全、畸形 Cookie 200（未登录态）、畸形 Origin 403、
  登录第 31 次起 429。
- `npm audit`：VM registry 策略拦截 audit 端点（403），无原始计数；已知漏洞随 vitest 删除清零，
  prod 锁定版本在已知修复线之上（react-router 7.18.8、react 19.3.1、vite 7.3.8）。

## 未修复 / 遗留风险
- `index.css` 65KB 单文件：只记录拆分方案（按现有行段机械切分、保持层叠顺序、
  三档截图比对），未在本阶段动，避免视觉回归。
- 列表无分页、bootstrap 全量返回、轮询全量拉取：数据量大后自伤式放大，中长期做分页/增量。
- 积分榜无独立路由（首页 Top5 + `/duels#ranking` 锚点），按上一阶段决定不做。
- 旧 Grant（无 expiresAt）不强制过期，避免突然断外部集成；建议负责人逐个轮换。
- 旧连接若由成员配置了私网地址，调用时将被 SSRF 策略拒绝，需负责人重配或开环境开关。
- 限流为进程内内存实现，单实例自托管够用；多实例部署需共享存储。
- 无 CI、无覆盖率门禁；HTTP 层测试仅新增安全相关用例，路由全覆盖仍缺。

## 上线前清单（公网部署时）
1. HTTPS 反向代理 + `AI_COMMONS_COOKIE_SECURE=1`，确认 Cookie 带 Secure。
2. `HOST` 仅在反代同机时放开；防火墙只放行反代端口。
3. 可联网环境复跑 `npm audit` 与 `npm audit --omit=dev` 并留档。
4. data 目录备份与 `.commons-key` 分离保管；确认 `.gitignore` 生效、无 data 入库。
5. 轮换旧 MCP Grant 与弱密码账号；检查成员配置的私网连接。
6. 设置并发/日额度环境变量（`AI_COMMONS_MAX_RUNNING*`、`AI_COMMONS_DAILY_CALL_LIMIT`）。
