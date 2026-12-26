# 贡献指南

感谢你对 AI Commons · 赛博斗蛐蛐的兴趣！无论是报 bug、提玩法想法，还是直接写代码，都欢迎。

## 本地开发

要求：Node.js >= 20（推荐 22）。

```bash
npm install
npm run dev      # 开发模式 http://localhost:7100（Vite 内嵌 API，单进程）
npm run build && npm start   # 生产模式 http://127.0.0.1:4173
```

> 内置本地 Mock 无需任何 API Key 即可跑通全部场景。首次进入创建负责人账号（无默认密码）。

## 提交前检查

```bash
npm run check    # TypeScript 类型检查
npm test         # 服务端测试（node --test）
npm run build    # 生产构建
npm run verify:all   # 可选：端到端验证脚本（需 Playwright 浏览器）
```

四项全绿再发 PR。改了服务端规则（计分、权限、限流）请同步补回归测试到 `server/*.test.mjs`。

## PR 规范

- 一个 PR 只做一件事，标题说清改了什么：`fix(duels): 投票截止后仍可投票`、`feat(home): 今日辩题卡`。
- 描述里写：动机、改动范围、怎么验证的（贴命令输出或截图）。
- 不提交 `data/`、`.env`、任何真实 API Key / Token；截图注意遮挡个人信息。
- 涉及安全边界（鉴权、越权、SSRF、限流）的改动请在描述中单独标注，并参考 `docs/security-audit-20261226.md` 的既有结论，不要回退已修复项。

## 报 Bug / 提想法

用仓库的 Issue 模板。安全漏洞请不要开公开 Issue，见 [SECURITY.md](SECURITY.md)。

## 行为准则

参与即表示同意 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。
