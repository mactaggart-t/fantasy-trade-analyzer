export async function fetchSleeperLeague(leagueId, lastWeek, fetchPage) {
  const league = await fetchPage(`league/${leagueId}`);
  const [users, sleeperRosters, playerData] = await Promise.all([
    fetchPage(`league/${leagueId}/users`),
    fetchPage(`league/${leagueId}/rosters`),
    fetchPage('players/nfl'),
  ]);

  const namesByOwner = new Map(users.map((user) => [user.user_id, user.metadata?.team_name || user.display_name || user.username || `Team ${user.user_id}`]));
  const teams = {};
  sleeperRosters.forEach((roster) => {
    teams[String(roster.roster_id)] = namesByOwner.get(roster.owner_id) || `Team ${roster.roster_id}`;
  });

  const draftCostByPlayer = {};
  try {
    const drafts = await fetchPage(`league/${leagueId}/drafts`);
    for (const draft of drafts || []) {
      const picks = await fetchPage(`draft/${draft.draft_id}/picks`);
      for (const pick of picks || []) {
        if (pick.player_id) draftCostByPlayer[String(pick.player_id)] = Number(pick.round) || null;
      }
    }
  } catch {}

  const slotNames = { QB: 'QB', RB: 'RB', WR: 'WR', TE: 'TE', K: 'K', DEF: 'DST', DL: 'DL', LB: 'LB', DB: 'DB' };
  const slots = {};
  let superFlex = false;
  let flexCount = 0;
  (league.roster_positions || []).forEach((slot) => {
    const normalized = String(slot).toUpperCase().replace(/[_-]/g, '');
    if (['BN', 'TAXI', 'IR'].includes(normalized)) return;
    if (['SUPERFLEX', 'SFLX', 'SFLEX'].includes(normalized)) {
      superFlex = true;
      flexCount += 1;
      slots.SUPER_FLEX = (slots.SUPER_FLEX || 0) + 1;
    } else if (normalized === 'FLEX') {
      flexCount += 1;
      slots.FLEX = (slots.FLEX || 0) + 1;
    } else if (normalized === 'WRRBFLEX' || normalized === 'RBWRTE') {
      flexCount += 1;
      slots.FLEX = (slots.FLEX || 0) + 1;
    } else {
      const name = slotNames[slot] || slot;
      slots[name] = (slots[name] || 0) + 1;
    }
  });
  if (!Object.keys(slots).length) Object.assign(slots, { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, DST: 1, K: 1 });

  const matchupsByWeek = [];
  const transactionsByWeek = [];
  for (let week = 1; week <= Number(lastWeek); week += 1) {
    const [matchups, transactions] = await Promise.all([
      fetchPage(`league/${leagueId}/matchups/${week}`),
      fetchPage(`league/${leagueId}/transactions/${week}`),
    ]);
    matchupsByWeek.push(matchups || []);
    transactionsByWeek.push(transactions || []);
  }

  const rosters = [];
  const matchups = [];
  for (let week = 1; week <= matchupsByWeek.length; week += 1) {
    const weeklyMatchups = matchupsByWeek[week - 1];
    for (const matchup of weeklyMatchups) {
      const rosterId = String(matchup.roster_id);
      const pointsByPlayer = matchup.players_points || {};
      const players = (matchup.players || []).map((playerId) => {
        const player = playerData[playerId] || {};
        return {
          id: String(playerId),
          name: player.full_name || `${player.first_name || ''} ${player.last_name || ''}`.trim() || String(playerId),
          pos: player.position || '?',
          points: Number(pointsByPlayer[playerId] || 0),
          proj: 0,
          age: Number(player.age) || null,
          birthDate: player.birth_date || null,
          yearsExperience: Number(player.years_exp) || null,
          rookieYear: player.metadata?.rookie_year || null,
          draftCostRound: draftCostByPlayer[String(playerId)] || player.draft_round || null,
        };
      });
      rosters.push({ week, team: rosterId, players });

      const partners = weeklyMatchups.filter((candidate) => candidate.matchup_id === matchup.matchup_id);
      if (partners.length === 2) {
        const first = partners[0];
        const second = partners[1];
        if (String(first.roster_id) === rosterId) {
          matchups.push({
            week,
            home: String(first.roster_id),
            away: String(second.roster_id),
            home_score: Number(first.points || 0),
            away_score: Number(second.points || 0),
          });
        }
      }
    }
  }

  const trades = [];
  for (let week = 1; week <= transactionsByWeek.length; week += 1) {
    for (const transaction of transactionsByWeek[week - 1]) {
      if (transaction.type !== 'trade' || transaction.status !== 'complete') continue;
      const tradeTeams = {};

      for (const [playerId, rosterId] of Object.entries(transaction.adds || {})) {
        const teamId = String(rosterId);
        (tradeTeams[teamId] ||= { gets: [], gives: [] }).gets.push(String(playerId));
      }
      for (const [playerId, rosterId] of Object.entries(transaction.drops || {})) {
        const teamId = String(rosterId);
        (tradeTeams[teamId] ||= { gets: [], gives: [] }).gives.push(String(playerId));
      }

      for (const pick of transaction.draft_picks || []) {
        const receivingTeam = String(pick.owner_id);
        const sendingTeam = String(pick.previous_owner_id);
        const pickId = `PICK:${pick.season}:${pick.round}`;
        (tradeTeams[receivingTeam] ||= { gets: [], gives: [] }).gets.push(pickId);
        (tradeTeams[sendingTeam] ||= { gets: [], gives: [] }).gives.push(pickId);
      }

      if (Object.keys(tradeTeams).length) {
        trades.push({ id: '', week, source: 'sleeper', teams: tradeTeams });
      }
    }
  }

  trades.sort((a, b) => a.week - b.week).forEach((trade, index) => { trade.id = `#${index + 1}`; });

  return {
    settings: { slots, flex: ['RB', 'WR', 'TE'], superFlex, doubleFlex: flexCount >= 2, flexCount },
    teams,
    matchups,
    rosters,
    trades,
  };
}
