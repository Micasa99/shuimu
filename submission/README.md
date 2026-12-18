# 科学问题征集

门户的 `/submit/`、单文件手机预览和可选的本机服务共用 [编辑器](../public/submit/)。静态站点只提供试写。访问者无需认证，刷新后试写内容会丢失。使用前请确认没有填写真实联系方式、未公开数据或密钥。

## 在门户试写

在仓库根目录执行 `npm run dev`。可从三个入口进入同一张题卡。

| 入口 | 可以体验的内容 |
| --- | --- |
| [征题首页](http://127.0.0.1:4100/submit/?demo=login) | 校内和校外两种示例署名。手机上点月面卡可以先读示例。 |
| [直接写题](http://127.0.0.1:4100/submit/?demo=1) | 修改署名、分段写题、附材料和预览。 |
| [填写示例](http://127.0.0.1:4100/submit/?demo=example) | 编辑一份虚构的大气科学问题，下载 ZIP。 |

手机与桌面共用标题、正文、附件、署名和校验规则。手机可以随时切换题面、实验室现场、检验方式，点每段的「示例」只看当前段落的写法。输入时排版栏跟随可视窗口，点「完成」收起。点「全文预览」能跳回缺少内容或需要修改的段落。桌面保留连续文档。

宽度不超过 760 CSS 像素，或宽度不超过 960、高度不超过 520 的触屏横屏，使用分段编辑。分段标签支持方向键、Home 和 End。交互参考 [GOV.UK 提交前核对](https://design-system.service.gov.uk/patterns/check-answers/)、[Ionic 底部面板](https://ionicframework.com/docs/api/modal) 和 [W3C 触控目标](https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html)。

## 离线文件和验证

从仓库根目录运行，使用 Node.js 22.18 或以上版本。门户的普通构建不需要安装依赖。只有打包离线文件和运行浏览器检查才需要开发工具。

```sh
npm run test:submission
npm ci
npm run build
npm run offline
npx playwright install chromium webkit
npm run test:editor
BROWSER=webkit npm run test:editor
npm run test:offline
```

`dist/submit/mobile.html` 内含脚本、字体、图像和许可，可单独发送或直接打开。宽屏显示可切换三个入口的手机视图。常规构建会重建 dist，需要单文件时最后执行 `npm run offline`。

静态 HTML 用内容安全策略禁用联网收件和原生表单提交。即使删掉或更改 `demo` 参数，编辑器也只会进入试写。测试使用隔离账号、临时目录、模拟接口和随机回环端口。浏览器截图写到 `.dev/submission/`。实体手机的输入法候选条、文件选择器和手势返回仍需真机验证。

## 可选的独立收题服务

以下操作与门户开发服务器分开。只有单独运行 `npm --prefix submission start` 才会启动本机收题服务，默认使用 `127.0.0.1:4391`。仅该服务为编辑器启用同源 API。请勿将本机登录模式转发给他人。使用不带 `demo` 的地址并确认提交，**会向已配置的服务写入材料**。设置 `SHUIMU_TRIAL=1` 也会真实写入，只是标记为联调示例。

- [身份与署名](AUTH.md)说明本机飞书账号和校园网关模式。校方网关尚未接入。登录后署名、草稿、当前段落和待补附件名按账号存在浏览器中。刷新后要重选附件。收到确认后才删除草稿。
- 收题表使用服务器上的 lark-cli 用户身份。将 `profile`、`base` 和 `table` 三个字段配置在 `~/.config/shuimu-submission/base.json`，也可设置 `SHUIMU_CONFIG`。字段约定见 [schema.mjs](schema.mjs)。`node submission/feishu.mjs` 只读检查字段，不读取投稿。请将凭据和配置留在仓库外。
- [云盘配置](CLOUD.md)说明仅上传链接与本机同步目录。没有云盘配置时，有附件的投稿需额外同意使用飞书存储。已配置的云盘出错时不会自动改投飞书。相同账号、内容和存储方式的重试使用同一收件编号。
- 每段最多 5 件附件，单件不超过 20 MiB，合计不超过 40 MiB。材料包包含 `01_problem/README.md`、`02_context/SETUP.md`、`03_verify/VERIFY.md` 及对应附件。联系方式单独保存。Markdown 预览禁用了原始 HTML 和外部图片，组件许可见 [markdown-it](../public/submit/vendor/markdown-it-LICENSE.txt)。
