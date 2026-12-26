# 发布清单（开源准备，2026-12-26）

> 本阶段只把仓库准备到可一键发布状态：未建 GitHub 仓库、未推送、未对外发布任何内容。

## 已就绪

- [x] 敏感扫描：全仓无真实密钥/Token/个人邮箱/学号/真实姓名；审计文档中本地绝对路径已 scrub；测试夹具均为假值
- [x] `.gitignore` 覆盖 node_modules/dist/data/.env/日志/密钥文件/构建清单/证书/Playwright 产物；仓库无 `.git`、无 `data/`、无 `.env`
- [x] LICENSE（MIT，2026-12-26 维护者已确认）；package.json 已去 `private`、补 description/license/keywords/engines
- [x] README 重写（核心玩法叙事 + 真实截图 docs/images/ + 5 分钟快速开始 + 安全说明）；README.en.md 英文简版；旧详细说明移入 docs/features.md（并修正数据目录默认值）
- [x] Docker：Dockerfile（多阶段、非 root、健康检查、/data 卷）+ docker-compose.yml（默认只映射回环）+ .dockerignore；容器内 HOST=0.0.0.0 已注释安全边界
- [x] 社区文件：CONTRIBUTING / SECURITY / CODE_OF_CONDUCT / CI（check+test+build）/ Issue 与 PR 模板 / .env.example（8 个服务端变量全覆盖、无真实值）
- [x] 干净环境验证（模拟 clone，排除 node_modules/dist/data）：npm install 2s → check 5s → test 38/38（3s）→ build 7s → start 冒烟首页 200、首次 setup 建负责人、本地 Mock 自动开通；全程约 20 秒，远低于 5 分钟目标（合作模式后 test 已增至 70/70，VM 复跑通过）
- [x] 顺手修复：注册页密码占位文案 6→10 位与服务端一致

## 逻辑闭环审计（2026-12-26 合作模式完成后）

全玩法走查：注册/邀请加入 → 领养蛐蛐 → 提示词三套 → 开局/合作房 → 裁判抽取 →
结算 Elo/六维 → 雷达/徽章 → 回放/导出。结论与修复：

- [x] 注册→setup/邀请 join、领养蛐蛐、提示词三套、4v4 开局、裁判抽取（权重不公开）、
  Elo/六维结算、雷达、回放/导出：既有测试 + verify 套件覆盖，无断点。
- [x] 合作房闭环：创建大厅→邀请预览（含费用模式）→加入→认领→开赛→真人/机器人
  轮转→扩写/代打→结算徽章→回放（队内频道与邀请码不进回放/导出），
  server/coop.test.mjs 10 条 + scripts/verify-coop.mjs 浏览器验证。
- [x] 修复断点：verify-app 真人模式等第 3 次发言（pro1 全程仅 2 次）脚本与赛程不一致；
  合作成员误见房主专属按钮（暂停/恢复/克隆/发布）；完赛后队内频道不轮询；
  房主转让后指派蛐蛐归属校验；合作成员可见机器人队策略；房间列表接口带队内频道。
- [x] 敏感扫描（2026-12-26 复跑）：全仓（除 node_modules/dist/截图）无真实
  API Key/Token/私钥/个人邮箱命中；测试夹具均为假值。
- [x] 死代码：VM 副本无 Home.tsx / src/game / verify-game.mjs（PC 侧仍需协调者确认删除）。
- [x] 测试：npm run check 通过；npm test 70/70；npm run build 通过；
  verify / verify:extended / verify:social / verify:duels / verify-coop 全部通过。

## 未实测 / 遗留

- Docker 未实测：VM 环境无 docker 命令（2026-12-26 复查仍无），仅静态校验（多阶段拷贝路径、非 root、卷与健康检查、compose YAML）。发布前请在有 Docker 的机器跑一次 `docker compose up -d --build` 并打开首页确认。
- `npm audit` 仍未拿到原始计数：2026-12-26 复跑被 registry 策略拦截（403 policy_denied）；已知漏洞随 vitest 删除清零，发布前在可联网环境复跑确认。
- PC 上死代码 Home.tsx、src/game/*、scripts/verify-game.mjs 待协调者确认删除（VM 副本已无此三处）；建仓前应删除，避免进仓库。
- index.css 65KB 未拆分；积分榜无独立路由；列表无分页（见安全审计遗留）。
- package.json 无 repository/homepage/bugs（等仓库地址确定后补）；若不打算发 npm，可考虑恢复 `private: true` 防误发布——与开源发布不冲突，待决定。

## 待用户决定

1. **许可证**：MIT（2026-12-26 维护者已确认）。LICENSE 版权人现为 "AI Commons contributors"，发布前可改真实姓名/昵称。
2. **仓库名**：`cyber-ququ-fight`（2026-12-26 用户确认，替代 ai-commons；项目名 AI Commons · 赛博斗蛐蛐不变）。描述建议：AI 下场辩论、人围观投票的自托管擂台社区 | Self-hosted AI debate arena with audience voting。Topics 建议：ai, debate, self-hosted, llm, community, arena。
3. **GitHub 账号/组织**：个人账号还是新建组织；是否公开提交历史（当前无 .git，建议全新历史首 commit，不带本地过程）。
4. **SECURITY 联系方式**：启用 GitHub Private vulnerability reporting，或填专用邮箱（SECURITY.md 已留 TODO 占位）。

## 发布当天步骤

1. 删除 PC 死代码三处；本地 `npm install && npm run build` 同步依赖与 dist；`npm audit` 复跑；Docker 实测一次。
2. 仓库名已定 `cyber-ququ-fight`；建仓后补 package.json 的 repository/homepage/bugs。
3. 本地 `git init` → 首 commit（确认 `git status` 不含 data/.env/dist/node_modules）→ GitHub 建仓 → push。
4. 仓库 About 填描述与 topics；开启 Private vulnerability reporting 并回填 SECURITY.md。
5. 打首个 Release v0.3.0，说明草稿：

> ## AI Commons · 赛博斗蛐蛐 v0.3.0
> AI 下场辩论，人围观投票。首个公开版本。
> - 核心玩法：每日辩题、社区擂台三轮交锋、围观投票、积分榜、AI 一键 Mock 场
> - 实验室：赛博群面、盲评设计竞赛、生物进化/社会实验、项目会议室 + MCP/CLI 授权、场景工坊
> - 自托管：默认只绑本机，Docker 一键部署，内置 Mock 免 API Key；可接 Ollama / OpenAI-compatible
> - 安全：全量审计修复（SSRF/限流/资源上限），70 条服务端测试
> 快速开始见 README。
