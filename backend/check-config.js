#!/usr/bin/env node
/**
 * Script de diagnóstico para problemas de autenticação
 * Execute: node check-config.js
 */

require('dotenv').config({ path: require('path').join(__dirname, '.env') });

console.log('\n===========================================');
console.log('  Diagnóstico de Configuração');
console.log('===========================================\n');

const checks = [];

// Check 1: NODE_ENV
const nodeEnv = process.env.NODE_ENV || 'not set';
checks.push({
  name: 'NODE_ENV',
  value: nodeEnv,
  ok: nodeEnv === 'development' || nodeEnv === 'production',
  message: nodeEnv === 'not set' 
    ? '⚠️  NODE_ENV não definido (padrão: development)'
    : nodeEnv === 'development' || nodeEnv === 'production'
    ? '✅ NODE_ENV configurado'
    : '❌ NODE_ENV deve ser "development" ou "production"'
});

// Check 2: USE_HTTPS
const useHttps = process.env.USE_HTTPS;
const isHttpsExpected = nodeEnv === 'production';
checks.push({
  name: 'USE_HTTPS',
  value: useHttps || 'not set',
  ok: !isHttpsExpected || useHttps === 'true' || useHttps === 'false',
  message: !useHttps && isHttpsExpected
    ? '⚠️  USE_HTTPS não definido (cookies secure será false)'
    : '✅ USE_HTTPS configurado'
});

// Check 3: SESSION_SECRET
const sessionSecret = process.env.SESSION_SECRET;
checks.push({
  name: 'SESSION_SECRET',
  value: sessionSecret ? `${sessionSecret.substring(0, 10)}...` : 'not set',
  ok: !!sessionSecret && sessionSecret !== 'generate-a-random-64-char-string-here',
  message: !sessionSecret
    ? '❌ SESSION_SECRET não definido'
    : sessionSecret === 'generate-a-random-64-char-string-here'
    ? '⚠️  SESSION_SECRET ainda é o valor de exemplo'
    : sessionSecret.length < 32
    ? '⚠️  SESSION_SECRET muito curto (recomendado: 64+ caracteres)'
    : '✅ SESSION_SECRET configurado'
});

// Check 4: Discord OAuth
const discordClientId = process.env.DISCORD_CLIENT_ID;
const discordClientSecret = process.env.DISCORD_CLIENT_SECRET;
const discordCallback = process.env.DISCORD_CALLBACK_URL;

checks.push({
  name: 'DISCORD_CLIENT_ID',
  value: discordClientId ? `${discordClientId.substring(0, 10)}...` : 'not set',
  ok: !!discordClientId && discordClientId !== 'your-discord-client-id',
  message: !discordClientId || discordClientId === 'your-discord-client-id'
    ? '❌ DISCORD_CLIENT_ID não configurado'
    : '✅ DISCORD_CLIENT_ID configurado'
});

checks.push({
  name: 'DISCORD_CLIENT_SECRET',
  value: discordClientSecret ? '***hidden***' : 'not set',
  ok: !!discordClientSecret && discordClientSecret !== 'your-discord-client-secret',
  message: !discordClientSecret || discordClientSecret === 'your-discord-client-secret'
    ? '❌ DISCORD_CLIENT_SECRET não configurado'
    : '✅ DISCORD_CLIENT_SECRET configurado'
});

checks.push({
  name: 'DISCORD_CALLBACK_URL',
  value: discordCallback || 'not set',
  ok: !!discordCallback && !discordCallback.includes('YOUR_VPS_IP'),
  message: !discordCallback
    ? '❌ DISCORD_CALLBACK_URL não configurado'
    : discordCallback.includes('YOUR_VPS_IP')
    ? '❌ DISCORD_CALLBACK_URL ainda contém placeholder'
    : discordCallback.startsWith('http://') || discordCallback.startsWith('https://')
    ? '✅ DISCORD_CALLBACK_URL configurado'
    : '⚠️  DISCORD_CALLBACK_URL deve começar com http:// ou https://'
});

// Check 5: Database
const databaseUrl = process.env.DATABASE_URL;
checks.push({
  name: 'DATABASE_URL',
  value: databaseUrl ? 'postgresql://***:***@...' : 'not set',
  ok: !!databaseUrl,
  message: !databaseUrl
    ? '❌ DATABASE_URL não configurado'
    : '✅ DATABASE_URL configurado'
});

// Check 6: Cookie Configuration Analysis
const cookieSecure = nodeEnv === 'production' && useHttps === 'true';
const protocol = discordCallback ? (discordCallback.startsWith('https://') ? 'HTTPS' : 'HTTP') : 'unknown';

console.log('📋 Verificações de Variáveis de Ambiente:\n');
checks.forEach(check => {
  console.log(`${check.message}`);
  console.log(`   ${check.name} = ${check.value}\n`);
});

console.log('-------------------------------------------\n');
console.log('🍪 Configuração de Cookie (Sessão):\n');
console.log(`   secure: ${cookieSecure}`);
console.log(`   httpOnly: true`);
console.log(`   sameSite: ${nodeEnv === 'production' ? 'none' : 'lax'}`);
console.log(`   maxAge: 24 hours`);
console.log(`   proxy: ${nodeEnv === 'production'}\n`);

console.log('-------------------------------------------\n');
console.log('🔍 Análise de Compatibilidade:\n');

// Warning if secure cookie but HTTP callback
if (cookieSecure && protocol === 'HTTP') {
  console.log('❌ PROBLEMA CRÍTICO:');
  console.log('   Cookie está configurado como secure=true');
  console.log('   mas DISCORD_CALLBACK_URL usa HTTP');
  console.log('   \n   SOLUÇÃO: Defina USE_HTTPS=false ou use HTTPS\n');
} else if (!cookieSecure && protocol === 'HTTP') {
  console.log('✅ Configuração compatível com HTTP\n');
} else if (cookieSecure && protocol === 'HTTPS') {
  console.log('✅ Configuração compatível com HTTPS\n');
}

// Check if production without HTTPS
if (nodeEnv === 'production' && useHttps !== 'true') {
  console.log('⚠️  AVISO:');
  console.log('   Rodando em produção sem HTTPS');
  console.log('   Recomendado configurar SSL/TLS para segurança\n');
}

// Summary
const failedChecks = checks.filter(c => !c.ok);
if (failedChecks.length === 0) {
  console.log('-------------------------------------------');
  console.log('✅ Todas as verificações passaram!\n');
} else {
  console.log('-------------------------------------------');
  console.log(`⚠️  ${failedChecks.length} problema(s) encontrado(s)\n`);
  console.log('Configure as variáveis necessárias no arquivo .env\n');
}

console.log('===========================================\n');
