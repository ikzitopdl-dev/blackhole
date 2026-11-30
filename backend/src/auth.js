const axios = require('axios');
const db = require('./db/index');

const DISCORD_API = 'https://discord.com/api/v10';

function getAuthUrl() {
  const clientId = process.env.DISCORD_CLIENT_ID;
  const redirectUri = process.env.DISCORD_CALLBACK_URL;

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'identify email',
    prompt: 'consent',
  });

  return `https://discord.com/api/oauth2/authorize?${params.toString()}`;
}

async function exchangeCode(code) {
  const clientId = process.env.DISCORD_CLIENT_ID;
  const clientSecret = process.env.DISCORD_CLIENT_SECRET;
  const redirectUri = process.env.DISCORD_CALLBACK_URL;

  const params = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
  });

  const response = await axios.post(`${DISCORD_API}/oauth2/token`, params.toString(), {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
  });

  return response.data;
}

async function getUserData(accessToken) {
  const response = await axios.get(`${DISCORD_API}/users/@me`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  return response.data;
}

async function authenticate(code) {
  try {
    console.log('[Auth] Starting authentication with code...');
    
    const tokenData = await exchangeCode(code);
    console.log('[Auth] Token exchanged successfully');
    
    const discordUser = await getUserData(tokenData.access_token);
    console.log('[Auth] Discord user data received:', {
      id: discordUser.id,
      username: discordUser.username,
      discriminator: discordUser.discriminator
    });

    // Only whitelisted Discord IDs can log in
    const whitelisted = await db.isWhitelisted(discordUser.id);
    console.log('[Auth] Whitelist check:', whitelisted);
    
    if (!whitelisted) {
      throw new Error('Not whitelisted');
    }

    // Find or create user in database
    console.log('[Auth] Calling findOrCreateUser...');
    const user = await db.findOrCreateUser({
      id: discordUser.id,
      username: discordUser.username,
      discriminator: discordUser.discriminator,
      avatar: discordUser.avatar,
      email: discordUser.email,
    });

    console.log('[Auth] User from DB:', {
      id: user.id,
      discord_id: user.discord_id,
      username: user.username,
      role: user.role
    });

    // Auto-define admin role if Discord ID matches
    const adminId = process.env.ADMIN_DISCORD_ID;
    if (adminId && discordUser.id === adminId && user.role !== 'admin') {
      console.log('[Auth] Promoting user to admin...');
      await db.setUserRole(user.id, 'admin');
      user.role = 'admin';
      console.log('[Auth] User promoted to admin');
    }

    console.log('[Auth] ✅ Authentication complete, returning user object');
    return user;
  } catch (error) {
    console.error('[Auth] ❌ Error in authenticate():', error);
    throw error;
  }
}

async function refreshToken(refreshToken) {
  const clientId = process.env.DISCORD_CLIENT_ID;
  const clientSecret = process.env.DISCORD_CLIENT_SECRET;

  const params = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });

  const response = await axios.post(`${DISCORD_API}/oauth2/token`, params.toString(), {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });

  return response.data;
}

module.exports = {
  getAuthUrl,
  exchangeCode,
  getUserData,
  authenticate,
  refreshToken,
};
