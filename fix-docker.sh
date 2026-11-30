#!/bin/bash
# Script para corrigir erro do Docker Compose

echo "╔═══════════════════════════════════════════╗"
echo "║   Fix Docker Compose Error                ║"
echo "╚═══════════════════════════════════════════╝"
echo ""

echo "🛑 Passo 1: Parando todos os containers..."
docker-compose down

echo ""
echo "🗑️  Passo 2: Removendo container antigo..."
docker rm -f blackhole-backend 2>/dev/null || true
docker rm -f 4e6c57abde5d_blackhole-backend 2>/dev/null || true

echo ""
echo "🧹 Passo 3: Limpando imagens órfãs..."
docker image prune -f

echo ""
echo "🔨 Passo 4: Reconstruindo imagens do zero..."
docker-compose build --no-cache

echo ""
echo "🚀 Passo 5: Iniciando containers..."
docker-compose up -d

echo ""
echo "✅ Pronto! Verificando status..."
docker-compose ps

echo ""
echo "📊 Logs do backend (Ctrl+C para sair):"
docker-compose logs -f backend
