# 让征题材料进入清华云盘

在**收题服务运行的电脑**上，把筹备组已有的仅上传链接保存在 `~/.config/shuimu-submission/cloud.json`。请把文件权限设为仅本人可读写（600）。以下是格式示例。

```json
{
  "uploadLink": "https://cloud.tsinghua.edu.cn/u/d/替换为真实令牌/",
  "parentDir": "/"
}
```

- `uploadLink` 填完整的仅上传链接。链接必须允许服务端直接上传。需要额外密码或网页登录的链接尚未适配。不要把链接粘到浏览器表单、飞书字段、代码库或日志中。
- `parentDir` 填链接指向的文件夹在资料库内的绝对路径。资料库根目录填 `/`，根下的「挑战赛征题」文件夹填 `/挑战赛征题`。
- 在仓库根目录运行 `node submission/cloud.mjs` 可离线检查配置格式。配置后刷新页面，先用一份不含敏感信息的样例，由筹备组在云盘按收件编号核对材料。
- 每道题使用独立的收件编号目录，下面是 `01_problem`、`02_context` 和 `03_verify`。服务端依次上传正文与附件，按文件名、字节数和文件编号核对回执。网络中断时可能已经写入部分文件。相同内容重试会复用路径，申请替换同名文件。

**其他部署方式**　环境变量 `SB_CLOUD_TOKEN`（仅令牌）和 `SB_CLOUD_DIR` 优先于文件配置。可以用 `SHUIMU_CLOUD_CONFIG` 指向另一份配置文件的绝对路径。也可以单独设置 `SHUIMU_CLOUD_FOLDER`，指向已由清华云盘客户端同步的现有本机目录。此模式只确认本机已写入，远端同步状态请在客户端查看。

核对依据包括[清华大学云盘客户端指南](https://its.tsinghua.edu.cn/1wzcycejdh_content.jsp?wbnewsid=3935&wbtreeid=1775)、Seafile 的[获取共享上传地址](https://seafile-api.readme.io/reference/get_api-v2-1-upload-links-token-upload)和[文件上传参数](https://seafile-api.readme.io/v12.0/reference/post_seafhttp-upload-api-upload-token-ret-json-1)。本模块以隔离测试验证了请求格式与错误处理，尚未在校方云盘实测。
