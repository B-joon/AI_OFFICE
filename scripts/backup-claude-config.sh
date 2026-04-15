#!/bin/bash
# ============================================
# Claude Code Configuration Backup Script
# ============================================
# Usage: bash scripts/backup-claude-config.sh [backup_dir]
# Default backup dir: D:/claude-config-backup
#
# 포맷 후 복원: bash scripts/restore-claude-config.sh [backup_dir]

set -euo pipefail

BACKUP_ROOT="${1:-D:/claude-config-backup}"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
BACKUP_DIR="${BACKUP_ROOT}/${TIMESTAMP}"
CLAUDE_HOME="$HOME/.claude"

echo "============================================"
echo " Claude Code Config Backup"
echo " Source: ${CLAUDE_HOME}"
echo " Target: ${BACKUP_DIR}"
echo "============================================"
echo ""

mkdir -p "${BACKUP_DIR}"

# Track stats
copied=0
skipped=0

backup_file() {
  local src="$1"
  local dest_dir="$2"
  if [ -f "$src" ]; then
    mkdir -p "$dest_dir"
    cp "$src" "$dest_dir/"
    ((copied++))
    echo "  [OK] $(basename "$src")"
  else
    ((skipped++))
    echo "  [SKIP] $(basename "$src") (not found)"
  fi
}

backup_dir() {
  local src="$1"
  local dest="$2"
  if [ -d "$src" ]; then
    mkdir -p "$(dirname "$dest")"
    cp -r "$src" "$dest"
    local count=$(find "$dest" -type f | wc -l)
    ((copied += count))
    echo "  [OK] $(basename "$src")/ (${count} files)"
  else
    ((skipped++))
    echo "  [SKIP] $(basename "$src")/ (not found)"
  fi
}

# ── 1. Global config files ──
echo ">> Global config files"
backup_file "${CLAUDE_HOME}/CLAUDE.md" "${BACKUP_DIR}"
backup_file "${CLAUDE_HOME}/AGENTS.md" "${BACKUP_DIR}"
backup_file "${CLAUDE_HOME}/settings.json" "${BACKUP_DIR}"
backup_file "${CLAUDE_HOME}/settings.local.json" "${BACKUP_DIR}"
backup_file "${CLAUDE_HOME}/marketplace.json" "${BACKUP_DIR}"
backup_file "${CLAUDE_HOME}/plugin.json" "${BACKUP_DIR}"
echo ""

# ── 2. Rules (coding style, testing, security, etc.) ──
echo ">> Rules"
backup_dir "${CLAUDE_HOME}/rules" "${BACKUP_DIR}/rules"
echo ""

# ── 3. Custom agents ──
echo ">> Agents"
backup_dir "${CLAUDE_HOME}/agents" "${BACKUP_DIR}/agents"
echo ""

# ── 4. Hooks ──
echo ">> Hooks"
backup_file "${CLAUDE_HOME}/hooks/hooks.json" "${BACKUP_DIR}/hooks"
echo ""

# ── 5. MCP server configs ──
echo ">> MCP configs"
backup_file "${CLAUDE_HOME}/mcp-configs/mcp-servers.json" "${BACKUP_DIR}/mcp-configs"
echo ""

# ── 6. Slash commands ──
echo ">> Commands (slash commands)"
backup_dir "${CLAUDE_HOME}/commands" "${BACKUP_DIR}/commands"
echo ""

# ── 7. Plugin state ──
echo ">> Plugin state"
mkdir -p "${BACKUP_DIR}/plugins"
backup_file "${CLAUDE_HOME}/plugins/installed_plugins.json" "${BACKUP_DIR}/plugins"
backup_file "${CLAUDE_HOME}/plugins/known_marketplaces.json" "${BACKUP_DIR}/plugins"
backup_file "${CLAUDE_HOME}/plugins/blocklist.json" "${BACKUP_DIR}/plugins"
echo ""

# ── 8. ECC state ──
echo ">> ECC state"
backup_file "${CLAUDE_HOME}/ecc/install-state.json" "${BACKUP_DIR}/ecc"
echo ""

# ── 9. Project memories ──
echo ">> Project memories"
PROJECTS_DIR="${CLAUDE_HOME}/projects"
if [ -d "$PROJECTS_DIR" ]; then
  for proj_dir in "$PROJECTS_DIR"/*/; do
    proj_name=$(basename "$proj_dir")
    memory_dir="${proj_dir}memory"
    if [ -d "$memory_dir" ]; then
      backup_dir "$memory_dir" "${BACKUP_DIR}/projects/${proj_name}/memory"
    fi
  done
fi
echo ""

# ── 10. Project CLAUDE.md files (in-repo) ──
echo ">> Project CLAUDE.md (in-repo)"
PROJECT_CLAUDES=(
  "D:/ai_office/CLAUDE.md"
  "D:/AI-Orchestration/CLAUDE.md"
  "D:/auto-work/CLAUDE.md"
  "D:/community-toriitalk/CLAUDE.md"
  "D:/SaaS-Platform/CLAUDE.md"
)
mkdir -p "${BACKUP_DIR}/project-claudes"
for pc in "${PROJECT_CLAUDES[@]}"; do
  if [ -f "$pc" ]; then
    # Use directory name as prefix
    dir_name=$(basename "$(dirname "$pc")")
    cp "$pc" "${BACKUP_DIR}/project-claudes/${dir_name}--CLAUDE.md"
    ((copied++))
    echo "  [OK] ${dir_name}/CLAUDE.md"
  fi
done
echo ""

# ── 11. Korean backups ──
echo ">> Korean backups"
if [ -d "D:/한글정보" ]; then
  backup_dir "D:/한글정보" "${BACKUP_DIR}/한글정보"
fi
echo ""

# ── Summary ──
TOTAL_SIZE=$(du -sh "${BACKUP_DIR}" 2>/dev/null | cut -f1)
echo "============================================"
echo " Backup complete!"
echo " Files copied: ${copied}"
echo " Skipped:      ${skipped}"
echo " Total size:   ${TOTAL_SIZE}"
echo " Location:     ${BACKUP_DIR}"
echo "============================================"
echo ""
echo "Next steps:"
echo "  1. Copy ${BACKUP_DIR} to USB or cloud storage"
echo "  2. After format, install Claude Code: npm install -g @anthropic-ai/claude-code"
echo "  3. Run: bash restore-claude-config.sh ${BACKUP_DIR}"
