#!/bin/bash
# MagicRouter Studio · 一键部署 Vercel 生产环境
# 双击运行：清理误绑 + 切目录 + vercel --prod

# 加载 shell 配置让它能找到 node/vercel
[ -f "$HOME/.zshrc" ] && source "$HOME/.zshrc" 2>/dev/null
[ -f "$HOME/.bash_profile" ] && source "$HOME/.bash_profile" 2>/dev/null
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh" 2>/dev/null
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$PATH"

# 清掉之前误绑到 home 的链接（如果有）
if [ -d "$HOME/.vercel" ] && [ ! -L "$HOME/.vercel" ]; then
  echo "→ 清理 ~/.vercel 误绑..."
  rm -rf "$HOME/.vercel" "$HOME/.env.local" 2>/dev/null
fi

cd "/Users/chen/Library/Application Support/Claude/local-agent-mode-sessions/fcd2844a-76b9-4d21-9b28-861d976b50e5/724a8100-b0d4-414f-b38f-da70fd9a34ce/local_43b19cff-bc22-4d3e-b643-4891d96dde77/outputs" || {
  echo "❌ outputs 目录不存在"
  read -n 1 -s -r -p "按任意键关闭..."
  exit 1
}

clear
echo "==============================================="
echo "  🚀 MagicRouter Studio · 一键部署 Vercel"
echo "==============================================="
echo ""
echo "📂 当前目录: $(pwd)"
echo ""

# 检查 vercel
echo "→ 检查 Vercel CLI..."
vercel_version=$(vercel --version 2>/dev/null || echo "未安装")
echo "  $vercel_version"
if [[ "$vercel_version" == "未安装" ]]; then
  echo ""
  echo "❌ Vercel CLI 未安装。可以先跑：sudo npm install -g vercel"
  read -n 1 -s -r -p "按任意键关闭..."
  exit 1
fi

# 检查 .vercel 链接
echo ""
echo "→ 检查项目链接..."
if [ -f ".vercel/project.json" ]; then
  project_name=$(grep -o '"projectId":"[^"]*"' .vercel/project.json | head -1)
  echo "  ✓ 已链接到项目（projectId 存在）"
else
  echo "  ⚠ .vercel/project.json 不存在，第一次部署会让你重新选项目（选 magicrouter）"
fi

# 开始部署
echo ""
echo "==============================================="
echo "  开始部署生产环境（约 60 秒）"
echo "==============================================="
echo ""
vercel --prod

ret=$?
echo ""
if [ $ret -eq 0 ]; then
  echo "==============================================="
  echo "  ✅ 部署完成！把上面的 Production URL 复制告诉 Claude"
  echo "==============================================="
else
  echo "==============================================="
  echo "  ⚠ 部署遇到问题，把上面的错误截图给 Claude"
  echo "==============================================="
fi
echo ""
read -n 1 -s -r -p "按任意键关闭此窗口..."
