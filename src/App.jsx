import { useEffect, useState } from 'react'
import { analyzeData, deriveDynastyRules, prepareData } from './analyzer'
import { fetchSleeperLeague } from './sleeper'

function formatted(value, digits = 1) {
  const formattedValue = `${value > 0 ? '+' : ''}${value.toFixed(digits)}`
  const className = value > 0.004 ? 'p' : value < -0.004 ? 'n' : ''
  return <span className={className}>{formattedValue}</span>
}

function tradeGrade(result, mean, deviation) {
  const score = result.pa + result.wa * 8 + result.pp * 0.1 + result.wp * 1.5 + (result.keeperValue || 0) * 0.25 + (result.dynastyValue || 0) * 0.15
  const z = (score - mean) / (deviation || 1)
  if (z >= 1) return 'A'
  if (z >= 0) return 'B'
  if (z >= -1) return 'C'
  if (z >= -2) return 'D'
  return 'F'
}

function gradeClass(grade) {
  if (grade.startsWith('A')) return 'grade-a'
  if (grade.startsWith('B')) return 'grade-b'
  if (grade.startsWith('C')) return 'grade-c'
  if (grade.startsWith('D')) return 'grade-d'
  return 'grade-f'
}

function Overview({ data, analysis, playoffSpots, setPlayoffSpots }) {
  const standings = Object.keys(data.teams).map((team) => ({
    team,
    wins: analysis.records[team]?.wins || 0,
    points: analysis.records[team]?.points || 0,
    winsWithout: (analysis.records[team]?.wins || 0) - (analysis.totals[team]?.wa || 0),
    pointsWithout: (analysis.records[team]?.points || 0) - (analysis.totals[team]?.pa || 0),
  }))

  const rankTeams = (key, secondary) => {
    const ranks = {}
    ;[...standings].sort((a, b) => b[key] - a[key] || b[secondary] - a[secondary]).forEach((row, index) => {
      ranks[row.team] = index + 1
    })
    return ranks
  }
  const ranks = rankTeams('wins', 'points')
  const ranksWithout = rankTeams('winsWithout', 'pointsWithout')
  standings.sort((a, b) => ranks[a.team] - ranks[b.team])

  const maximumWinEffect = Math.max(1, ...Object.values(analysis.totals).map((total) => Math.abs(total.wa)))

  return (
    <>
      <div className="card">
        <div className="hd">
          <b>Standings with and without trades</b>
          <label className="m">
            Playoff spots
            <input
              type="number"
              value={playoffSpots}
              min="1"
              max={standings.length}
              style={{ width: 64, margin: 0 }}
              onChange={(event) => setPlayoffSpots(Math.max(1, Number(event.target.value) || 1))}
            />
          </label>
        </div>

        <div className="standings-table w">
          <table>
            <thead>
              <tr>
                <th>Team</th><th>Rank</th><th>W</th><th>PF</th><th>Rank w/o trades</th><th>W w/o</th><th>Trade effect</th>
              </tr>
            </thead>
            <tbody>
              {standings.map((row) => {
                const rank = ranks[row.team]
                const rankWithout = ranksWithout[row.team]
                const gained = rank <= playoffSpots && rankWithout > playoffSpots
                const lost = rank > playoffSpots && rankWithout <= playoffSpots
                return (
                  <tr key={row.team}>
                    <td>{analysis.teamNames[row.team]}</td>
                    <td>{rank}</td>
                    <td>{row.wins}</td>
                    <td>{row.points.toFixed(1)}</td>
                    <td>{rankWithout}{rank !== rankWithout ? ` (${rankWithout > rank ? '▼' : '▲'}${Math.abs(rank - rankWithout)})` : ''}</td>
                    <td>{row.winsWithout}</td>
                    <td>
                      {formatted(row.wins - row.winsWithout, 1)}
                      {gained ? <span className="pill p"> trades got them in</span> : null}
                      {lost ? <span className="pill n"> trades cost them a spot</span> : null}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <div className="standings-cards">
          {standings.map((row) => {
            const rank = ranks[row.team]
            const rankWithout = ranksWithout[row.team]
            const gained = rank <= playoffSpots && rankWithout > playoffSpots
            const lost = rank > playoffSpots && rankWithout <= playoffSpots
            return (
              <section className="standing-card" key={row.team}>
                <div className="standing-head">
                  <div><span className="asset-label">Team</span><div className="standing-name">{analysis.teamNames[row.team]}</div></div>
                  <span className="standing-rank">#{rank}</span>
                </div>
                <div className="standing-grid">
                  <div className="standing-stat"><span>Wins</span><b>{row.wins}</b></div>
                  <div className="standing-stat"><span>Points for</span><b>{row.points.toFixed(1)}</b></div>
                  <div className="standing-stat"><span>W/o trades</span><b>{row.winsWithout}</b></div>
                </div>
                <div className="trade-verdict">
                  <span className="m">Rank w/o trades: <b>#{rankWithout}</b></span>
                  <span>{formatted(row.wins - row.winsWithout, 1)}</span>
                </div>
                {gained ? <span className="pill p">Playoff spot gained</span> : null}
                {lost ? <span className="pill n">Playoff spot lost</span> : null}
              </section>
            )
          })}
        </div>
        <p className="m">"Without trades" subtracts each team's summed per-trade wins and points, so it is approximate where trades overlap. Ties are broken by points for.</p>
      </div>

      <div className="card">
        <b>Wins added by trades</b>
        {Object.entries(analysis.totals).sort((a, b) => b[1].wa - a[1].wa).map(([team, total]) => (
          <div className="bar" key={team}>
            <span>{analysis.teamNames[team]}</span>
            <i style={{ width: `${Math.abs(total.wa) / maximumWinEffect * 40}%`, background: `var(${total.wa >= 0 ? '--pos' : '--neg'})` }} />
            <b>{formatted(total.wa, 1)}</b>
          </div>
        ))}
      </div>
    </>
  )
}

function TradeCard({ row, analysis, teamNames }) {
  const winners = (key) => Object.entries(row.results).sort((a, b) => b[1][key] - a[1][key])
  const verdict = (key) => {
    const ranked = winners(key)
    const difference = ranked[0][1][key] - ranked[1][1][key]
    return `${teamNames(ranked[0][0])} ${difference < 10 ? '(roughly even)' : `by ${difference.toFixed(0)} pts`}`
  }

  const flipped = row.matchupEffects.filter((effect) => effect.current !== effect.counterfactual)
  const unchanged = row.matchupEffects.filter((effect) => effect.current === effect.counterfactual)

  const names = (ids) => ids.map((id) => {
    if (String(id).startsWith('PICK:')) {
      const [, season, round] = String(id).split(':')
      return `${season} Round ${round}`
    }
    return analysis.playerNames[id] || id
  }).join(', ') || '—'

  return (
    <article className="trade-card">
      <div className="trade-head">
        <span><b>Trade {row.trade.id}</b>{row.trade.inferred ? <span className="m"> (inferred)</span> : null}</span>
        <span className="week-badge">{analysis.leagueFormat === 'redraft' ? 'Redraft' : analysis.leagueFormat === 'keeper' ? 'Keeper' : 'Dynasty'} · Week {row.trade.week}</span>
      </div>
      <div className="trade-verdict">
        <div><span className="asset-label">At a glance</span><b>{verdict('pa')}</b></div>
        <span className="m">Projections: {verdict('pp')}</span>
      </div>
      <div className="trade-teams">
        {Object.entries(row.results).map(([team, result]) => {
          const grade = tradeGrade(result, analysis.gradeMean, analysis.gradeDeviation)
          return (
            <section className="trade-team" key={team}>
              <div className="trade-team-head">
                <div><span className="asset-label">Team</span><div className="trade-team-name">{teamNames(team)}</div></div>
                <span className={`grade ${gradeClass(grade)}`} title="Trade grade">{grade}</span>
              </div>
              <div className="trade-assets">
                <div className="asset-list"><span className="asset-label">Gets</span><div className="asset-names">{names(result.gets)}</div></div>
                <div className="asset-list"><span className="asset-label">Gives</span><div className="asset-names">{names(result.gives)}</div></div>
              </div>
              <div className="trade-stats">
                <div className="trade-stat"><span>Weeks held</span><b>{result.weeksHeld}</b></div>
                <div className="trade-stat"><span>Actual points</span><b>{formatted(result.pa)}</b></div>
                <div className="trade-stat"><span>Actual wins</span><b>{formatted(result.wa, 1)}</b></div>
                <div className="trade-stat"><span>Proj. points</span><b>{formatted(result.pp)}</b></div>
                {analysis.leagueFormat === 'keeper' ? <div className="trade-stat"><span>Keeper value</span><b>{formatted(result.keeperValue || 0)}</b></div> : null}
                {analysis.leagueFormat === 'dynasty' ? <div className="trade-stat"><span>Dynasty value</span><b>{formatted(result.dynastyValue || 0)}</b></div> : null}
              </div>
            </section>
          )
        })}
      </div>

      {Object.entries(row.results).some(([, result]) => Object.keys(result.playerImpact).length) ? (
        <details>
          <summary>Player impact</summary>
          <p className="m">
            {Object.entries(row.results).map(([team, result]) => {
              const impacts = Object.entries(result.playerImpact)
                .sort((a, b) => b[1] - a[1])
                .map(([id, value]) => `${analysis.playerNames[id] || id} ${value.toFixed(1)}`)
                .join(', ')
              return impacts ? <span key={team}><b>{teamNames(team)}</b> — {impacts}<br /></span> : null
            })}
          </p>
        </details>
      ) : null}

      {Object.entries(row.results).some(([, result]) => result.keeperDetails?.length) ? (
        <details>
          <summary>Keeper cost estimate</summary>
          <p className="m">
            {Object.entries(row.results).map(([team, result]) => {
              const details = (result.keeperDetails || []).map((detail) => {
                const name = analysis.playerNames[detail.playerId] || detail.playerId
                const rounds = detail.roundsSaved.toFixed(detail.roundsSaved % 1 ? 1 : 0)
                return `${detail.direction === 'incoming' ? '+' : '−'}${name}: ${rounds} round${detail.roundsSaved === 1 ? '' : 's'} saved (${detail.originalRound ? `round ${detail.originalRound}` : 'unknown cost'})`
              }).join('; ')
              return details ? <span key={team}><b>{teamNames(team)}</b> — {details}<br /></span> : null
            })}
          </p>
        </details>
      ) : null}

      {Object.entries(row.results).some(([, result]) => result.dynastyDetails?.length) ? (
        <details>
          <summary>Dynasty value estimate</summary>
          <p className="m">
            {Object.entries(row.results).map(([team, result]) => {
              const details = (result.dynastyDetails || []).map((detail) => {
                const name = analysis.playerNames[detail.playerId] || detail.playerId
                const age = detail.age != null ? `, age ${detail.age}` : ''
                return `${detail.direction === 'incoming' ? '+' : '−'}${name}: ${detail.value.toFixed(0)} points${age}`
              }).join('; ')
              return details ? <span key={team}><b>{teamNames(team)}</b> — {details}<br /></span> : null
            })}
          </p>
        </details>
      ) : null}

      {flipped.length ? (
        <><p><b>Matchups flipped ({flipped.length})</b></p><ul>{flipped.map((effect) => (
          <li key={`${effect.week}-${effect.home}-${effect.away}`}>
            Wk {effect.week}: {teamNames(effect.home)} {(effect.homeScore).toFixed(1)} – {(effect.awayScore).toFixed(1)} {teamNames(effect.away)}
            <span className="m"> ({effect.current === 1 ? `${teamNames(effect.home)} wins` : effect.current === 0 ? `${teamNames(effect.away)} wins` : 'tie'})</span>
          </li>
        ))}</ul></>
      ) : <p className="m">No matchup results changed.</p>}

      {unchanged.length ? (
        <details><summary>{unchanged.length} other matchups affected, result unchanged</summary></details>
      ) : null}
    </article>
  )
}

export default function App() {
  const [leagueId, setLeagueId] = useState('')
  const [platform, setPlatform] = useState('espn')
  const [leagueFormat, setLeagueFormat] = useState('redraft')
  const [keeperRoundPenalty, setKeeperRoundPenalty] = useState('1')
  const [year, setYear] = useState('2026')
  const [lastWeek, setLastWeek] = useState('14')
  const [workerUrl, setWorkerUrl] = useState(() => localStorage.getItem('wurl') || '')
  const [swid, setSwid] = useState('')
  const [s2, setS2] = useState('')
  const [json, setJson] = useState('')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [setupVisible, setSetupVisible] = useState(true)
  const [activeTab, setActiveTab] = useState('overview')
  const [playoffSpots, setPlayoffSpots] = useState(4)
  const [data, setData] = useState(null)
  const [analysis, setAnalysis] = useState(null)
  const [shareStatus, setShareStatus] = useState('')
  const [shared, setShared] = useState(false)

  useEffect(() => {
    const id = new URLSearchParams(location.search).get('l')
    if (/^[a-f0-9]{16}$/.test(id || '')) {
      setShared(true)
      fetch(`/api/league/${id}`).then(async (response) => {
        if (!response.ok) throw new Error('This share link could not be loaded.')
        runLeague(await response.json())
      }).catch((loadError) => {
        setError(loadError.message)
        setSetupVisible(false)
      })
    }
  }, [])

  const runLeague = (league) => {
    setError('')
    try {
      const prepared = prepareData([league])
      prepared.leagueFormat = league.leagueFormat || leagueFormat
      prepared.keeperRules = {
        roundPenalty: Number(keeperRoundPenalty) || 1,
        futureSeasons: 3,
        roundValue: 12,
      }
      prepared.dynastyRules = deriveDynastyRules(prepared.settings)
      const result = analyzeData(prepared)
      setData(prepared)
      setAnalysis(result)
      setSetupVisible(false)
      setPlayoffSpots(Math.ceil(Object.keys(prepared.teams).length / 2))
    } catch (runError) {
      setError(`Error: ${runError.message}`)
    }
  }

  const analyzeJson = () => {
    setError('')
    try {
      const parsed = json.trim() ? [JSON.parse(json)] : null
      if (!parsed) throw new Error('Paste JSON or choose a file first')
      runLeague(parsed[0])
    } catch (runError) {
      setError(`Error: ${runError.message}`)
    }
  }

  const handleFiles = async (event) => {
    try {
      const files = await Promise.all([...event.target.files].map((file) => file.text().then(JSON.parse)))
      setJson('')
      setError('')
      const prepared = prepareData(files)
      const result = analyzeData(prepared)
      setData(prepared)
      setAnalysis(result)
      setSetupVisible(false)
      setPlayoffSpots(Math.ceil(Object.keys(prepared.teams).length / 2))
    } catch (fileError) {
      setError(`Error: ${fileError.message}`)
    }
  }

  const fetchLeague = async () => {
    if (!leagueId.trim()) {
      setError(platform === 'espn' ? 'Enter a numeric league ID.' : 'Enter a Sleeper league ID.')
      return
    }
    if (platform === 'espn' && !/^\d+$/.test(leagueId)) {
      setError('Enter a numeric ESPN league ID.')
      return
    }
    const base = ['localhost', '127.0.0.1'].includes(location.hostname) ? workerUrl.trim().replace(/\/$/, '') : ''
    setError('')
    setStatus('Loading settings…')
    try {
      if (platform === 'sleeper') {
        setStatus('Loading Sleeper league…')
        const fetchPage = async (path) => {
          const response = await fetch(`${base}/api/sleeper/${path}`)
          if (!response.ok) throw new Error(`Sleeper request failed (${response.status}). Check the league ID.`)
          return response.json()
        }
        const sleeperData = await fetchSleeperLeague(leagueId.trim(), Number(lastWeek), fetchPage)
        sleeperData.leagueFormat = leagueFormat
        runLeague(sleeperData)
        setStatus('')
        return
      }
      const call = async (kind, query, filter) => {
        const response = await fetch(`${base}/espn`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ leagueId, year, kind, query, filter, swid: swid || undefined, s2: s2 || undefined }),
        })
        if (!response.ok) {
          throw new Error(`ESPN request failed (${response.status}). ${response.status === 401 || response.status === 403 ? 'For a private league, add your SWID and espn_s2 cookies.' : 'Check the league ID, season and Worker URL.'}`)
        }
        return response.json()
      }

      const league = { espnRaw: true, weeks: {}, tx: { transactions: [], comm: [] } }
      league.tx.settings = (await call('league', 'view=mSettings')).settings
      for (let week = 1; week <= Number(lastWeek); week += 1) {
        setStatus(`Week ${week} of ${lastWeek}…`)
        const transactions = await call('league', `scoringPeriodId=${week}&view=mTransactions2`)
        league.tx.transactions.push(...(transactions.transactions || []).filter((transaction) => transaction.type !== 'ROSTER'))

        const weekly = await call('league', `scoringPeriodId=${week}&view=mRoster&view=mMatchup&view=mTeam`)
        league.weeks[week] = {
          scoringPeriodId: week,
          teams: weekly.teams.map((team) => ({
            id: team.id,
            name: team.name,
            location: team.location,
            nickname: team.nickname,
            roster: team.roster && {
              entries: team.roster.entries.map((entry) => {
                const player = entry.playerPoolEntry.player
                return {
                  playerId: entry.playerId,
                  playerPoolEntry: {
                    player: {
                      fullName: player.fullName,
                      defaultPositionId: player.defaultPositionId,
                      stats: (player.stats || []).filter((stat) => stat.scoringPeriodId === week && stat.statSplitTypeId === 1).map((stat) => ({
                        scoringPeriodId: stat.scoringPeriodId,
                        statSplitTypeId: 1,
                        statSourceId: stat.statSourceId,
                        appliedTotal: stat.appliedTotal,
                      })),
                    },
                  },
                }
              }),
            },
          })),
        }
        if (week == Number(lastWeek)) {
          league.weeks[week].schedule = (weekly.schedule || []).map((matchup) => ({
            matchupPeriodId: matchup.matchupPeriodId,
            home: matchup.home && { teamId: matchup.home.teamId, totalPoints: matchup.home.totalPoints },
            away: matchup.away && { teamId: matchup.away.teamId, totalPoints: matchup.away.totalPoints },
          }))
        }
      }

      setStatus('Loading trade feed…')
      const filter = JSON.stringify({ topics: { filterType: { value: ['ACTIVITY_TRANSACTIONS'] }, limit: 50, limitPerMessageSet: { value: 25 }, offset: 0, sortMessageDate: { sortPriority: 1, sortAsc: false }, sortFor: { sortPriority: 2, sortAsc: false }, filterIncludeMessageTypeIds: { value: [244] } } })
      for (let offset = 0; offset < 2000; offset += 50) {
        const communication = await call('comm', 'view=kona_league_communication', filter.replace('"offset":0', `"offset":${offset}`))
        const topics = communication.topics || []
        if (!topics.length) break
        league.tx.comm.push(...topics)
      }

      setStatus('Analyzing…')
      runLeague(league)
      setStatus('')
    } catch (fetchError) {
      setStatus('')
      setError(`Error: ${fetchError.message}`)
    }
  }

  const teamNames = (team) => data?.teams[team] || `Team ${team}`

  const share = async () => {
    setShareStatus('Saving…')
    try {
      const base = ['localhost', '127.0.0.1'].includes(location.hostname) ? workerUrl.trim().replace(/\/$/, '') : ''
      const response = await fetch(`${base}/api/save`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(data),
      })
      if (!response.ok) throw new Error()
      const { id } = await response.json()
      const url = `${location.origin}${location.pathname}?l=${id}`
      setShareStatus(`Share link: ${url}`)
      try { await navigator.clipboard.writeText(url); setShareStatus(`${url} (copied)`) } catch {}
    } catch {
      setShareStatus('Share links need the Cloudflare deployment with a KV namespace.')
    }
  }

  const manualOptions = () => {
    if (!/^\d+$/.test(leagueId)) {
      setStatus('Enter a numeric league ID.')
      return
    }
    const base = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${year}/segments/0/leagues/${leagueId}`
    setStatus(`Open ${base} in your browser, or use the Fetch button.`)
  }

  return (
    <>
      <h1>Fantasy Trade Analyzer</h1>
      <p className="s">Counterfactual analysis: each trade is reversed on its own and the lineups, scores and matchups are replayed. Runs entirely in your browser.</p>

      {setupVisible ? (
        <div id="setup">
          <div className="card">
            <b>1 · Get your data from a league platform</b>
            <div className="platform-options">
              <label><input type="radio" name="platform" value="espn" checked={platform === 'espn'} onChange={() => setPlatform('espn')} /> ESPN</label>
              <label><input type="radio" name="platform" value="sleeper" checked={platform === 'sleeper'} onChange={() => setPlatform('sleeper')} /> Sleeper</label>
            </div>
            <label className="m">League format
              <select value={leagueFormat} onChange={(event) => setLeagueFormat(event.target.value)}>
                <option value="redraft">Redraft</option>
                <option value="keeper">Keeper</option>
                <option value="dynasty">Dynasty</option>
              </select>
            </label>
            {leagueFormat === 'keeper' ? (
              <div className="keeper-settings">
                <label>Round penalty per kept year
                  <input type="number" min="0" step="0.5" value={keeperRoundPenalty} onChange={(event) => setKeeperRoundPenalty(event.target.value)} />
                </label>
              </div>
            ) : null}
            <p className="m">{platform === 'espn' ? <>Your league ID is the <code>leagueId=</code> number in your ESPN league URL.</> : 'Enter the numeric Sleeper league ID from the league URL.'}</p>
            <input value={leagueId} onChange={(event) => setLeagueId(event.target.value)} placeholder="League ID" inputMode="numeric" />
            {platform === 'espn' ? <input type="number" value={year} onChange={(event) => setYear(event.target.value)} title="Season" /> : null}
            <input type="number" value={lastWeek} onChange={(event) => setLastWeek(event.target.value)} title="Last regular-season week" />
            <br />
            {!['localhost', '127.0.0.1'].includes(location.hostname) ? null : (
              <input
                style={{ width: '100%', maxWidth: 380 }}
                value={workerUrl}
                onChange={(event) => { setWorkerUrl(event.target.value); localStorage.setItem('wurl', event.target.value) }}
                placeholder="Worker URL (leave blank if hosted on the same Worker)"
              />
            )}
            {platform === 'espn' ? <details>
              <summary>Private league? Add your ESPN cookies</summary>
              <input type="password" autoComplete="off" value={swid} onChange={(event) => setSwid(event.target.value)} placeholder="SWID" />
              <input type="password" autoComplete="off" value={s2} onChange={(event) => setS2(event.target.value)} placeholder="espn_s2" style={{ width: 240 }} />
              <p className="m">Sent only to your Worker, which forwards them to ESPN. Never stored by this page. Skip this if your Worker already has them saved as secrets.</p>
            </details> : null}
            <button type="button" onClick={fetchLeague}>Fetch &amp; analyze</button>
            <button type="button" style={{ background: 'var(--mut)' }} onClick={manualOptions}>Manual options</button>
            <span className="m"> {status}</span>
          </div>

          <div className="card">
            <b>2 · Analyze</b>
            <p className="m">Upload ESPN JSON files, or paste your own JSON.</p>
            <textarea value={json} onChange={(event) => setJson(event.target.value)} placeholder="Paste league JSON here, or choose a file…" />
            <label className="b">Choose file(s)<input type="file" accept=".json" multiple hidden onChange={handleFiles} /></label>
            <button type="button" onClick={analyzeJson}>Analyze</button>
            <div id="err">{error}</div>
            <details>
              <summary>Expected JSON format</summary>
              <pre className="m" style={{ whiteSpace: 'pre-wrap' }}>{`{
  "settings": {"slots": {"QB":1,"RB":2,"WR":2,"TE":1,"FLEX":1,"DST":1,"K":1}, "flex": ["RB","WR","TE"]},
  "teams": {"1": "Team name"},
  "matchups": [{"week":1,"home":1,"away":2,"home_score":101.2,"away_score":95.4}],
  "rosters": [{"week":1,"team":1,"players":[{"id":"p1","name":"A","pos":"RB","points":12.3,"proj":10.1}]}],
  "trades": [{"id":"t1","week":5,"teams":{"1":{"gets":["p1"],"gives":["p2"]},"2":{"gets":["p2"],"gives":["p1"]}}}]
}`}</pre>
            </details>
          </div>
        </div>
      ) : null}

      {data && analysis ? (
        <div>
          <div className="tb">
            <div className="tabs">
              <button className={activeTab === 'overview' ? 'on' : ''} onClick={() => setActiveTab('overview')}>Overview</button>
              <button className={activeTab === 'trades' ? 'on' : ''} onClick={() => setActiveTab('trades')}>Trades</button>
            </div>
            {!shared ? (
              <div>
                <button type="button" onClick={share}>Create share link</button>
                <button type="button" style={{ background: 'var(--mut)' }} onClick={() => setSetupVisible(true)}>Change data</button>
              </div>
            ) : null}
          </div>
          {shareStatus ? <div className="m">{shareStatus}</div> : null}

          {activeTab === 'overview' ? (
            <Overview data={data} analysis={analysis} playoffSpots={playoffSpots} setPlayoffSpots={setPlayoffSpots} />
          ) : (
            <>
              {analysis.rows.map((row) => <TradeCard key={row.trade.id} row={row} analysis={analysis} teamNames={teamNames} />)}
              <p className="m">Method: lineups are optimized for your slot settings. A player's value is credited to a trade only while the receiving team keeps him (ownership window). Each trade is reversed in isolation with all other moves held fixed. Matchup flips and wins use actual points; projected columns use pre-week projections.</p>
            </>
          )}
        </div>
      ) : null}
    </>
  )
}
