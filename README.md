# 被窝柯基

被窝柯基是一只住在紫白条纹被子里的互动桌宠。项目包含微信小程序、网页原型和在 Mac 上运行的语音服务。

## 功能

- **首页互动**：摸头、拉耳朵、挠肚皮，拖动被角给柯基盖被子或把它叫醒。轻点或滑过星空，柯基会用眼睛看向触点，再轻轻偏头。
- **对话小舞台**：柯基会随聆听、等待回复和播放语音切换动作，也会看向手指、输入框和正在操作的语音消息。
- **语音与文字对话**：按住说话，边说边看转写，松开发送，上滑取消。也可以打字、朗读文字、重播语音或关闭自动朗读。聊天文字保存在当前设备，页面可以清空记录。

## 用微信开发者工具运行小程序

首页互动可以直接在模拟器里玩。语音识别、合成和联网对话需要另行启动语音服务。

1. 在 GitHub 仓库页面选择 **Code → Download ZIP**，解压到电脑。已安装 Git 时，也可以用下面的命令下载。

   ```bash
   git clone https://github.com/shyi655466/corgi-wechat.git
   ```

2. 安装微信开发者工具稳定版，用手机微信扫码登录。[微信开发者工具官方下载](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html)
3. 在工具里选择 **导入项目**，目录选择包含 `project.config.json` 的仓库根目录。用 ZIP 下载时，文件夹通常叫 `corgi-wechat-main`。项目配置会让工具从 `miniprogram/` 读取源码。
4. 选择 **小程序**项目类型。AppID 使用你有开发权限的小程序 AppID。有本项目开发权限时，可以沿用导入时填好的 AppID。
5. 点击 **编译**，在右侧模拟器里打开首页。点首页的 **语音** 可进入对话页。

## 启动语音服务

### 连接真实语音服务

1. 在 Mac 上安装 Node.js 24 或更新版本，用 `node -v` 检查版本。网关使用 Node.js 内置模块，可直接启动。[Node.js 下载](https://nodejs.org/zh-cn/download)
2. 准备豆包语音 API Key，并在豆包语音控制台开通流式语音识别和语音合成 3.0。需要联网生成回复时，再准备 DeepSeek API Key。[豆包语音控制台使用指南](https://docs.volcengine.com/docs/doubao-voice/console-guidance?lang=zh) · [DeepSeek 首次调用 API](https://api-docs.deepseek.com/zh-cn/)
3. 双击 `corgi-voice-gateway/启动语音服务.command`，也可以在仓库根目录的终端运行：

   ```bash
   zsh ./corgi-voice-gateway/启动语音服务.command
   ```

4. 按提示粘贴豆包语音 API Key 并按回车。输入时终端隐藏密钥。随后输入 DeepSeek API Key，或直接回车使用柯基的内置台词。密钥通过启动终端提供，请勿写入小程序源码或提交到仓库。
5. 看到终端打印语音服务地址后，保持窗口开启，回到微信开发者工具点击 **编译**。进入语音页，长按 **按住说话** 按钮，首次使用时允许麦克风权限，松开发送。结束测试时，在服务终端按 `Ctrl+C` 即可停止。

启动脚本会在 Mac 的局域网地址上监听 `8791`，并自动生成 `miniprogram/utils/voice-lan.local.js`。这个文件只用于当前局域网调试，已被 Git 忽略。

### 用手机真机调试

1. 让 Mac 和手机连到同一个 Wi-Fi，或让 Mac 连到手机热点，再启动语音服务。
2. 用手机浏览器打开终端打印的服务地址，并在末尾加上 `/voice/health`。能看到 `ready: true`，表示手机能连到网关。
3. 在微信开发者工具中重新编译，点击顶部的 **真机调试**，用手机微信扫码进入小程序。更换网络或服务地址后，重新启动网关、编译并扫码。

以上局域网地址用于开发调试。正式发布语音功能时，网关需要提供 HTTPS 和 WSS 地址，并在微信公众平台配置相应的 `request` 和 `socket` 合法域名。小程序的服务地址配置在 `miniprogram/utils/voice-config.js`。

### 没有 API Key 时试用语音界面

在仓库根目录运行以下命令，再按上面的步骤编译小程序：

```bash
node corgi-voice-gateway/server.mjs --mock --lan
```

模拟模式会返回固定的模拟转写、测试回复和静音音频，适合检查录音、转写面板和播放状态。

## 常见问题

- **导入后提示找不到 `app.json`**：重新选中包含 `project.config.json` 的仓库根目录。
- **模拟器提示域名校验失败**：在当前项目的 **详情 → 本地设置** 中，临时勾选「不校验合法域名」开头的选项，用于本机调试。手机请走上面的真机调试流程。
- **手机连不上语音服务**：确认两台设备在同一网络，Mac 上的服务窗口仍开着，并用手机检查 `/voice/health`。
- **提示端口 `8791` 已被占用**：先在旧的语音服务窗口按 `Ctrl+C`，再启动新窗口。
- **能收到文字回复但没有声音**：检查语音页的 **自动朗读回复** 开关，也可以点消息下方的 **生成语音**。若仍失败，检查豆包语音密钥和语音合成权限。

## 项目目录

| 路径 | 用途 |
| --- | --- |
| [`miniprogram/`](miniprogram/) | 微信小程序，包含桌宠首页、对话页和动作素材。 |
| [`corgi-voice-gateway/`](corgi-voice-gateway/) | Node.js 语音服务，连接豆包语音和 DeepSeek。 |
| [`corgi-prototype/dist/`](corgi-prototype/dist/) | 网页原型，本地双击其中的 `index.html` 即可试玩。 |
| [`project.config.json`](project.config.json) | 微信开发者工具的项目配置和源码入口。 |
