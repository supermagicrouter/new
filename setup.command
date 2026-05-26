#!/bin/bash
# HappyHorse Studio · 一键启动脚本
# 双击运行：自动 cd → 装依赖 → 启动服务

# .command 文件不会自动 source ~/.zshrc，先手动加载让它能找到 nvm/Homebrew 装的 node
[ -f "$HOME/.zshrc" ] && source "$HOME/.zshrc" 2>/dev/null
[ -f "$HOME/.bash_profile" ] && source "$HOME/.bash_profile" 2>/dev/null
[ -f "$HOME/.profile" ] && source "$HOME/.profile" 2>/dev/null

# 显式加载 nvm
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh" 2>/dev/null

# 把常见 node 安装路径加到 PATH
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$PATH"
# 如果有 nvm 装的版本，把最新的一个加进 PATH
if [ -d "$HOME/.nvm/versions/node" ]; then
  latest_nvm_node=$(ls -1 "$HOME/.nvm/versions/node" 2>/dev/null | sort -V | tail -1)
  [ -n "$latest_nvm_node" ] && export PATH="$HOME/.nvm/versions/node/$latest_nvm_node/bin:$PATH"
fi

cd "/Users/chen/Library/Application Support/Claude/local-agent-mode-sessions/fcd2844a-76b9-4d21-9b28-861d976b50e5/724a8100-b0d4-414f-b38f-da70fd9a34ce/local_43b19cff-bc22-4d3e-b643-4891d96dde77/outputs" || {
  echo "❌ outputs 目录不存在"
  read -n 1 -s -r -p "按任意键关闭..."
  exit 1
}

clear
echo "==============================================="
echo "  🐎 HappyHorse Studio · 一键启动"
echo "==============================================="
echo ""
echo "📂 工作目录: $(pwd)"
echo ""

# 1. 检查 Node.js
echo "→ 检查 Node.js 版本..."
node_version=$(node -v 2>/dev/null || echo "未安装")
echo "  Node: $node_version"
if [[ "$node_version" == "未安装" ]]; then
  echo ""
  echo "❌ 没找到 Node.js"
  echo ""
  echo "已尝试的路径："
  echo "  - /opt/homebrew/bin（Apple Silicon Homebrew）"
  echo "  - /usr/local/bin（Intel Homebrew / 官方安装包）"
  echo "  - ~/.nvm/versions/node/...（nvm）"
  echo "  - ~/.volta/bin（volta）"
  echo ""
  echo "请用以下任一方式安装："
  echo ""
  echo "  方式 1（最简单）：用 Homebrew"
  echo "    /bin/bash -c \"\$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)\""
  echo "    brew install node"
  echo ""
  echo "  方式 2：到 https://nodejs.org 下载 LTS 版 .pkg 安装包双击安装"
  echo ""
  echo "  方式 3：用 nvm（推荐开发者用）"
  echo "    curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.7/install.sh | bash"
  echo "    nvm install --lts"
  echo ""
  echo "装完后再次双击 setup.command 即可。"
  echo ""
  read -n 1 -s -r -p "按任意键关闭..."
  exit 1
fi

# 2. 清理占用 3000 端口的旧进程
echo ""
echo "→ 清理 3000 端口上可能的旧进程..."
old_pids=$(lsof -ti :3000 2>/dev/null)
if [[ -n "$old_pids" ]]; then
  echo "  发现旧进程 PID: $old_pids，清理中..."
  echo "$old_pids" | xargs kill -9 2>/dev/null
  sleep 1
  echo "  ✓ 已清理"
else
  echo "  ✓ 端口空闲"
fi

# 3. 检查 .env
echo ""
echo "→ 检查 .env 文件..."
if [[ -f .env ]]; then
  if grep -q "^DASHSCOPE_API_KEY=sk-" .env; then
    key_prefix=$(grep "^DASHSCOPE_API_KEY=" .env | head -1 | cut -c1-30)
    echo "  ✓ .env 已含有效 API Key（${key_prefix}...）"
  else
    echo "  ⚠ .env 存在，但里面没有有效的 DASHSCOPE_API_KEY"
  fi
else
  echo "  ❌ .env 不存在！"
  read -n 1 -s -r -p "按任意键关闭..."
  exit 1
fi

# 4. 装依赖（缺什么装什么）
echo ""
echo "→ 检查依赖..."
needs_install=false
[[ ! -d node_modules/dotenv ]] && needs_install=true
[[ ! -d node_modules/express ]] && needs_install=true
[[ ! -d node_modules/cors ]] && needs_install=true

if [[ "$needs_install" == "true" ]]; then
  echo "  正在安装 dotenv / express / cors（首次约 20 秒）..."
  npm install --silent 2>&1 | tail -5
  if [[ ! -d node_modules/dotenv ]]; then
    echo ""
    echo "❌ 装依赖失败，请手动跑 npm install 看报错"
    read -n 1 -s -r -p "按任意键关闭..."
    exit 1
  fi
  echo "  ✓ 依赖安装完成"
else
  echo "  ✓ 依赖已就位"
fi

# 5. 启动服务
echo ""
echo "==============================================="
echo "  启动服务（按 Ctrl+C 停止）"
echo "==============================================="
echo ""
node server.js
