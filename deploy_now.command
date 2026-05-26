#!/bin/bash
# MagicRouter · 一键部署生产环境（仅 cd + vercel --prod，无任何删除操作）
[ -f "$HOME/.zshrc" ] && source "$HOME/.zshrc" 2>/dev/null
[ -f "$HOME/.bash_profile" ] && source "$HOME/.bash_profile" 2>/dev/null
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh" 2>/dev/null
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$PATH"

cd "/Users/chen/Library/Application Support/Claude/local-agent-mode-sessions/fcd2844a-76b9-4d21-9b28-861d976b50e5/724a8100-b0d4-414f-b38f-da70fd9a34ce/local_43b19cff-bc22-4d3e-b643-4891d96dde77/outputs" || {
  echo "❌ 项目目录不存在"; read -n 1 -s -r -p "按任意键关闭..."; exit 1;
}

clear
echo "==============================================="
echo "  🚀 MagicRouter · 部署生产环境 (vercel --prod)"
echo "==============================================="
echo "📂 $(pwd)"
echo ""
vercel_version=$(vercel --version 2>/dev/null || echo "未安装")
echo "→ Vercel CLI: $vercel_version"
if [[ "$vercel_version" == "未安装" ]]; then
  echo "❌ 未找到 vercel 命令。先跑：sudo npm install -g vercel"
  read -n 1 -s -r -p "按任意键关闭..."; exit 1
fi
echo ""
vercel --prod
ret=$?
echo ""
if [ $ret -eq 0 ]; then
  echo "==============================================="
  echo "  ✅ 部署完成！把上面的 Production URL 发给 Claude"
  echo "==============================================="
else
  echo "==============================================="
  echo "  ⚠ 部署出错，把上面的报错截图发给 Claude"
  echo "==============================================="
fi
echo ""
read -n 1 -s -r -p "按任意键关闭此窗口..."
