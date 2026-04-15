#!/bin/bash
# ============================================
# Claude Code Configuration Restore Script
# ============================================
# Usage: bash restore-claude-config.sh <backup_dir>
# Example: bash restore-claude-config.sh D:/claude-config-backup/20260415_120000
#
# Prerequisites:
#   1. Claude Code installed: npm install -g @anthropic-ai/claude-code
#   2. Logged in: claude auth login

set -euo pipefail

BACKUP_DIR="${1:?Usage: bash restore-claude-config.sh <backup_dir>}"
CLAUDE_HOME="$HOME/.claude"

if [ ! -d "$BACKUP_DIR" ]; then
  echo "ERROR: Backup directory not found: ${BACKUP_DIR}"
  exit 1
fi

echo "============================================"
echo " Claude Code Config Restore"
echo " Source: ${BACKUP_DIR}"
echo " Target: ${CLAUDE_HOME}"
echo "============================================"
echo ""

restored=0

restore_file() {
  local src="$1"
  local dest_dir="$2"
  if [ -f "$src" ]; then
    mkdir -p "$dest_dir"
    cp "$src" "$dest_dir/"
    ((restored++))
    echo "  [OK] $(basename "$src")"
  fi
}

restore_dir() {
  local src="$1"
  local dest="$2"
  if [ -d "$src" ]; then
    mkdir -p "$(dirname "$dest")"
    cp -r "$src" "$dest"
    local count=$(find "$dest" -type f | wc -l)
    ((restored += count))
    echo "  [OK] $(basename "$src")/ (${count} files)"
  fi
}

# ── 1. Global config files ──
echo ">> Restoring global config files"
mkdir -p "${CLAUDE_HOME}"
restore_file "${BACKUP_DIR}/CLAUDE.md" "${CLAUDE_HOME}"
restore_file "${BACKUP_DIR}/AGENTS.md" "${CLAUDE_HOME}"
restore_file "${BACKUP_DIR}/settings.json" "${CLAUDE_HOME}"
restore_file "${BACKUP_DIR}/settings.local.json" "${CLAUDE_HOME}"
restore_file "${BACKUP_DIR}/marketplace.json" "${CLAUDE_HOME}"
restore_file "${BACKUP_DIR}/plugin.json" "${CLAUDE_HOME}"
echo ""

# ── 2. Rules ──
echo ">> Restoring rules"
restore_dir "${BACKUP_DIR}/rules" "${CLAUDE_HOME}/rules"
echo ""

# ── 3. Agents ──
echo ">> Restoring agents"
restore_dir "${BACKUP_DIR}/agents" "${CLAUDE_HOME}/agents"
echo ""

# ── 4. Hooks ──
echo ">> Restoring hooks"
restore_file "${BACKUP_DIR}/hooks/hooks.json" "${CLAUDE_HOME}/hooks"
echo ""

# ── 5. MCP configs ──
echo ">> Restoring MCP configs"
restore_file "${BACKUP_DIR}/mcp-configs/mcp-servers.json" "${CLAUDE_HOME}/mcp-configs"
echo ""

# ── 6. Commands ──
echo ">> Restoring commands"
restore_dir "${BACKUP_DIR}/commands" "${CLAUDE_HOME}/commands"
echo ""

# ── 7. Plugin state ──
echo ">> Restoring plugin state"
mkdir -p "${CLAUDE_HOME}/plugins"
restore_file "${BACKUP_DIR}/plugins/installed_plugins.json" "${CLAUDE_HOME}/plugins"
restore_file "${BACKUP_DIR}/plugins/known_marketplaces.json" "${CLAUDE_HOME}/plugins"
restore_file "${BACKUP_DIR}/plugins/blocklist.json" "${CLAUDE_HOME}/plugins"
echo ""

# ── 8. ECC state ──
echo ">> Restoring ECC state"
restore_file "${BACKUP_DIR}/ecc/install-state.json" "${CLAUDE_HOME}/ecc"
echo ""

# ── 9. Project memories ──
echo ">> Restoring project memories"
if [ -d "${BACKUP_DIR}/projects" ]; then
  for proj_dir in "${BACKUP_DIR}/projects"/*/; do
    proj_name=$(basename "$proj_dir")
    if [ -d "${proj_dir}memory" ]; then
      restore_dir "${proj_dir}memory" "${CLAUDE_HOME}/projects/${proj_name}/memory"
    fi
  done
fi
echo ""

# ── 10. Korean backups ──
echo ">> Restoring Korean backups"
restore_dir "${BACKUP_DIR}/한글정보" "D:/한글정보"
echo ""

# ── Summary ──
echo "============================================"
echo " Restore complete!"
echo " Files restored: ${restored}"
echo "============================================"
echo ""
echo "Post-restore checklist:"
echo "  1. Run 'claude' to verify it starts correctly"
echo "  2. ECC plugin: run '/configure-ecc' to reinstall"
echo "  3. MCP servers: update API keys in mcp-servers.json"
echo "     - GITHUB_PERSONAL_ACCESS_TOKEN"
echo "     - FIRECRAWL_API_KEY"
echo "     - EXA_API_KEY"
echo "     - FAL_KEY"
echo "     - Other *_HERE placeholders"
echo "  4. Project CLAUDE.md files are in:"
echo "     ${BACKUP_DIR}/project-claudes/"
echo "     Copy each to its project root after cloning repos"
echo "  5. Run 'claude auth login' if not already logged in"
