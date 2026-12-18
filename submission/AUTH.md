# 登录与署名

本机运行时点击登录，会验证服务器所在电脑的飞书工作账号。这条路径适合本人在本机使用。校园统一身份认证需要校方网关，当前交付未连接校方系统。

## 本机单人使用

默认 `SHUIMU_AUTH_MODE=local`。只接受回环地址的同源请求，拒绝代理转发标记。请勿把这个模式转发给他人，访问者会使用同一个工作账号。登录账号由 `SHUIMU_LOGIN_PROFILE` 指定，默认 `work`。飞书收题表的写入账号在服务器上单独配置。

用户明确登录后，服务用 `lark-cli auth status --json --verify` 确认身份，再用 `contact +search-user --user-ids me --as user` 读取本人的可见信息。没有提供的资料留空。题卡署名可独立修改，修改内容不会写回通讯录。登录标识与署名分开，由服务根据身份来源和账号生成稳定的散列标识。

如需为本机单人补充常用信息，可在用户主目录的 `.config/shuimu-submission/profile.json` 保存含 `id`、`department`、`lab`、`domain` 和 `email` 的 JSON 对象。`id` 使用登录后 `GET /api/session` 响应的 `user.id`。只有账号匹配时才补齐空白字段。该文件留在项目外。

## 校级认证网关

上线前须由校方登记访问入口并接入实际统一认证。HTTPS 网关与收题服务部署在同一主机，收题服务仍绑定回环地址。网关应覆盖客户端自带的两个认证头，保留原始请求路径、查询串和 Origin，将 Host 设置为已登记的外部域名，并禁止缓存 API 响应。

服务与网关由运维安全注入以下配置。

- `SHUIMU_AUTH_MODE=campus`
- `SHUIMU_PUBLIC_ORIGIN` 为校方登记的完整 HTTPS 来源，不含路径。
- `SHUIMU_GATEWAY_SECRET` 为两端共享的高熵随机密钥，至少 32 字节。请勿放进网页、仓库或日志。校园模式缺少配置会拒绝启动。

网关先完成身份核验，再为每个发往 API 的请求生成一次性凭证。以下片段运行在网关侧，`user` 只来自已验证的校方会话。密钥按 UTF-8 字符串使用。转发时路径与查询串须逐字节一致。

```js
import { createHmac, randomBytes } from 'node:crypto'

function campusHeaders(user, method, requestPath, origin, secret) {
  const claims = {
    sub: user.stableAccountId,
    name: user.name, email: user.email, department: user.department,
    lab: user.lab, domain: user.domain,
    iat: Math.floor(Date.now() / 1000),
    nonce: randomBytes(16).toString('hex'),
  }
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url')
  const signed = ['shuimu-v1', origin, method, requestPath, payload].join('\n')
  return {
    'X-Shuimu-Identity': payload,
    'X-Shuimu-Signature': createHmac('sha256', secret).update(signed).digest('hex'),
  }
}
```

`sub` 是校方稳定且唯一的账号字符串。签发时间与服务器时间相差最多 30 秒。每次请求使用新的随机数。登录后，当前网关身份还必须与收题会话身份匹配。网关应对原始请求体、终端到网关的 HTTPS 连接和网关到本机服务的转发负责。服务端只用内存保存会话和防重放记录，适用于单个服务进程。

## 接口与检查

- `GET /api/session` 查看模式和当前登录状态。未登录时 `user` 为空。
- `POST /api/login` 使用当前模式登录。客户端无需也不能通过表单指定真实身份。
- `POST /api/logout` 清除本服务会话。飞书 CLI 或校园网关的上游登录状态保留。

会话期限一小时。Cookie 启用 HttpOnly 和 SameSite=Strict，校园模式另启用 Secure。服务重启后需要重新登录。用 `node --test submission/auth.test.mjs` 可在隔离环境验证本机登录和签名校验。校方真实网关仍需单独联调。
