// server.js - Backend SureBet Pro avec The Odds API
// Version Production - À utiliser pour le déploiement

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const axios = require('axios');

const app = express();
const PORT = process.env.PORT || 3001;

// Middleware
app.use(cors());
app.use(express.json());

// Configuration
const ODDS_API_KEY = process.env.ODDS_API_KEY;
const ODDS_API_BASE_URL = 'https://api.the-odds-api.com/v4';

// Cache
let surebetsCache = [];
let lastUpdate = new Date();
let apiCallsUsed = 0;

// Sports disponibles
const SPORTS = [
  'soccer_france_ligue_one',
  'soccer_spain_la_liga',
  'soccer_england_epl',
  'soccer_germany_bundesliga',
  'soccer_italy_serie_a',
  'tennis_atp',
  'tennis_wta',
  'basketball_nba',
  'basketball_euroleague'
];

// Fonction pour calculer si c'est un surebet
function calculateSurebet(odds) {
  if (!odds || odds.length === 0) return null;
  
  const invSum = odds.reduce((sum, odd) => sum + (1 / odd.value), 0);
  const profit = ((1 / invSum) - 1) * 100;
  
  return profit > 0 ? {
    profit: profit,
    odds: odds
  } : null;
}

// Fonction pour récupérer les cotes depuis The Odds API
async function fetchOddsFromAPI(sport) {
  try {
    const response = await axios.get(
      `${ODDS_API_BASE_URL}/sports/${sport}/odds`,
      {
        params: {
          apiKey: ODDS_API_KEY,
          regions: 'eu,uk',
          markets: 'h2h',
          oddsFormat: 'decimal'
        },
        timeout: 10000
      }
    );

    apiCallsUsed++;
    console.log(`📊 API calls utilisés: ${apiCallsUsed}`);
    
    return response.data;
  } catch (error) {
    if (error.response?.status === 401) {
      console.error('❌ Clé API invalide');
    } else if (error.response?.status === 429) {
      console.error('⚠️ Limite API atteinte');
    } else {
      console.error(`❌ Erreur API pour ${sport}:`, error.message);
    }
    return [];
  }
}

// Fonction pour analyser et trouver les surebets
function analyzeSurebets(events) {
  const surebets = [];

  events.forEach(event => {
    if (!event.bookmakers || event.bookmakers.length < 2) return;

    // Pour chaque marché (h2h = home/away/draw)
    const markets = event.bookmakers[0].markets;
    
    markets.forEach(market => {
      if (market.key !== 'h2h') return;

      const outcomes = market.outcomes;
      const numOutcomes = outcomes.length;

      // Créer une map pour chaque issue possible
      const outcomeMap = {};
      
      outcomes.forEach(outcome => {
        if (!outcomeMap[outcome.name]) {
          outcomeMap[outcome.name] = [];
        }
      });

      // Collecter les meilleures cotes de chaque bookmaker
      event.bookmakers.forEach(bookmaker => {
        const bmMarket = bookmaker.markets.find(m => m.key === 'h2h');
        if (!bmMarket) return;

        bmMarket.outcomes.forEach(outcome => {
          outcomeMap[outcome.name].push({
            bookmaker: bookmaker.title,
            value: outcome.price,
            name: outcome.name
          });
        });
      });

      // Pour chaque combinaison, prendre la meilleure cote
      const bestOdds = [];
      Object.keys(outcomeMap).forEach(outcomeName => {
        const oddsForOutcome = outcomeMap[outcomeName];
        if (oddsForOutcome.length === 0) return;

        // Trouver la meilleure cote pour cette issue
        const best = oddsForOutcome.reduce((max, odd) => 
          odd.value > max.value ? odd : max
        );

        bestOdds.push(best);
      });

      // Calculer si c'est un surebet
      if (bestOdds.length === numOutcomes) {
        const result = calculateSurebet(bestOdds);

        if (result && result.profit > 0.5) {
          // Calculer le temps avant le match
          const matchTime = new Date(event.commence_time);
          const now = new Date();
          const hoursUntil = Math.floor((matchTime - now) / (1000 * 60 * 60));
          const minutesUntil = Math.floor(((matchTime - now) % (1000 * 60 * 60)) / (1000 * 60));

          surebets.push({
            id: `${event.id}_${Date.now()}`,
            sport: getSportName(event.sport_key),
            event: `${event.home_team} vs ${event.away_team}`,
            league: event.sport_title,
            profit: result.profit.toFixed(2),
            time: hoursUntil > 0 
              ? `${hoursUntil}h ${minutesUntil}min` 
              : `${minutesUntil}min`,
            commence_time: event.commence_time,
            bookmakers: result.odds.map(odd => ({
              name: odd.bookmaker,
              outcome: odd.name,
              odds: odd.value.toFixed(2)
            }))
          });
        }
      }
    });
  });

  return surebets;
}

// Fonction pour obtenir un nom de sport lisible
function getSportName(sportKey) {
  const sportNames = {
    'soccer_france_ligue_one': 'Football',
    'soccer_spain_la_liga': 'Football',
    'soccer_england_epl': 'Football',
    'soccer_germany_bundesliga': 'Football',
    'soccer_italy_serie_a': 'Football',
    'tennis_atp': 'Tennis',
    'tennis_wta': 'Tennis',
    'basketball_nba': 'Basketball',
    'basketball_euroleague': 'Basketball'
  };
  return sportNames[sportKey] || 'Autre';
}

// Fonction principale pour trouver les surebets
async function findSurebets() {
  console.log('🔍 Recherche de surebets via The Odds API...');
  
  if (!ODDS_API_KEY) {
    console.error('❌ ODDS_API_KEY non configurée dans .env');
    return [];
  }

  try {
    const allSurebets = [];

    // Récupérer les cotes pour chaque sport
    for (const sport of SPORTS) {
      console.log(`📡 Récupération des cotes pour ${sport}...`);
      const events = await fetchOddsFromAPI(sport);
      
      if (events.length > 0) {
        const sportSurebets = analyzeSurebets(events);
        allSurebets.push(...sportSurebets);
        console.log(`✅ ${sportSurebets.length} surebets trouvés pour ${sport}`);
      }

      // Attendre un peu entre les requêtes
      await new Promise(resolve => setTimeout(resolve, 500));
    }

    // Trier par profit décroissant
    allSurebets.sort((a, b) => parseFloat(b.profit) - parseFloat(a.profit));

    surebetsCache = allSurebets;
    lastUpdate = new Date();

    console.log(`✅ Total: ${allSurebets.length} surebets trouvés`);
    return allSurebets;

  } catch (error) {
    console.error('❌ Erreur lors de la recherche:', error);
    return [];
  }
}

// Routes API

// GET - Récupérer tous les surebets
app.get('/api/surebets', async (req, res) => {
  try {
    // Si les données sont trop anciennes (> 5 min), on actualise
    const timeSinceUpdate = Date.now() - lastUpdate.getTime();
    if (timeSinceUpdate > 300000 || surebetsCache.length === 0) {
      await findSurebets();
    }

    res.json({
      success: true,
      count: surebetsCache.length,
      lastUpdate: lastUpdate,
      apiCallsUsed: apiCallsUsed,
      data: surebetsCache
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// POST - Forcer une actualisation
app.post('/api/surebets/refresh', async (req, res) => {
  try {
    const surebets = await findSurebets();
    res.json({
      success: true,
      count: surebets.length,
      lastUpdate: lastUpdate,
      apiCallsUsed: apiCallsUsed,
      data: surebets
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// GET - Statistiques
app.get('/api/stats', (req, res) => {
  const profits = surebetsCache.map(sb => parseFloat(sb.profit));

  res.json({
    totalOpportunities: surebetsCache.length,
    averageProfit: profits.length > 0
      ? (profits.reduce((a, b) => a + b, 0) / profits.length).toFixed(2)
      : 0,
    maxProfit: profits.length > 0 ? Math.max(...profits).toFixed(2) : 0,
    lastUpdate: lastUpdate,
    apiCallsUsed: apiCallsUsed
  });
});

// GET - Sports disponibles
app.get('/api/sports', (req, res) => {
  res.json({
    sports: SPORTS.map(s => ({
      key: s,
      name: getSportName(s)
    }))
  });
});

// GET - Quota API restant
app.get('/api/quota', async (req, res) => {
  try {
    const response = await axios.get(
      `${ODDS_API_BASE_URL}/sports`,
      {
        params: { apiKey: ODDS_API_KEY }
      }
    );

    const remaining = response.headers['x-requests-remaining'];
    const used = response.headers['x-requests-used'];

    res.json({
      remaining: remaining || 'N/A',
      used: used || apiCallsUsed,
      total: 500
    });
  } catch (error) {
    res.status(500).json({
      error: 'Impossible de récupérer le quota'
    });
  }
});

// Route de test
app.get('/api/health', (req, res) => {
  res.json({
    status: 'OK',
    message: 'SureBet API is running',
    timestamp: new Date(),
    apiConfigured: !!ODDS_API_KEY,
    cachedSurebets: surebetsCache.length,
    lastUpdate: lastUpdate
  });
});

// Actualisation automatique toutes les 5 minutes
setInterval(async () => {
  console.log('🔄 Actualisation automatique...');
  await findSurebets();
}, 300000);

// Démarrage du serveur
app.listen(PORT, async () => {
  console.log(`🚀 Serveur démarré sur le port ${PORT}`);
  console.log(`📡 API disponible sur http://localhost:${PORT}`);
  console.log(`🔑 Clé API configurée: ${!!ODDS_API_KEY ? 'Oui ✅' : 'Non ❌'}`);

  if (ODDS_API_KEY) {
    console.log('🎯 Premier scan en cours...');
    await findSurebets();
  } else {
    console.log('⚠️ Ajoute ta clé ODDS_API_KEY dans le fichier .env');
    console.log('📝 Obtiens une clé gratuite sur: https://the-odds-api.com');
  }
});

// Gestion des erreurs
process.on('unhandledRejection', (error) => {
  console.error('❌ Erreur non gérée:', error);
});

process.on('SIGTERM', () => {
  console.log('👋 Arrêt du serveur...');
  process.exit(0);
});