export function prepareData(input) {
  if (!input) throw new Error('Paste JSON or choose file(s) first');
  let data = input;
  if (!Array.isArray(data)) data = [data];
  data = data.flatMap((item) => item.espnRaw ? [item.tx, ...Object.values(item.weeks)] : [item]);
  const prepared = data.length === 1 && data[0].rosters ? data[0] : convertEspnFiles(data);
  if (!prepared.trades?.length) {
    throw new Error('No trades found, and no players switched teams between weeks. Check the season and week range in step 1.');
  }
  return prepared;
}

function estimateTradeWeek(topics, hold, maxWeek) {
  const first = (topics[0] || {}).date;
  const date = new Date(first || Date.now());
  let year = date.getUTCFullYear();
  if (date.getUTCMonth() < 2) year -= 1;
  const laborDay = new Date(Date.UTC(year, 8, 1));
  while (laborDay.getUTCDay() !== 1) laborDay.setUTCDate(laborDay.getUTCDate() + 1);
  const weekOne = laborDay.getTime() + 2 * 864e5 + 4 * 36e5;
  const estimate = (timestamp) => Math.min(maxWeek, Math.max(1, Math.floor((timestamp - weekOne) / 6048e5) + 1));
  const trades = [];

  for (const topic of topics) {
    const teams = {};
    let week = null;
    for (const message of topic.messages || []) {
      if (message.messageTypeId !== 244 || message.from == null || message.to == null) continue;
      const playerId = String(message.targetId);
      const tradeWeek = estimate(message.date || topic.date);
      const receiver = teams[message.to] || (teams[message.to] = { gets: [], gives: [] });
      const sender = teams[message.from] || (teams[message.from] = { gets: [], gives: [] });
      if (!receiver.gets.includes(playerId)) {
        receiver.gets.push(playerId);
        sender.gives.push(playerId);
      }
      week = week == null ? tradeWeek : Math.min(week, tradeWeek);
    }
    if (week != null) trades.push({ id: '', week, teams });
  }
  return trades;
}

function convertEspnFiles(files) {
  const transactions = files.find((item) => item.transactions);
  const weeklyFiles = files.filter((item) => item.teams?.some((team) => team.roster));
  if (!weeklyFiles.length) throw new Error('No weekly roster data found in these files');

  const positionNames = { 1: 'QB', 2: 'RB', 3: 'WR', 4: 'TE', 5: 'K', 16: 'DST' };
  const slotNames = { 0: 'QB', 2: 'RB', 4: 'WR', 6: 'TE', 16: 'DST', 17: 'K', 23: 'FLEX' };
  const settingsFile = files.find((item) => item.settings?.rosterSettings);
  const lineupCounts = settingsFile?.settings?.rosterSettings?.lineupSlotCounts;
  const slots = {};
  if (lineupCounts) {
    for (const [key, name] of Object.entries(slotNames)) {
      if (lineupCounts[key]) slots[name] = lineupCounts[key];
    }
  } else {
    Object.assign(slots, { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, DST: 1, K: 1 });
  }

  const teams = {};
  const rosters = [];
  let lastWeek = weeklyFiles[0];
  for (const weekly of weeklyFiles) {
    const week = weekly.scoringPeriodId;
    if (week > lastWeek.scoringPeriodId) lastWeek = weekly;
    for (const team of weekly.teams) {
      teams[team.id] = team.name || `${team.location || ''} ${team.nickname || ''}`.trim() || `Team ${team.id}`;
      if (!team.roster) continue;
      rosters.push({
        week,
        team: team.id,
        players: team.roster.entries.map((entry) => {
          const player = entry.playerPoolEntry.player;
          const stats = (player.stats || []).filter((stat) => stat.scoringPeriodId === week && stat.statSplitTypeId === 1);
          const value = (source) => stats.find((stat) => stat.statSourceId === source)?.appliedTotal || 0;
          return {
            id: String(entry.playerId),
            name: player.fullName,
            pos: positionNames[player.defaultPositionId] || '?',
            points: value(0),
            proj: value(1),
            age: entry.age ?? p.age ?? null,
            birthDate: entry.birthDate ?? p.birthDate ?? p.birth_date,
            yearsExperience: entry.yearsExperience ?? p.yearsExp ?? p.yearsExperience,
            draftCostRound: entry.draftCostRound ?? entry.keeperCostRound ?? entry.keeperRound ?? p.keeperInfo?.draftRound ?? p.draftSelection?.round,
            keeperYears: entry.keeperYears ?? entry.yearsKept ?? p.keeperInfo?.yearsKept,
          };
        }),
      });
    }
  }

  const maxWeek = lastWeek.scoringPeriodId;
  const matchups = (lastWeek.schedule || [])
    .filter((matchup) => matchup.home && matchup.away && matchup.matchupPeriodId <= maxWeek && matchup.home.totalPoints != null)
    .map((matchup) => ({
      week: matchup.matchupPeriodId,
      home: matchup.home.teamId,
      away: matchup.away.teamId,
      home_score: matchup.home.totalPoints,
      away_score: matchup.away.totalPoints,
    }));

  const hold = {};
  rosters.forEach((roster) => roster.players.forEach((player) => {
    hold[roster.week] ||= {};
    hold[roster.week][player.id] = roster.team;
  }));

  const trades = [];
  for (const transaction of (transactions?.transactions || []).filter((item) => item.type === 'TRADE_ACCEPTED' && item.status === 'EXECUTED')) {
    const tradeTeams = {};
    for (const item of transaction.items || []) {
      if (item.type !== 'TRADE') continue;
      const playerId = String(item.playerId);
      (tradeTeams[item.toTeamId] ||= { gets: [], gives: [] }).gets.push(playerId);
      (tradeTeams[item.fromTeamId] ||= { gets: [], gives: [] }).gives.push(playerId);
    }

    let week = Infinity;
    for (const teamId in tradeTeams) {
      for (const playerId of tradeTeams[teamId].gets) {
        for (let candidate = transaction.scoringPeriodId || 1; candidate <= maxWeek; candidate += 1) {
          if (hold[candidate]?.[playerId] == teamId) {
            week = Math.min(week, candidate);
            break;
          }
        }
      }
    }
    if (week < Infinity) trades.push({ id: '', week, teams: tradeTeams });
  }

  if (!trades.length && transactions?.comm) {
    trades.push(...estimateTradeWeek(transactions.comm, hold, maxWeek));
  }

  if (!trades.length) {
    const transactionList = transactions?.transactions || [];
    const hasTransactions = transactionList.some((transaction) => transaction.type !== 'TRADE_ACCEPTED');
    const wasAdded = (playerId, teamId, week) => transactionList.some((transaction) =>
      transaction.scoringPeriodId >= week - 1 &&
      transaction.scoringPeriodId <= week &&
      (transaction.items || []).some((item) => item.type === 'ADD' && String(item.playerId) === playerId && item.toTeamId == teamId)
    );
    const inferred = {};
    for (let week = 2; week <= maxWeek; week += 1) {
      for (const playerId in hold[week] || {}) {
        const newTeam = hold[week][playerId];
        const oldTeam = hold[week - 1]?.[playerId];
        if (oldTeam == null || oldTeam == newTeam || (hasTransactions && wasAdded(playerId, newTeam, week))) continue;
        const firstTeam = Math.min(oldTeam, newTeam);
        const secondTeam = Math.max(oldTeam, newTeam);
        const group = inferred[`${week}|${firstTeam}|${secondTeam}`] ||= { week, firstTeam, secondTeam, toFirst: [], toSecond: [] };
        if (oldTeam == firstTeam) group.toSecond.push(playerId);
        else group.toFirst.push(playerId);
      }
    }
    for (const group of Object.values(inferred)) {
      if (hasTransactions || (group.toFirst.length && group.toSecond.length)) {
        trades.push({
          id: '',
          week: group.week,
          inferred: true,
          teams: {
            [group.firstTeam]: { gets: group.toFirst, gives: group.toSecond },
            [group.secondTeam]: { gets: group.toSecond, gives: group.toFirst },
          },
        });
      }
    }
  }

  trades.sort((a, b) => a.week - b.week).forEach((trade, index) => { trade.id = `#${index + 1}`; });
  return { settings: { slots, flex: ['RB', 'WR', 'TE'] }, teams, matchups, rosters, trades };
}

export function analyzeData(data) {
  const settings = data.settings;
  const teams = data.teams;
  const rostersByWeek = {};
  const ownershipByWeek = {};
  const matchupsByWeek = {};
  let maxWeek = 0;

  for (const roster of data.rosters) {
    rostersByWeek[roster.week] ||= {};
    rostersByWeek[roster.week][roster.team] = roster.players;
    ownershipByWeek[roster.week] ||= {};
    roster.players.forEach((player) => { ownershipByWeek[roster.week][player.id] = roster.team; });
    maxWeek = Math.max(maxWeek, roster.week);
  }
  for (const matchup of data.matchups) {
    matchupsByWeek[matchup.week] ||= [];
    matchupsByWeek[matchup.week].push(matchup);
  }

  const teamNames = Object.fromEntries(Object.entries(teams).map(([team, name]) => [String(team), name || `Team ${team}`]));
  const totals = {};
  Object.keys(teams).forEach((team) => { totals[team] = { pa: 0, pp: 0, wa: 0, wp: 0, n: 0 }; });

  const rows = [];
  for (const trade of data.trades) {
    const receiver = {};
    for (const [team, assets] of Object.entries(trade.teams)) {
      assets.gets.forEach((playerId) => { receiver[playerId] = team; });
    }

    const results = {};
    for (const team in trade.teams) {
      results[team] = {
        playerImpact: {}, pa: 0, pp: 0, wa: 0, wp: 0, keeperValue: 0, keeperDetails: [], dynastyValue: 0, dynastyDetails: [], weeksHeld: 0,
        gets: trade.teams[team].gets,
        gives: trade.teams[team].gives,
      };
    }

    const holdingWindows = {};
    for (const playerId in receiver) {
      holdingWindows[playerId] = new Set();
      let start = trade.week;
      if (!(ownershipByWeek[start]?.[playerId] == receiver[playerId]) && ownershipByWeek[start + 1]?.[playerId] == receiver[playerId]) start += 1;
      for (let week = start; week <= maxWeek && ownershipByWeek[week]?.[playerId] == receiver[playerId]; week += 1) {
        holdingWindows[playerId].add(week);
      }
    }

    if (data.leagueFormat === 'keeper' && data.keeperRules) {
      for (const [team, assets] of Object.entries(trade.teams)) {
        for (const playerId of assets.gets) {
          const player = findPlayer(rostersByWeek, trade.week, team, playerId) || findPlayerAcrossTeams(rostersByWeek, trade.week, playerId);
          const estimate = estimateKeeperValue(player, data.keeperRules);
          if (estimate.value) {
            results[team].keeperValue += estimate.value;
            results[team].keeperDetails.push({ playerId, ...estimate, direction: 'incoming' });
          }
        }
        for (const playerId of assets.gives) {
          const player = findPlayer(rostersByWeek, trade.week - 1, team, playerId) || findPlayer(rostersByWeek, trade.week, team, playerId) || findPlayerAcrossTeams(rostersByWeek, trade.week, playerId);
          const estimate = estimateKeeperValue(player, data.keeperRules);
          if (estimate.value) {
            results[team].keeperValue -= estimate.value;
            results[team].keeperDetails.push({ playerId, ...estimate, direction: 'outgoing' });
          }
        }
      }
    }

    if (data.leagueFormat === 'dynasty' && data.dynastyRules) {
      for (const [team, assets] of Object.entries(trade.teams)) {
        for (const playerId of assets.gets) {
          const player = findPlayer(rostersByWeek, trade.week, team, playerId) || findPlayerAcrossTeams(rostersByWeek, trade.week, playerId);
          const estimate = estimateDynastyValue(player, data.dynastyRules);
          if (estimate.value) {
            results[team].dynastyValue += estimate.value;
            results[team].dynastyDetails.push({ playerId, ...estimate, direction: 'incoming' });
          }
        }
        for (const playerId of assets.gives) {
          const player = findPlayer(rostersByWeek, trade.week - 1, team, playerId) || findPlayer(rostersByWeek, trade.week, team, playerId) || findPlayerAcrossTeams(rostersByWeek, trade.week, playerId);
          const estimate = estimateDynastyValue(player, data.dynastyRules);
          if (estimate.value) {
            results[team].dynastyValue -= estimate.value;
            results[team].dynastyDetails.push({ playerId, ...estimate, direction: 'outgoing' });
          }
        }
      }
    }

    const matchupEffects = [];
    for (let week = trade.week; week <= maxWeek; week += 1) {
      const actualDifference = {};
      const projectedDifference = {};
      for (const team in trade.teams) {
        const roster = rostersByWeek[week]?.[team];
        if (!roster) continue;
        const assets = trade.teams[team];
        const incoming = assets.gets.filter((playerId) => holdingWindows[playerId]?.has(week));
        const outgoing = assets.gives.filter((playerId) => holdingWindows[playerId]?.has(week));
        if (!incoming.length && !outgoing.length) continue;
        const outgoingReplacement = outgoing
          .map((playerId) => rostersByWeek[week]?.[receiver[playerId]]?.find((player) => player.id === playerId))
          .filter(Boolean);
        const counterfactualRoster = roster.filter((player) => !incoming.includes(player.id)).concat(outgoingReplacement);
        actualDifference[team] = bestLineup(roster, 'points', settings) - bestLineup(counterfactualRoster, 'points', settings);
        projectedDifference[team] = bestLineup(roster, 'proj', settings) - bestLineup(counterfactualRoster, 'proj', settings);

        const fullLineup = bestLineup(roster, 'points', settings);
        incoming.forEach((playerId) => {
          const withoutPlayer = roster.filter((player) => player.id !== playerId);
          results[team].playerImpact[playerId] = (results[team].playerImpact[playerId] || 0) + fullLineup - bestLineup(withoutPlayer, 'points', settings);
        });
        results[team].pa += actualDifference[team];
        results[team].pp += projectedDifference[team];
        results[team].weeksHeld += 1;
      }

      for (const matchup of matchupsByWeek[week] || []) {
        const home = String(matchup.home);
        const away = String(matchup.away);
        if (!(home in actualDifference) && !(away in actualDifference)) continue;
        for (const [differences, key] of [[actualDifference, 'wa'], [projectedDifference, 'wp']]) {
          const homeDifference = differences[home] || 0;
          const awayDifference = differences[away] || 0;
          const current = win(matchup.home_score, matchup.away_score);
          const counterfactual = win(matchup.home_score - homeDifference, matchup.away_score - awayDifference);
          if (home in results) results[home][key] += current - counterfactual;
          if (away in results) results[away][key] += (1 - current) - (1 - counterfactual);
          if (differences === actualDifference) {
            matchupEffects.push({
              week, home, away, homeScore: matchup.home_score, awayScore: matchup.away_score,
              homeDifference, awayDifference, current, counterfactual,
            });
          }
        }
      }
    }

    for (const team in results) {
      const result = results[team];
      totals[team] ||= { pa: 0, pp: 0, wa: 0, wp: 0, n: 0 };
      totals[team].pa += result.pa;
      totals[team].pp += result.pp;
      totals[team].wa += result.wa;
      totals[team].wp += result.wp;
      totals[team].n += 1;
    }
    rows.push({ trade, results, matchupEffects });
  }

  const playerNames = {};
  for (const week in rostersByWeek) {
    for (const team in rostersByWeek[week]) {
      rostersByWeek[week][team].forEach((player) => { playerNames[player.id] = player.name; });
    }
  }

  const records = {};
  Object.keys(teams).forEach((team) => { records[team] = { wins: 0, points: 0 }; });
  for (const matchup of data.matchups) {
    const home = String(matchup.home);
    const away = String(matchup.away);
    const homeWin = win(matchup.home_score, matchup.away_score);
    records[home] ||= { wins: 0, points: 0 };
    records[away] ||= { wins: 0, points: 0 };
    records[home].wins += homeWin;
    records[away].wins += 1 - homeWin;
    records[home].points += matchup.home_score;
    records[away].points += matchup.away_score;
  }

  const gradeScores = rows.flatMap((row) => Object.values(row.results).map((result) => result.pa + result.wa * 8 + result.pp * 0.1 + result.wp * 1.5 + (result.keeperValue || 0) * 0.25 + (result.dynastyValue || 0) * 0.15));
  const gradeMean = gradeScores.length ? gradeScores.reduce((sum, value) => sum + value, 0) / gradeScores.length : 0;
  const gradeVariance = gradeScores.length > 1
    ? gradeScores.reduce((sum, value) => sum + (value - gradeMean) ** 2, 0) / (gradeScores.length - 1)
    : 0;
  const gradeDeviation = Math.sqrt(gradeVariance) || 1;

  return { teamNames, totals, rows, records, gradeMean, gradeDeviation, playerNames, leagueFormat: data.leagueFormat || 'redraft' };
}

function keeperRound(player) {
  const values = [
    player?.keeperRound,
    player?.keeperCostRound,
    player?.draftCostRound,
    player?.draftRound,
    player?.acquisitionRound,
  ];
  for (const value of values) {
    const round = Number(value);
    if (round >= 1) return round;
  }
  return null;
}

function keeperYears(player) {
  const values = [player?.keeperYears, player?.yearsKept, player?.keptYears];
  for (const value of values) {
    const years = Number(value);
    if (Number.isFinite(years) && years >= 0) return years;
  }
  return 0;
}

function estimateKeeperValue(player, rules) {
  const originalRound = keeperRound(player);
  if (!originalRound) return { value: 0, originalRound: null, roundsSaved: 0, seasons: 0 };
  const penalty = rules?.roundPenalty >= 0 ? rules.roundPenalty : 1;
  const futureSeasons = Math.max(1, rules?.futureSeasons || 1);
  const roundValue = rules?.roundValue >= 0 ? rules.roundValue : 12;
  const yearsKept = keeperYears(player);
  let roundsSaved = 0;

  for (let season = 1; season <= futureSeasons; season += 1) {
    const currentCost = Math.max(1, originalRound - yearsKept * penalty - (season - 1) * penalty);
    const nextCost = season === 1
      ? originalRound
      : Math.max(1, originalRound - yearsKept * penalty - (season - 2) * penalty);
    roundsSaved += Math.max(0, nextCost - currentCost);
  }

  return { value: roundsSaved * roundValue, originalRound, roundsSaved, seasons: futureSeasons };
}

export function deriveDynastyRules(settings = {}) {
  const slots = settings.slots || {};
  const superFlex = Boolean(settings.superFlex) || Number(slots.SUPER_FLEX || slots.SUPERFLEX || slots.SFLEX || 0) > 0;
  const flexCount = Number(settings.flexCount || 0) || (Number(slots.FLEX || 0) + Number(slots.WRRB_FLEX || slots.RBWRTE_FLEX || 0));
  const wrCount = Number(slots.WR || 0);

  const premiums = { QB: 1, RB: 1, WR: 1, TE: 1.1 };
  if (superFlex) premiums.QB = 1.18;
  if (flexCount >= 2) {
    premiums.RB = 1.05;
    premiums.WR = 1.05;
    premiums.TE = 1.12;
  }
  if (wrCount >= 3) premiums.WR = Math.max(premiums.WR, 1.12);
  if (Number(slots.TE || 0) <= 1) premiums.TE = Math.max(premiums.TE, 1.08);

  return { horizon: 5, premiums };
}

function dynastyAge(player) {
  const age = Number(player?.age);
  if (Number.isFinite(age) && age > 0) return age;
  if (player?.birthDate) {
    const birth = new Date(player.birthDate);
    if (!Number.isNaN(birth.getTime())) {
      const now = new Date();
      let ageFromBirth = now.getFullYear() - birth.getFullYear();
      const monthDiff = now.getMonth() - birth.getMonth();
      if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < birth.getDate())) ageFromBirth -= 1;
      return ageFromBirth;
    }
  }
  return null;
}

function dynastyAgeFactor(position, age) {
  if (!Number.isFinite(age)) return 1;
  if (position === 'QB') {
    if (age <= 24) return 1.12;
    if (age <= 29) return 1.05;
    if (age <= 32) return 0.92;
    if (age <= 35) return 0.70;
    return 0.45;
  }
  if (position === 'RB') {
    if (age <= 22) return 1.12;
    if (age <= 24) return 1.08;
    if (age <= 26) return 1.00;
    if (age <= 28) return 0.78;
    if (age <= 30) return 0.48;
    return 0.25;
  }
  if (position === 'WR') {
    if (age <= 24) return 1.10;
    if (age <= 27) return 1.03;
    if (age <= 29) return 0.92;
    if (age <= 31) return 0.72;
    return 0.45;
  }
  if (position === 'TE') {
    if (age <= 23) return 1.08;
    if (age <= 26) return 1.04;
    if (age <= 29) return 0.92;
    if (age <= 32) return 0.70;
    return 0.45;
  }
  return age <= 25 ? 1 : age <= 30 ? 0.85 : 0.55;
}

function estimateDynastyValue(player, rules) {
  if (!player) return { value: 0, age: null };
  const age = dynastyAge(player);
  const horizon = Math.max(1, rules?.horizon || 5);
  const position = String(player.pos || player.position || '').toUpperCase();
  const premium = rules?.premiums?.[position] || 1;
  const annualPoints = Number(player.proj || player.points || 0);
  let projectedValue = 0;

  for (let year = 0; year < horizon; year += 1) {
    const futureAge = age == null ? null : age + year;
    const ageFactor = dynastyAgeFactor(position, futureAge);
    projectedValue += annualPoints * ageFactor * premium;
  }

  return { value: projectedValue, age };
}

function findPlayer(rostersByWeek, tradeWeek, team, playerId) {
  for (let week = tradeWeek; week >= 1; week -= 1) {
    const player = rostersByWeek[week]?.[team]?.find((candidate) => String(candidate.id) === String(playerId));
    if (player) return player;
  }
  for (let week = tradeWeek + 1; week in rostersByWeek; week += 1) {
    const player = rostersByWeek[week]?.[team]?.find((candidate) => String(candidate.id) === String(playerId));
    if (player) return player;
  }
  return null;
}

function findPlayerAcrossTeams(rostersByWeek, tradeWeek, playerId) {
  for (let week = tradeWeek; week >= 1; week -= 1) {
    for (const roster of Object.values(rostersByWeek[week] || {})) {
      const player = roster.find((candidate) => String(candidate.id) === String(playerId));
      if (player) return player;
    }
  }
  for (let week = tradeWeek + 1; week in rostersByWeek; week += 1) {
    for (const roster of Object.values(rostersByWeek[week] || {})) {
      const player = roster.find((candidate) => String(candidate.id) === String(playerId));
      if (player) return player;
    }
  }
  return null;
}

function bestLineup(players, key, settings) {
  const used = new Set();
  let total = 0;
  const byPosition = (position) => players
    .filter((player) => player.pos === position)
    .sort((a, b) => (b[key] || 0) - (a[key] || 0));

  for (const [position, count] of Object.entries(settings.slots)) {
    if (position === 'FLEX') continue;
    byPosition(position).slice(0, count).forEach((player) => {
      used.add(player);
      total += player[key] || 0;
    });
  }

  const flexPlayers = players
    .filter((player) => !used.has(player) && (settings.flex || []).includes(player.pos))
    .sort((a, b) => (b[key] || 0) - (a[key] || 0));
  flexPlayers.slice(0, settings.slots.FLEX || 0).forEach((player) => { total += player[key] || 0; });
  return total;
}

function win(home, away) {
  if (home > away) return 1;
  if (home < away) return 0;
  return 0.5;
}
