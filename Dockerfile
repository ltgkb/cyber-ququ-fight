# AI Commons · 赛博斗蛐蛐 —— 多阶段构建
# 安全说明：服务端默认只绑 127.0.0.1；容器内必须绑 0.0.0.0 才能被端口映射访问，
# 因此这里显式设置 HOST=0.0.0.0。对外暴露时请只映射到宿主机回环地址
# （docker-compose.yml 已默认 127.0.0.1:4173），公网部署必须置于 HTTPS 反向代理之后。

# ---- 构建阶段 ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

# ---- 运行阶段 ----
FROM node:22-alpine AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4173 \
    AI_COMMONS_DATA=/data
WORKDIR /app
# 只带运行所需：服务端代码、构建产物、生产依赖
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
# 数据卷：用户数据与密钥文件都在 /data，务必持久化并备份
RUN mkdir -p /data && chown -R node:node /data /app
VOLUME ["/data"]
USER node
EXPOSE 4173
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:4173/ || exit 1
CMD ["node", "server/index.mjs"]
