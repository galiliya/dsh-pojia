# npm 发布：踩坑记录与正确路径

2026-12-04。目标是让 `dsh-pojia` 上 npm，进而被 `awesome-dsh-plugin`（插件市场索引）收录。

## 结论先行

**npm 现在只有一条路能发布：账号启用 2FA（security key）+ Trusted Publishing（OIDC）。**
长期 token 路线在 2027-01 前就会死，bypass 2FA 的 granular token 在 2026-12 已经只能读和 stage。

## 一、npm 2026 的三条硬限制

| 限制 | 实测表现 |
|---|---|
| 2FA 只剩 security key（TOTP 已下线） | `Enable 2FA` 页面只有 `Security key` 一项；HTML 里 `authenticator: 0` |
| 未开 2FA 时 `npm publish` 被强制转 staged | 首次发布创建占位 `0.0.0-stage`，真版本进 staged 队列等批准 |
| bypass 2FA 的 token 不能做账号变更 | `publish` 只 stage、`unpublish` 403、`trust` 403、`profile get` 403 |

## 二、踩过的坑（按顺序）

1. **`claude` 走 `/chat/completions` 报 503** —— 与本主题无关但同期踩到：必须走 `/v1/messages`。
2. **网页 2FA 只给 security key** —— Windows 无平台认证器时弹「请将安全密钥插入 USB 端口」，ego 浏览器里点 `Add security key` 直接 `Device registration failed`（自动化浏览器拿不到平台认证器）。
3. **生成 bypass 2FA 的 granular token 成功**，但它的权限只够「读 + stage」。
4. **`npm publish` 产生 0.0.0-stage 占位** —— 账号当时没 2FA，npm 强制 staged。
5. **`npm publish` 再跑 → 409** `Cannot publish over previously staged version "1.2.1"`。
6. **Staged Packages 页面显示「没有待审核版本」** —— 但包页面写着 `awaiting a staged release`。状态不一致：那条 staged 记录是「账号无 2FA 时」产生的孤儿，没有真正进审核队列。
7. **`npm unpublish dsh-pojia@1.2.1 --force`** → 输出 `- dsh-pojia` 但包还在（占位没删掉）。
8. **`npm unpublish dsh-pojia --force`** → 403（bypass token 无权限）。
9. **升级到 npm 12.2.3 用 `npm stage list/approve`** → `No staged versions`（CLI 看不到孤儿记录）。
10. **改版本号 1.2.2 重发** → 同样卡住；`npm stage publish` 报 `Cannot stage previously published version "1.2.2"`。
11. **网页包设置页被 Cloudflare 挡住**（ego 浏览器被判机器人）。
12. **`npm login --auth-type=web`** → 跳到 `/escalate/otp`，**要 email OTP**，页面明说「if you enable two-factor authentication, you can use your device instead」——反证账号当时**没启用 2FA**。

## 三、正确路径

```
1. 手机浏览器打开 npmjs.com → 登录 → Settings → Enable 2FA
   → Security key → Continue → 命名 → Add security key → 手机指纹/面容
   （存好 recovery codes）
2. 终端：npm login --auth-type=web     ← 这次会要设备认证，不再要 email 码
3. 清掉卡死的占位：npm unpublish dsh-pojia --force
   （若提示名字冷却，等 24h 或换包名）
4. npm publish --access public
5. 配 Trusted Publisher：npm 包设置 → Trusted Publisher →
   owner=galiliya · repo=dsh-pojia · workflow=npm-publish.yml
6. 仓库变量 NPM_TRUSTED_PUBLISHER=true，之后推 tag 由 CI 自动发
```

## 四、换包名的备选

如果 `dsh-pojia` 名字因 unpublish 进入冷却：

| 包名 | 备注 |
|---|---|
| `@aatrox01/dsh-pojia` | scoped，一定可用；安装 `npm i @aatrox01/dsh-pojia` |
| `dsh-pojia-armor` | 公共名，但首发同样要 2FA |

改包名要同步：`package.json.name`、README 安装命令、`awesome-dsh-plugin` 的 PR 条目、`lib/release-update.js` 里的下载源（目前走 GitHub Release，不受影响）。

## 五、当前状态（2026-12-04）

| 项 | 状态 |
|---|---|
| GitHub Release v1.2.1 | ✅ 正常，`installer.zip` 1918 KB |
| npm `dsh-pojia` | ⚠️ 只有占位 `0.0.0-stage`，1.2.1/1.2.2 卡在孤儿 staged 状态 |
| `~/.npmrc` | 有 bypass token（只够读+stage，`.gitignore` 已忽略） |
| `.github/workflows/npm-publish.yml` | ✅ 已就绪，等 `NPM_TRUSTED_PUBLISHER=true` 生效 |
| 市场收录 | ⏸ 等 npm 发布后提 PR |

## 六、给下一位维护者

- **别再用 bypass 2FA 的 token 试发布**，它只会制造孤儿 staged 记录，清理起来更麻烦。
- **发布前先确认 2FA 是真启用的**：`npm login --auth-type=web` 如果跳 `/escalate/otp` 要 email 码，就是没启用。
- **ego/自动化浏览器过不了 Cloudflare**，npm 网页操作要在真人浏览器里做。
- staged 的孤儿状态 npm 自己不一致（包页说等待审核、Staged Packages 说没有），别在这上面耗时间，直接 `unpublish` 清掉重发。

## 七、账号临时封禁（2026-12-04 实测）

短时间内在 npm 上连续做敏感操作（配 2FA → 生成 bypass token → publish → unpublish → trust → 改版本重发 → stage publish），第 6 次左右触发风控：

```
403 Forbidden - POST /-/stage/package/dsh-pojia
  Your account has been temporarily suspended due to a recent security-sensitive action.
```

**这不是权限问题，是风控封禁**，等它自己解除（通常几小时到 24 小时）。期间**不要反复重试**，重试可能延长封禁。

### 解除后的推荐顺序（一次做完，别再试探）

```
1. 先解决 workflow 文件的推送权限
   终端：gh auth refresh -h github.com -s workflow
   （gh token 默认只有 repo/gist/read:org/admin:public_key，没有 workflow 时
     GitHub 直接拒绝任何 .github/workflows/ 的增改）

2. 推 .github/workflows/npm-publish.yml（本仓库已写好，等 scope）

3. 配 Trusted Publisher（注意顺序：workflow 必须先存在于 GitHub，
   否则 npm 的 POST /-/package/<pkg>/trust 返回 400）
   npm trust github dsh-pojia --repo galiliya/dsh-pojia --file npm-publish.yml --yes

4. 仓库变量 NPM_TRUSTED_PUBLISHER=true

5. 推 tag → CI 用 OIDC 发布（不需要 2FA，也不受 2027 限制）
```

### 为什么不能靠 `npm publish` 手动发

账号用 security key 时，`npm publish` / `unpublish` / `trust` 每次都要 **WebAuthn 断言**。CLI 拿不到断言（key 在手机上，电脑无平台认证器），而 npm 把 EOTP 的授权 URL 脱敏成 `***`（终端和日志里都是），外部无法代点。

**唯一的 CLI 变通**：在**真实 TTY 终端窗口**里跑（`Start-Process powershell -NoExit`），npm 会自己把 URL 交给浏览器；但这仍然要求用户当场点授权，且每次操作都要点一次。

