#!/bin/zsh
set -e
cd -- "${0:A:h}"
node_bin=$(command -v node || true)
supported_node() {
  [[ -x "$1" ]] && "$1" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)'
}
if ! supported_node "$node_bin"; then
  node_bin=/Applications/ChatGPT.app/Contents/Resources/node
fi
if ! supported_node "$node_bin"; then
  print -u2 '请安装 Node.js 24 或更新版本后重试。'
  exit 1
fi
if [[ -z "${DOUBAO_VOICE_API_KEY:-}" ]]; then
  while [[ -z "${DOUBAO_VOICE_API_KEY//[[:space:]]/}" ]]; do
    read -rs 'DOUBAO_VOICE_API_KEY?粘贴豆包语音控制台的 API Key（输入不显示），按回车启动：'
    print
  done
fi
if [[ -z "${DEEPSEEK_API_KEY:-}" ]]; then
  read -rs 'DEEPSEEK_API_KEY?粘贴 DeepSeek API Key（输入不显示，留空会使用内置台词），按回车启动：'
  print
fi
export DOUBAO_VOICE_API_KEY DEEPSEEK_API_KEY
exec "$node_bin" server.mjs --lan
