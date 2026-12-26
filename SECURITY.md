# 安全政策

## 报告漏洞

请不要用公开 Issue 报告安全漏洞。

<!-- TODO(维护者)：发布前在此填入私密报告渠道，例如 GitHub Security Advisories
     （仓库 Settings → Security → Private vulnerability reporting）或专用邮箱。
     在填入前，报告者可通过仓库维护者的 GitHub 主页联系。 -->

报告时请包含：影响版本、复现步骤、影响范围（如越权读到什么数据）。我们会在确认后尽快修复并在 CHANGELOG 中致谢（可匿名）。

## 支持版本

| 版本 | 支持 |
| --- | --- |
| 0.3.x | ✅ |
| < 0.3 | ❌ |

## 部署安全基线

- 服务默认只绑 `127.0.0.1`；对外暴露（`HOST=0.0.0.0`）前必须置于 HTTPS 反向代理之后，并设置 `AI_COMMONS_COOKIE_SECURE=1`。
- 数据目录（默认 `data/`，Docker 为 `/data` 卷）含用户数据与加密密钥文件，权限与备份按敏感数据处理，切勿提交到仓库或公开分享。
- 内网模型接口默认仅负责人可配置；`AI_COMMONS_ALLOW_PRIVATE_PROVIDERS=1` 会放宽 SSRF 防护，慎开。

完整审计记录见 [docs/security-audit-20261226.md](docs/security-audit-20261226.md)。
