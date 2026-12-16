import { Fragment, useState } from 'react'
import {
  Legend,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts'
import playerTeams from './players/team_data.json'
import roundPace from './players/round_pace-v3.json'
import teamRatings from './players/team_ratings.json'
import playerStatsCsv from './players/player_stats.csv?raw'
import tournament from './replay/vct_2027_south_asia_qualifier-v4.json'
import './App.css'

const replayFiles = import.meta.glob('./replay/match_replay_*.json', {
  eager: true,
  import: 'default',
})

function loadReplay(reference, matchId, mapNumber) {
  const replayFile = replayFiles[`./replay/${reference}`]
  if (!replayFile?.replayData) {
    throw new Error(
      `Replay file "${reference}" is missing for ${matchId}, map ${mapNumber}.`,
    )
  }
  return replayFile.replayData
}

const matches = tournament.matches.flatMap((match) =>
  match.maps_played.map((map) => {
    const replay = loadReplay(map.replay_data, match.match_id, map.map_number)
    const sideByTeam = {}

    Object.values(replay.roster).forEach(({ name, team }) => {
      const actualTeam = playerTeams[name]
      if (actualTeam) sideByTeam[actualTeam] = team
    })

    return {
      id: `${match.match_id}-map-${map.map_number}`,
      matchId: match.match_id,
      mapName: map.map,
      tournamentMatch: match,
      replay,
      sideByTeam,
    }
  }),
)

function normalizeTeamCode(code) {
  return code === 'GDL' ? 'GODL' : code
}

function getTournamentTeamName(match, teamCode) {
  return match.veto_sequence?.find(({ team, team_abbr }) =>
    team && normalizeTeamCode(team_abbr) === teamCode,
  )?.team
}

function getTeamRating(teamCode) {
  const teamMap = matches.find(({ sideByTeam }) => sideByTeam[teamCode])
  const teamName = teamMap
    ? getTournamentTeamName(teamMap.tournamentMatch, teamCode)
    : null
  return teamRatings.find(({ team }) => team === teamName)
}

const mapPool = [
  ...new Set(tournament.matches.flatMap((match) => [
    ...(match.maps_played || []).map(({ map }) => map),
    ...(match.maps_unplayed || []),
    ...Object.values(match.picks || {}).flat(),
    ...Object.values(match.bans || {}).flat(),
    match.decider,
  ].filter(Boolean))),
].sort((a, b) => a.localeCompare(b))

const teams = [
  ...new Set(matches.flatMap(({ sideByTeam }) => Object.keys(sideByTeam))),
].sort()

const statsColumnTooltips = {
  team: 'Percentage for the selected team.',
  all: 'Pooled percentage across all mapped teams in the linked replays.',
  n: 'Number of selected-team rounds matching this row.',
}

const mapPoolMetricTooltips = {
  record: 'Selected-team map wins-losses across linked replays; ties are not counted as wins or losses.',
  attack: 'Selected-team round win rate on this map while attacking.',
  leagueAttack: 'Pooled attack round win rate for all mapped teams on this map.',
  defense: 'Selected-team round win rate on this map while defending.',
  leagueDefense: 'Pooled defense round win rate for all mapped teams on this map.',
  pickBanDecider: 'Tournament metadata counts, in order: picks / bans / deciders.',
  sideChosen: "Count of this team's map appearances starting on defense or attack, based on the first replay round.",
}

function getLoadoutValue(round, roster, side) {
  const values = Object.entries(roster)
    .filter(([, player]) => player.team === side)
    .map(([id]) => {
      const states = round.playerStates?.[id] || []
      const start = states.find((state) => state.t === 0) || states[0]
      return start?.loadoutValue
    })
    .filter(Number.isFinite)

  return values.length
    ? values.reduce((total, value) => total + value, 0) / values.length
    : null
}

function getBuyType(value, roundNumber) {
  if ([1, 13].includes(roundNumber)) return 'Pistol'
  if (value === null) return 'Unknown'
  if (value < 2000) return 'Eco'
  if (value < 3900) return 'Force'
  return 'Full buy'
}

function hasOperatorAtStart(round, roster, side) {
  return Object.entries(roster).some(([id, player]) =>
    player.team === side
    && (round.playerStates?.[id] || []).some(
      (state) => state.t === 0 && state.weapon === 'Operator',
    ),
  )
}

function buildTeamRounds(team) {
  return matches.flatMap(({ id, matchId, replay, sideByTeam }) => {
    const side = sideByTeam[team]
    if (!side) return []

    return replay.rounds.map((round, index) => {
      const roundNumber = round.roundNum || index + 1
      const previousRound = replay.rounds[index - 1]
      const ownLoadout = getLoadoutValue(round, replay.roster, side)
      const opponentSide = side === 'A' ? 'B' : 'A'
      const opponentLoadout = getLoadoutValue(round, replay.roster, opponentSide)

      return {
        id,
        matchId,
        map: replay.map,
        roundNumber,
        side,
        phase: round.attackerTeam === side ? 'ATTACK' : 'DEFENSE',
        won: round.winner === side,
        winType: round.winType,
        followsPistol: [2, 14].includes(roundNumber)
          && [1, 13].includes(previousRound?.roundNum || index),
        previousRoundWon: previousRound?.winner === side,
        buyType: getBuyType(ownLoadout, roundNumber),
        hasOperatorAtStart: hasOperatorAtStart(round, replay.roster, side),
        isAntiEco: ![1, 13].includes(roundNumber)
          && ownLoadout !== null
          && ownLoadout > 0
          && opponentLoadout !== null
          && opponentLoadout <= ownLoadout * 0.7,
      }
    })
  })
}

const roundsByTeam = Object.fromEntries(
  teams.map((team) => [team, buildTeamRounds(team)]),
)
const allRounds = Object.values(roundsByTeam).flat()

function getPercent(wins, rounds) {
  return rounds ? Math.round((wins / rounds) * 100) : null
}

const playerRadarMetrics = [
  { key: 'rating', label: 'Rating' },
  { key: 'acs', label: 'ACS' },
  { key: 'kda', label: 'KDA' },
  { key: 'kast', label: 'KAST' },
  { key: 'adr', label: 'ADR' },
  { key: 'hs', label: 'HS%' },
]

const playerCompareMetrics = [
  { key: 'rating', label: 'Average rating' },
  { key: 'kdr', label: 'K/D' },
  { key: 'kills', label: 'Kills' },
  { key: 'deaths', label: 'Deaths', lowerIsBetter: true },
  { key: 'fk', label: 'First kills' },
  { key: 'fd', label: 'First deaths', lowerIsBetter: true },
  { key: 'kast', label: 'KAST' },
  { key: 'adr', label: 'ADR' },
  { key: 'hs', label: 'HS%' },
]

function parseCsvLine(line) {
  const values = []
  let value = ''
  let inQuotes = false

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index]
    if (character === '"') {
      if (inQuotes && line[index + 1] === '"') {
        value += '"'
        index += 1
      } else {
        inQuotes = !inQuotes
      }
    } else if (character === ',' && !inQuotes) {
      values.push(value)
      value = ''
    } else {
      value += character
    }
  }

  values.push(value)
  return values
}

function parsePlayerStatsCsv(csv) {
  const [headerLine, ...dataLines] = csv.trim().split(/\r?\n/)
  const headers = parseCsvLine(headerLine).map((header, index) =>
    index === 0 ? header.replace(/^\uFEFF/, '') : header,
  )

  return dataLines.filter((line) => line.trim()).map((line) => {
    const values = parseCsvLine(line)
    const record = Object.fromEntries(
      headers.map((header, index) => [header, values[index]?.trim() ?? '']),
    )
    const number = (value) => {
      if (!value) return null
      const parsed = Number(value)
      return Number.isFinite(parsed) ? parsed : null
    }
    const percentage = (value) => {
      const parsed = Number.parseFloat(value)
      return Number.isFinite(parsed) ? parsed / 100 : null
    }
    const kills = number(record.K)
    const deaths = number(record.D)
    const assists = number(record.A)

    return {
      name: record['Player Name'],
      team: record.Team,
      map: record.Map,
      role: record.Role,
      rating: number(record.R),
      acs: number(record.ACS),
      kills,
      deaths,
      assists,
      kda: deaths > 0 && Number.isFinite(kills) && Number.isFinite(assists)
        ? (kills + assists) / deaths
        : null,
      kast: percentage(record.KAST),
      adr: number(record.ADR),
      hs: percentage(record['HS%']),
      fk: number(record.FK),
      fd: number(record.FD),
    }
  }).filter((row) => row.name && row.team && row.map && row.role)
}

const playerPerformanceRows = parsePlayerStatsCsv(playerStatsCsv)
const playerPerformanceTeams = [
  ...new Set(playerPerformanceRows.map((row) => row.team)),
].sort((a, b) => a.localeCompare(b))

function mean(values) {
  const validValues = values.filter(Number.isFinite)
  return validValues.length
    ? validValues.reduce((total, value) => total + value, 0) / validValues.length
    : null
}

function averagePlayerMetrics(rows) {
  return Object.fromEntries(playerRadarMetrics.map(({ key }) => [
    key,
    mean(rows.map((row) => row[key])),
  ]))
}

function buildPlayerPerformance(team = '') {
  const teamRows = team
    ? playerPerformanceRows.filter((row) => row.team === team)
    : playerPerformanceRows
  const rowsByMapRole = new Map()

  playerPerformanceRows.forEach((row) => {
    const key = `${row.map}\u0000${row.role}`
    const group = rowsByMapRole.get(key) || []
    group.push(row)
    rowsByMapRole.set(key, group)
  })

  const roleMapAverages = new Map(
    [...rowsByMapRole].map(([key, rows]) => [key, averagePlayerMetrics(rows)]),
  )
  const playersByTeamAndName = new Map()

  teamRows.forEach((row) => {
    const key = `${row.team}\u0000${row.name}`
    const player = playersByTeamAndName.get(key) || {
      name: row.name,
      team: row.team,
      rows: [],
    }
    player.rows.push(row)
    playersByTeamAndName.set(key, player)
  })

  const players = [...playersByTeamAndName.values()].map(({ name, team: playerTeam, rows }) => {
    const roleCounts = new Map()
    rows.forEach(({ role }) => roleCounts.set(role, (roleCounts.get(role) || 0) + 1))
    const topRoleCount = Math.max(...roleCounts.values())
    const topRoles = [...roleCounts]
      .filter(([, count]) => count === topRoleCount)
      .map(([role]) => role)
    const roleAverages = averagePlayerMetrics(rows
      .map((row) => roleMapAverages.get(`${row.map}\u0000${row.role}`))
      .filter(Boolean))

    return {
      key: `${playerTeam}\u0000${name}`,
      name,
      team: playerTeam,
      role: topRoles.length === 1 ? topRoles[0] : 'Flex',
      rows,
      averages: {
        ...averagePlayerMetrics(rows),
        kills: mean(rows.map((row) => row.kills)),
        deaths: mean(rows.map((row) => row.deaths)),
        kdr: mean(rows.map((row) => (
          row.deaths > 0 && Number.isFinite(row.kills)
            ? row.kills / row.deaths
            : null
        ))),
        assists: mean(rows.map((row) => row.assists)),
        fk: mean(rows.map((row) => row.fk)),
        fd: mean(rows.map((row) => row.fd)),
      },
      roleAverages,
    }
  }).sort((a, b) => a.name.localeCompare(b.name) || a.team.localeCompare(b.team))

  return {
    players,
    oqAverages: averagePlayerMetrics(playerPerformanceRows),
    mapAppearances: teamRows.length,
  }
}

function formatPlayerMetric(key, value) {
  if (value === null || !Number.isFinite(value)) return '--'
  if (key === 'kast' || key === 'hs') return `${(value * 100).toFixed(1)}%`
  if (key === 'rating' || key === 'kda' || key === 'kdr') return value.toFixed(2)
  return value.toFixed(1)
}

function buildPlayerRadarData(player, oqAverages) {
  return playerRadarMetrics.map(({ key, label }) => {
    const oqValue = oqAverages[key]
    const toIndex = (value) => (
      Number.isFinite(value) && Number.isFinite(oqValue) && oqValue !== 0
        ? (value / oqValue) * 100
        : null
    )

    return {
      metricKey: key,
      metric: label,
      player: toIndex(player.averages[key]),
      oq: Number.isFinite(oqValue) ? 100 : null,
      role: toIndex(player.roleAverages[key]),
      playerRaw: player.averages[key],
      oqRaw: oqValue,
      roleRaw: player.roleAverages[key],
    }
  })
}

function buildMapPoolRows(team) {
  const teamMatches = tournament.matches
    .map((match) => ({
      match,
      teamName: getTournamentTeamName(match, team),
    }))
    .filter(({ teamName }) => teamName)

  const vetoKnown = teamMatches.filter(({ match, teamName }) =>
    match.veto_sequence?.length
    && Array.isArray(match.picks?.[teamName])
    && Array.isArray(match.bans?.[teamName])
    && match.decider,
  ).length

  const rows = mapPool.map((mapName) => {
    const mapMatches = matches.filter((match) =>
      match.mapName.toLowerCase() === mapName.toLowerCase(),
    )
    let mapWins = 0
    let mapLosses = 0
    let attackWins = 0
    let attackRounds = 0
    let defenseWins = 0
    let defenseRounds = 0
    let leagueAttackWins = 0
    let leagueAttackRounds = 0
    let leagueDefenseWins = 0
    let leagueDefenseRounds = 0
    let attackStarts = 0
    let defenseStarts = 0

    mapMatches.forEach((match) => {
      const side = match.sideByTeam[team]
      if (side) {
        const wins = match.replay.rounds.filter((round) => round.winner === side).length
        const losses = match.replay.rounds.filter((round) => round.winner !== side).length
        if (wins > losses) mapWins += 1
        if (losses > wins) mapLosses += 1

        match.replay.rounds.forEach((round) => {
          if (round.attackerTeam === side) {
            attackRounds += 1
            if (round.winner === side) attackWins += 1
          } else if (round.attackerTeam) {
            defenseRounds += 1
            if (round.winner === side) defenseWins += 1
          }
        })

        const firstRound = match.replay.rounds.find((round) => round.roundNum === 1)
          || match.replay.rounds[0]
        if (firstRound?.attackerTeam) {
          if (firstRound.attackerTeam === side) attackStarts += 1
          else defenseStarts += 1
        }
      }

      Object.values(match.sideByTeam).forEach((teamSide) => {
        match.replay.rounds.forEach((round) => {
          if (round.attackerTeam === teamSide) {
            leagueAttackRounds += 1
            if (round.winner === teamSide) leagueAttackWins += 1
          } else if (round.attackerTeam) {
            leagueDefenseRounds += 1
            if (round.winner === teamSide) leagueDefenseWins += 1
          }
        })
      })
    })

    const pickBanDecider = teamMatches.reduce((counts, { match, teamName }) => {
      if (match.picks?.[teamName]?.some((map) => map.toLowerCase() === mapName.toLowerCase())) {
        counts.picks += 1
      }
      if (match.bans?.[teamName]?.some((map) => map.toLowerCase() === mapName.toLowerCase())) {
        counts.bans += 1
      }
      if (match.decider?.toLowerCase() === mapName.toLowerCase()) {
        counts.deciders += 1
      }
      return counts
    }, { picks: 0, bans: 0, deciders: 0 })

    return {
      mapName,
      record: `${mapWins}-${mapLosses}`,
      appearances: mapWins + mapLosses,
      attack: getPercent(attackWins, attackRounds),
      leagueAttack: getPercent(leagueAttackWins, leagueAttackRounds),
      defense: getPercent(defenseWins, defenseRounds),
      leagueDefense: getPercent(leagueDefenseWins, leagueDefenseRounds),
      pickBanDecider: `${pickBanDecider.picks} / ${pickBanDecider.bans} / ${pickBanDecider.deciders}`,
      sideChosen: [
        defenseStarts ? `Def ${defenseStarts}` : null,
        attackStarts ? `Atk ${attackStarts}` : null,
      ].filter(Boolean).join(' · ') || '--',
    }
  }).sort((a, b) =>
    b.appearances - a.appearances || a.mapName.localeCompare(b.mapName),
  )

  return { rows, vetoKnown, teamMatchCount: teamMatches.length }
}

function getTeamMapOptions(team) {
  return [...new Set(
    matches
      .filter(({ sideByTeam }) => sideByTeam[team])
      .map(({ mapName }) => mapName),
  )].sort((a, b) => a.localeCompare(b))
}

function getMapAnalyticsHref(team, mapName) {
  const search = new URLSearchParams({ team, map: mapName })
  return `${import.meta.env.BASE_URL}map-analytics.html?${search.toString()}`
}

function getFirstKillEvents(round) {
  return round.events
    .filter((event) => event.type === 'kill' && Number.isFinite(event.t))
    .sort((a, b) => a.t - b.t)
}

function wasOpeningPlayerTraded(killEvents, firstKill, replay, tradingSide) {
  return killEvents.slice(1).some((event) =>
    event.t - firstKill.t <= 5000
      && replay.roster[event.actorId]?.team === tradingSide
      && event.targetId === firstKill.actorId,
  )
}

function getMeanSeconds(times) {
  return times.length
    ? Math.round(times.reduce((total, time) => total + time, 0) / times.length / 1000)
    : null
}

const ALL_MAPS = '__all__'

function buildTeamMapAnalytics(team, mapName) {
  const mapMatches = matches.filter(({ mapName: replayMap }) =>
    !mapName || replayMap.toLowerCase() === mapName.toLowerCase(),
  )
  const selectedMaps = mapMatches.filter(({ sideByTeam }) => sideByTeam[team])
  const openingPlayers = new Map()
  const teamFirstKillTimes = []
  const leagueFirstKillTimes = []
  const teamPlantTimes = []
  const leaguePlantTimes = []
  let teamAttackRounds = 0
  let teamAttackWins = 0
  let teamDefenseRounds = 0
  let teamDefenseWins = 0
  let leagueAttackRounds = 0
  let leagueAttackWins = 0
  let leagueDefenseRounds = 0
  let leagueDefenseWins = 0
  let teamDuels = 0
  let teamOpeningKills = 0
  let teamOpeningDeaths = 0
  let teamOpeningDeathsTraded = 0
  let teamOpeningKillsTradedBack = 0
  let leagueDuels = 0
  let leagueOpeningKills = 0
  let leagueOpeningDeaths = 0
  let leagueOpeningDeathsTraded = 0
  let leagueOpeningKillsTradedBack = 0

  mapMatches.forEach(({ replay, sideByTeam }) => {
    const teamSide = sideByTeam[team]
    const mappedSides = new Set(Object.values(sideByTeam))

    replay.rounds.forEach((round) => {
      const attackSide = round.attackerTeam
      if (!attackSide || !mappedSides.has(attackSide)) return
      const defenseSide = attackSide === 'A' ? 'B' : 'A'

      const killEvents = getFirstKillEvents(round)
      const firstKill = killEvents[0]
      const openerSide = replay.roster[firstKill?.actorId]?.team
      const victimSide = replay.roster[firstKill?.targetId]?.team
      const opponentSide = attackSide === 'A' ? 'B' : 'A'
      const openingDeathTraded = firstKill
        && victimSide === attackSide
        && wasOpeningPlayerTraded(killEvents, firstKill, replay, attackSide)
      const openingKillTradedBack = firstKill
        && openerSide === attackSide
        && wasOpeningPlayerTraded(killEvents, firstKill, replay, opponentSide)
      const plant = round.events.find((event) =>
        event.type === 'plant'
          && Number.isFinite(event.t)
          && replay.roster[event.actorId]?.team === attackSide,
      )

      leagueAttackRounds += 1
      if (round.winner === attackSide) leagueAttackWins += 1
      if (mappedSides.has(defenseSide)) {
        leagueDefenseRounds += 1
        if (round.winner === defenseSide) leagueDefenseWins += 1
      }
      if (firstKill) {
        leagueDuels += 1
        leagueFirstKillTimes.push(firstKill.t)
        if (openerSide === attackSide) {
          leagueOpeningKills += 1
          if (openingKillTradedBack) leagueOpeningKillsTradedBack += 1
        }
        if (victimSide === attackSide) {
          leagueOpeningDeaths += 1
          if (openingDeathTraded) leagueOpeningDeathsTraded += 1
        }
      }
      if (plant) leaguePlantTimes.push(plant.t)

      if (!teamSide) return
      if (attackSide !== teamSide) {
        teamDefenseRounds += 1
        if (round.winner === teamSide) teamDefenseWins += 1
        return
      }

      teamAttackRounds += 1
      if (round.winner === teamSide) teamAttackWins += 1
      if (firstKill) {
        teamDuels += 1
        teamFirstKillTimes.push(firstKill.t)
        if (openerSide === teamSide) {
          teamOpeningKills += 1
          if (openingKillTradedBack) teamOpeningKillsTradedBack += 1

          const playerName = replay.roster[firstKill.actorId]?.name
          if (playerName) {
            const player = openingPlayers.get(playerName) || {
              name: playerName,
              openings: 0,
              roundWins: 0,
            }
            player.openings += 1
            if (round.winner === teamSide) player.roundWins += 1
            openingPlayers.set(playerName, player)
          }
        }
        if (victimSide === teamSide) {
          teamOpeningDeaths += 1
          if (openingDeathTraded) teamOpeningDeathsTraded += 1
        }
      }
      if (plant) teamPlantTimes.push(plant.t)
    })
  })

  const fastTeamPlants = teamPlantTimes.filter((time) => time < 30000).length
  const lateTeamPlants = teamPlantTimes.filter((time) => time >= 70000).length
  const fastLeaguePlants = leaguePlantTimes.filter((time) => time < 30000).length
  const lateLeaguePlants = leaguePlantTimes.filter((time) => time >= 70000).length

  return {
    mapCount: selectedMaps.length,
    attackRounds: teamAttackRounds,
    attackWinRate: getPercent(teamAttackWins, teamAttackRounds),
    leagueAttackWinRate: getPercent(leagueAttackWins, leagueAttackRounds),
    defenseRounds: teamDefenseRounds,
    defenseWinRate: getPercent(teamDefenseWins, teamDefenseRounds),
    leagueDefenseWinRate: getPercent(leagueDefenseWins, leagueDefenseRounds),
    firstKillAverage: getMeanSeconds(teamFirstKillTimes),
    leagueFirstKillAverage: getMeanSeconds(leagueFirstKillTimes),
    plantAverage: getMeanSeconds(teamPlantTimes),
    leaguePlantAverage: getMeanSeconds(leaguePlantTimes),
    fastPlantRate: getPercent(fastTeamPlants, teamPlantTimes.length),
    leagueFastPlantRate: getPercent(fastLeaguePlants, leaguePlantTimes.length),
    latePlantRate: getPercent(lateTeamPlants, teamPlantTimes.length),
    leagueLatePlantRate: getPercent(lateLeaguePlants, leaguePlantTimes.length),
    duels: teamDuels,
    openingDuelRate: getPercent(teamOpeningKills, teamDuels),
    leagueOpeningDuelRate: getPercent(leagueOpeningKills, leagueDuels),
    openingDeathsTraded: getPercent(teamOpeningDeathsTraded, teamOpeningDeaths),
    leagueOpeningDeathsTraded: getPercent(
      leagueOpeningDeathsTraded,
      leagueOpeningDeaths,
    ),
    openingKillsTradedBack: getPercent(
      teamOpeningKillsTradedBack,
      teamOpeningKills,
    ),
    leagueOpeningKillsTradedBack: getPercent(
      leagueOpeningKillsTradedBack,
      leagueOpeningKills,
    ),
    openers: [...openingPlayers.values()]
      .map((player) => ({
        ...player,
        share: getPercent(player.openings, teamOpeningKills),
        winRate: getPercent(player.roundWins, player.openings),
      }))
      .sort((a, b) => b.openings - a.openings || a.name.localeCompare(b.name)),
  }
}

const economyRows = [
  {
    label: 'Pistol',
    tooltip: 'Round 1 or 13, regardless of loadout value.',
    matches: (round) => round.buyType === 'Pistol',
  },
  {
    label: 'Anti-eco (opponent at least 30% lower)',
    tooltip: "Non-pistol round where the opponent average starting loadout is at most 70% of the selected team's average.",
    matches: (round) => round.isAntiEco,
  },
  {
    label: 'Round 2 after a pistol loss',
    tooltip: 'Round 2 or 14 when the selected team lost the preceding pistol round.',
    matches: (round) => round.followsPistol && !round.previousRoundWon,
  },
  {
    label: 'Eco',
    tooltip: 'Average starting team loadout value below 2,000.',
    matches: (round) => round.buyType === 'Eco',
  },
  {
    label: 'Force buy',
    tooltip: 'Average starting team loadout value from 2,000 up to (but not including) 3,900.',
    matches: (round) => round.buyType === 'Force',
  },
  {
    label: 'Full buy',
    tooltip: 'Average starting team loadout value of 3,900 or higher.',
    matches: (round) => round.buyType === 'Full buy',
  },
  {
    label: 'Operator bought, attack',
    tooltip: 'At least one selected-team player has an Operator in their t: 0 state, and the team is attacking.',
    matches: (round) => round.hasOperatorAtStart && round.phase === 'ATTACK',
  },
  {
    label: 'Operator bought, defense',
    tooltip: 'At least one selected-team player has an Operator in their t: 0 state, and the team is defending.',
    matches: (round) => round.hasOperatorAtStart && round.phase === 'DEFENSE',
  },
  {
    label: 'Force buy after a loss',
    tooltip: 'Force-buy round where the selected team lost the preceding round.',
    matches: (round) => round.buyType === 'Force'
      && round.previousRoundWon === false,
  },
]

const outcomeRows = {
  ATTACK: [
    {
      label: 'Won by elimination',
      winType: 'opponentEliminated',
      won: true,
      tooltip: 'Selected team won; replay win type is opponentEliminated.',
    },
    {
      label: 'Won on the spike',
      winType: 'bombExploded',
      won: true,
      tooltip: 'Selected team won; replay win type is bombExploded.',
    },
    {
      label: 'Lost to elimination',
      winType: 'opponentEliminated',
      won: false,
      tooltip: 'Selected team lost; replay win type is opponentEliminated.',
    },
    {
      label: 'Lost post-plant (defused)',
      winType: 'bombDefused',
      won: false,
      tooltip: 'Selected team lost; replay win type is bombDefused.',
    },
    {
      label: 'Lost to the clock',
      winType: 'timeExpired',
      won: false,
      tooltip: 'Selected team lost; replay win type is timeExpired.',
    },
  ],
  DEFENSE: [
    {
      label: 'Won by elimination',
      winType: 'opponentEliminated',
      won: true,
      tooltip: 'Selected team won; replay win type is opponentEliminated.',
    },
    {
      label: 'Won by defuse',
      winType: 'bombDefused',
      won: true,
      tooltip: 'Selected team won; replay win type is bombDefused.',
    },
    {
      label: 'Won on the clock',
      winType: 'timeExpired',
      won: true,
      tooltip: 'Selected team won; replay win type is timeExpired.',
    },
    {
      label: 'Lost to elimination',
      winType: 'opponentEliminated',
      won: false,
      tooltip: 'Selected team lost; replay win type is opponentEliminated.',
    },
    {
      label: 'Lost to a detonation',
      winType: 'bombExploded',
      won: false,
      tooltip: 'Selected team lost; replay win type is bombExploded.',
    },
  ],
}

function getRate(rounds, predicate, shareOfRounds = false) {
  const matchingRounds = rounds.filter(predicate)
  const denominator = shareOfRounds ? rounds.length : matchingRounds.length
  const numerator = shareOfRounds
    ? matchingRounds.length
    : matchingRounds.filter((round) => round.won).length

  return {
    percent: denominator ? Math.round((numerator / denominator) * 100) : null,
    count: matchingRounds.length,
  }
}

function formatPercent(value) {
  return value === null ? '--' : `${value}%`
}

function StatsTable({
  rows,
  selectedRounds,
  denominatorRounds,
  shareOfRounds,
  categoryLabel = '',
}) {
  return (
    <table className="stats-table">
      <thead>
        <tr>
          <th aria-label={categoryLabel ? undefined : 'Category'}>{categoryLabel}</th>
          <th title={statsColumnTooltips.team}>TEAM</th>
          <th title={statsColumnTooltips.all}>ALL</th>
          <th title={statsColumnTooltips.n}>N</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const teamRate = getRate(
            selectedRounds,
            row.matches,
            shareOfRounds,
          )
          const allRate = getRate(
            denominatorRounds,
            row.matches,
            shareOfRounds,
          )
          const valueDescription = shareOfRounds
            ? 'Share of all selected-team rounds in this phase ending in this outcome.'
            : 'Round win rate among the rounds matching this category.'
          const rowTooltip = [row.tooltip, valueDescription].filter(Boolean).join(' ')

          return (
            <tr key={row.label}>
              <td title={rowTooltip}>{row.label}</td>
              <td className="team-value" title={`${rowTooltip} Selected team.`}>
                {formatPercent(teamRate.percent)}
              </td>
              <td title={`${rowTooltip} Pooled across all mapped teams.`}>
                {formatPercent(allRate.percent)}
              </td>
              <td title="Number of selected-team rounds matching this category.">
                {teamRate.count}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function Panel({ title, metric, metricTitle, children, className = '' }) {
  return (
    <section className={`panel ${className}`}>
      <div className="panel-heading">
        <h2>{title}</h2>
        <span title={metricTitle}>{metric}</span>
      </div>
      {children}
    </section>
  )
}

function MapPoolPanel({ team }) {
  const { rows, vetoKnown, teamMatchCount } = buildMapPoolRows(team)
  const playedMaps = new Set(getTeamMapOptions(team).map((mapName) => mapName.toLowerCase()))

  return (
    <Panel
      title="MAP POOL AND VETO"
      metric={`veto known for ${vetoKnown} of ${teamMatchCount} matches`}
      metricTitle="Team tournament matches with complete veto sequence, pick, ban, and decider data."
      className="map-pool-panel"
    >
      <div className="map-pool-table-wrapper">
        <table className="map-pool-table">
          <thead>
            <tr>
              <th>MAP</th>
              <th title={mapPoolMetricTooltips.record}>W-L</th>
              <th title={mapPoolMetricTooltips.attack}>ATK</th>
              <th title={mapPoolMetricTooltips.leagueAttack}>LG</th>
              <th title={mapPoolMetricTooltips.defense}>DEF</th>
              <th title={mapPoolMetricTooltips.leagueDefense}>LG</th>
              <th title={mapPoolMetricTooltips.pickBanDecider}>PICK / BAN / DEC</th>
              <th title={mapPoolMetricTooltips.sideChosen}>SIDE CHOSEN</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.mapName}>
                <td className="map-name-cell">
                  {playedMaps.has(row.mapName.toLowerCase()) ? (
                    <a
                      className="map-analytics-link"
                      href={getMapAnalyticsHref(team, row.mapName)}
                      title={`Open ${team} attack analytics for ${row.mapName}.`}
                    >
                      {row.mapName}
                    </a>
                  ) : row.mapName}
                </td>
                <td className="team-value" title={mapPoolMetricTooltips.record}>{row.record}</td>
                <td className="team-value" title={mapPoolMetricTooltips.attack}>{formatPercent(row.attack)}</td>
                <td title={mapPoolMetricTooltips.leagueAttack}>{formatPercent(row.leagueAttack)}</td>
                <td className="team-value" title={mapPoolMetricTooltips.defense}>{formatPercent(row.defense)}</td>
                <td title={mapPoolMetricTooltips.leagueDefense}>{formatPercent(row.leagueDefense)}</td>
                <td className="team-value" title={mapPoolMetricTooltips.pickBanDecider}>{row.pickBanDecider}</td>
                <td className="team-value" title={mapPoolMetricTooltips.sideChosen}>{row.sideChosen}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  )
}

function PlayerPerformanceTooltip({ active, payload }) {
  if (!active || !payload?.length) return null

  const data = payload[0].payload
  const values = [
    { key: 'player', label: 'Player performance', raw: data.playerRaw },
    { key: 'oq', label: 'OQ average', raw: data.oqRaw },
    { key: 'role', label: 'Role average / map', raw: data.roleRaw },
  ]

  return (
    <div className="player-radar-tooltip">
      <strong>{data.metric}</strong>
      {values.map(({ key, label, raw }) => (
        <div key={key}>
          <span>{label}</span>
          <span>
            {formatPlayerMetric(data.metricKey, raw)}
            {Number.isFinite(data[key]) && (
              <small>{` · ${data[key].toFixed(0)} OQ index`}</small>
            )}
          </span>
        </div>
      ))}
    </div>
  )
}

function PlayerPerformanceChart({ player, oqAverages }) {
  const data = buildPlayerRadarData(player, oqAverages)

  return (
    <div className="player-performance-chart">
      <div className="player-chart-heading">
        <div>
          <h3>{player.name} performance</h3>
          <span>{player.rows.length} map appearances · role: {player.role}</span>
        </div>
        <p>Radar values are indexed to the OQ average (100 = average).</p>
      </div>
      <ResponsiveContainer width="100%" height={320}>
        <RadarChart data={data} outerRadius="68%">
          <PolarGrid stroke="#343639" />
          <PolarAngleAxis
            dataKey="metric"
            tick={{ fill: '#a6a8aa', fontSize: 10 }}
          />
          <PolarRadiusAxis
            angle={30}
            domain={[0, 'auto']}
            tick={{ fill: '#777a7d', fontSize: 9 }}
            tickFormatter={(value) => Math.round(value)}
          />
          <Tooltip content={<PlayerPerformanceTooltip />} />
          <Radar
            name="Player performance"
            dataKey="player"
            stroke="#74a7ff"
            fill="#74a7ff"
            fillOpacity={0.24}
          />
          <Radar
            name="OQ average (all roles)"
            dataKey="oq"
            stroke="#e0a85b"
            fill="#e0a85b"
            fillOpacity={0.08}
          />
          <Radar
            name="Role average (per map)"
            dataKey="role"
            stroke="#5bc4a7"
            fill="#5bc4a7"
            fillOpacity={0.08}
          />
          <Legend />
        </RadarChart>
      </ResponsiveContainer>
    </div>
  )
}

function PlayersPanel({ team, filterable = false }) {
  const [selectedTeam, setSelectedTeam] = useState('')
  const [expandedPlayer, setExpandedPlayer] = useState(null)
  const playerTeam = filterable ? selectedTeam : team
  const { mapAppearances, oqAverages, players } = buildPlayerPerformance(playerTeam)

  return (
    <Panel
      title="PLAYERS"
      metric={`${players.length} players · ${mapAppearances} map appearances`}
      metricTitle={filterable
        ? 'All teams are shown by default; each player_stats.csv row is one player-map appearance.'
        : `Only ${team} players are shown; each player_stats.csv row is one player-map appearance.`}
      className="players-panel"
    >
      {filterable && (
        <div className="player-filter-row">
          <label className="player-filter-control">
            <span>FILTER TEAM</span>
            <select
              value={selectedTeam}
              onChange={(event) => {
                setSelectedTeam(event.target.value)
                setExpandedPlayer(null)
              }}
            >
              <option value="">All teams</option>
              {playerPerformanceTeams.map((teamOption) => (
                <option key={teamOption} value={teamOption}>{teamOption}</option>
              ))}
            </select>
          </label>
        </div>
      )}
      <div className="players-table-wrapper">
        <table className="players-table">
          <thead>
            <tr>
              <th>PLAYER</th>
              <th>TEAM</th>
              <th>ROLE</th>
              <th>MAP APPS</th>
              <th title="Average of the R column in player_stats.csv.">RATING</th>
              <th>ACS</th>
              <th title="Average kills / deaths / assists per map appearance.">K / D / A</th>
              <th title="Mean per-map (kills + assists) / deaths.">KDA</th>
              <th>KAST</th>
              <th>ADR</th>
              <th>HS%</th>
              <th>FK / FD</th>
            </tr>
          </thead>
          <tbody>
            {players.length ? players.map((player, index) => {
              const chartId = `player-chart-${index}`
              const isExpanded = expandedPlayer === player.key

              return (
                <Fragment key={player.key}>
                  <tr className={isExpanded ? 'player-row expanded' : 'player-row'}>
                    <td className="player-name-cell">
                      <button
                        type="button"
                        className="player-name-toggle"
                        aria-expanded={isExpanded}
                        aria-controls={isExpanded ? chartId : undefined}
                        onClick={() => setExpandedPlayer(
                          isExpanded ? null : player.key,
                        )}
                      >
                        {player.name}
                        <span className="player-toggle-indicator" aria-hidden="true">
                          {isExpanded ? '-' : '+'}
                        </span>
                      </button>
                    </td>
                    <td>{player.team}</td>
                    <td>{player.role}</td>
                    <td>{player.rows.length}</td>
                    <td className="player-stat-value">{formatPlayerMetric('rating', player.averages.rating)}</td>
                    <td className="player-stat-value">{formatPlayerMetric('acs', player.averages.acs)}</td>
                    <td className="player-stat-value">
                      {[
                        formatPlayerMetric('kills', player.averages.kills),
                        formatPlayerMetric('deaths', player.averages.deaths),
                        formatPlayerMetric('assists', player.averages.assists),
                      ].join(' / ')}
                    </td>
                    <td className="player-stat-value">{formatPlayerMetric('kda', player.averages.kda)}</td>
                    <td className="player-stat-value">{formatPlayerMetric('kast', player.averages.kast)}</td>
                    <td className="player-stat-value">{formatPlayerMetric('adr', player.averages.adr)}</td>
                    <td className="player-stat-value">{formatPlayerMetric('hs', player.averages.hs)}</td>
                    <td className="player-stat-value">
                      {`${formatPlayerMetric('fk', player.averages.fk)} / ${formatPlayerMetric('fd', player.averages.fd)}`}
                    </td>
                  </tr>
                  {isExpanded && (
                    <tr className="player-chart-row">
                      <td colSpan={12}>
                        <div id={chartId}>
                          <PlayerPerformanceChart
                            player={player}
                            oqAverages={oqAverages}
                          />
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            }) : (
              <tr>
                <td colSpan={12}>No player stats are available for this team.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Panel>
  )
}

const compareChartColors = ['#74a7ff', '#e0a85b', '#5bc4a7', '#d77ab5', '#b6a2ed']

function getBestPlayerKeys(players, metric) {
  const values = players
    .map((player) => player.averages[metric.key])
    .filter(Number.isFinite)
  if (!values.length) return new Set()
  const bestValue = metric.lowerIsBetter ? Math.min(...values) : Math.max(...values)

  return new Set(players
    .filter((player) => player.averages[metric.key] === bestValue)
    .map((player) => player.key))
}

function buildCompareRadarData(players) {
  return playerCompareMetrics.map((metric) => {
    const values = players.map((player) => player.averages[metric.key])
    const validValues = values.filter(Number.isFinite)
    const minimum = validValues.length ? Math.min(...validValues) : null
    const maximum = validValues.length ? Math.max(...validValues) : null

    return {
      metric: metric.label,
      ...Object.fromEntries(players.map((player, index) => {
        const value = values[index]
        const span = maximum - minimum
        const score = !Number.isFinite(value)
          ? null
          : span === 0
            ? 100
            : ((metric.lowerIsBetter ? maximum - value : value - minimum) / span) * 100

        return [`player${index}`, score]
      })),
      ...Object.fromEntries(players.map((player, index) => [
        `player${index}Raw`,
        values[index],
      ])),
    }
  })
}

function CompareRadarTooltip({ active, payload, players }) {
  if (!active || !payload?.length) return null

  const data = payload[0].payload
  return (
    <div className="player-radar-tooltip">
      <strong>{data.metric}</strong>
      {players.map((player, index) => (
        <div key={player.key}>
          <span>{player.name}</span>
          <span>
            {formatPlayerMetric(playerCompareMetrics.find(
              ({ label }) => label === data.metric,
            )?.key, data[`player${index}Raw`])}
            {Number.isFinite(data[`player${index}`])
              ? ` · ${data[`player${index}`].toFixed(0)} index`
              : ''}
          </span>
        </div>
      ))}
    </div>
  )
}

function PlayerComparePanel() {
  const { players } = buildPlayerPerformance()
  const [primaryKey, setPrimaryKey] = useState(players[0]?.key || '')
  const [additionalKeys, setAdditionalKeys] = useState([])
  const [pendingKey, setPendingKey] = useState('')
  const primaryPlayer = players.find(({ key }) => key === primaryKey)
  const comparedPlayers = [
    primaryPlayer,
    ...additionalKeys
      .map((key) => players.find((player) => player.key === key))
      .filter(Boolean),
  ].filter(Boolean)
  const radarData = buildCompareRadarData(comparedPlayers)
  const availablePlayers = players.filter(({ key }) =>
    key !== primaryKey && !additionalKeys.includes(key),
  )

  function selectPrimary(key) {
    setPrimaryKey(key)
    setAdditionalKeys((current) => current.filter((playerKey) => playerKey !== key))
    setPendingKey('')
  }

  function addPlayer() {
    if (
      !pendingKey
      || comparedPlayers.length >= 5
      || comparedPlayers.some((player) => player.key === pendingKey)
    ) return
    setAdditionalKeys((current) => [...current, pendingKey])
    setPendingKey('')
  }

  return (
    <section className="player-compare">
      <div className="panel-heading">
        <h2>COMPARE PLAYERS</h2>
        <span>{comparedPlayers.length} / 5 players</span>
      </div>
      <div className="player-compare-controls">
        <label>
          <span>STARTING PLAYER</span>
          <select
            value={primaryKey}
            onChange={(event) => selectPrimary(event.target.value)}
          >
            {players.map((player) => (
              <option key={player.key} value={player.key}>
                {player.name} · {player.team}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>ADD PLAYER</span>
          <select
            value={pendingKey}
            onChange={(event) => setPendingKey(event.target.value)}
            disabled={comparedPlayers.length >= 5 || availablePlayers.length === 0}
          >
            <option value="">Select a player</option>
            {availablePlayers.map((player) => (
              <option key={player.key} value={player.key}>
                {player.name} · {player.team}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="player-compare-add"
          onClick={addPlayer}
          disabled={!pendingKey || comparedPlayers.length >= 5}
        >
          Add player
        </button>
      </div>

      {comparedPlayers.length ? (
        <>
          <div className="player-compare-table-wrapper">
            <table className="player-compare-table">
              <thead>
                <tr>
                  <th>STAT</th>
                  {comparedPlayers.map((player, index) => (
                    <th key={player.key}>
                      <span>{player.name}</span>
                      <small>{player.team}</small>
                      {index > 0 && (
                        <button
                          type="button"
                          className="player-compare-remove"
                          aria-label={`Remove ${player.name}`}
                          onClick={() => setAdditionalKeys((current) =>
                            current.filter((key) => key !== player.key),
                          )}
                        >
                          Remove
                        </button>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {playerCompareMetrics.map((metric) => {
                  const bestPlayerKeys = getBestPlayerKeys(comparedPlayers, metric)
                  return (
                    <tr key={metric.key}>
                      <th>{metric.label}</th>
                      {comparedPlayers.map((player) => (
                        <td
                          key={player.key}
                          className={bestPlayerKeys.has(player.key) ? 'best-value' : ''}
                          title={bestPlayerKeys.has(player.key) ? 'Best in this comparison' : undefined}
                        >
                          {formatPlayerMetric(metric.key, player.averages[metric.key])}
                        </td>
                      ))}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="player-compare-chart">
            <div className="player-chart-heading">
              <div>
                <h3>Player profile comparison</h3>
                <span>Each stat is scaled within this comparison; 100 marks the best value.</span>
              </div>
            </div>
            <ResponsiveContainer width="100%" height={380}>
              <RadarChart data={radarData} outerRadius="68%">
                <PolarGrid stroke="#343639" />
                <PolarAngleAxis dataKey="metric" tick={{ fill: '#a6a8aa', fontSize: 10 }} />
                <PolarRadiusAxis
                  angle={30}
                  domain={[0, 100]}
                  tick={{ fill: '#777a7d', fontSize: 9 }}
                  tickFormatter={(value) => Math.round(value)}
                />
                <Tooltip content={<CompareRadarTooltip players={comparedPlayers} />} />
                {comparedPlayers.map((player, index) => (
                  <Radar
                    key={player.key}
                    name={`${player.name} · ${player.team}`}
                    dataKey={`player${index}`}
                    stroke={compareChartColors[index]}
                    fill={compareChartColors[index]}
                    fillOpacity={0.12}
                  />
                ))}
                <Legend />
              </RadarChart>
            </ResponsiveContainer>
          </div>
        </>
      ) : (
        <p className="player-compare-empty">No player stats are available to compare.</p>
      )}
      <p className="player-compare-note">
        Best values are highlighted per stat; lower deaths and first deaths rank higher.
        Radar scores are relative to the selected players.
      </p>
    </section>
  )
}

function DashboardNavigation({ activePage }) {
  const baseUrl = import.meta.env.BASE_URL

  return (
    <nav className="dashboard-navigation" aria-label="Main navigation">
      <div className="dashboard-navigation-tabs">
        <a
          className={activePage === 'report' ? 'active' : ''}
          href={baseUrl}
          aria-current={activePage === 'report' ? 'page' : undefined}
        >
          Report
        </a>
        <a
          className={activePage === 'map-room' ? 'active' : ''}
          href={`${baseUrl}map-analytics.html`}
          aria-current={activePage === 'map-room' ? 'page' : undefined}
        >
          Map room
        </a>
        <a
          className={activePage === 'player' ? 'active' : ''}
          href={`${baseUrl}players.html`}
          aria-current={activePage === 'player' ? 'page' : undefined}
        >
          Player
        </a>
        <a
          className={activePage === 'compare' ? 'active' : ''}
          href={`${baseUrl}compare.html`}
          aria-current={activePage === 'compare' ? 'page' : undefined}
        >
          Compare
        </a>
      </div>
      <a
        className="dashboard-navigation-info"
        href={`${baseUrl}help.html`}
        aria-label="How are values calculated?"
        title="How are values calculated?"
      >
        i
      </a>
    </nav>
  )
}

function formatSeconds(value) {
  return value === null ? '--' : `${value}s`
}

function PaceTimeRow({ label, teamValue, leagueValue, tooltip }) {
  const teamPosition = teamValue === null ? null : Math.min(teamValue, 100)
  const leaguePosition = leagueValue === null ? null : Math.min(leagueValue, 100)

  return (
    <div className="map-pace-row" title={tooltip}>
      <span className="map-pace-label">{label}</span>
      <div className="map-pace-track" aria-hidden="true">
        {teamPosition !== null && (
          <span className="map-pace-marker team" style={{ left: `${teamPosition}%` }} />
        )}
        {leaguePosition !== null && (
          <span className="map-pace-marker league" style={{ left: `${leaguePosition}%` }} />
        )}
      </div>
      <span className="map-pace-values">
        {formatSeconds(teamValue)}
        <small>lg {formatSeconds(leagueValue)}</small>
      </span>
    </div>
  )
}

function PacePercentRow({ label, teamValue, leagueValue, tooltip }) {
  return (
    <div className="map-pace-percent-row" title={tooltip}>
      <span>{label}</span>
      <span>
        {formatPercent(teamValue)}
        <small>lg {formatPercent(leagueValue)}</small>
      </span>
    </div>
  )
}

function MapAnalyticsDashboard() {
  const searchParams = new URLSearchParams(window.location.search)
  const requestedTeam = searchParams.get('team')
  const initialTeam = teams.includes(requestedTeam) ? requestedTeam : teams[0] || ''
  const initialMaps = getTeamMapOptions(initialTeam)
  const requestedMap = searchParams.get('map')
  const initialMap = initialMaps.includes(requestedMap)
    ? requestedMap
    : ALL_MAPS
  const [selectedTeam, setSelectedTeam] = useState(initialTeam)
  const [selectedMap, setSelectedMap] = useState(initialMap)
  const availableMaps = getTeamMapOptions(selectedTeam)
  const stats = buildTeamMapAnalytics(
    selectedTeam,
    selectedMap === ALL_MAPS ? '' : selectedMap,
  )
  const rating = getTeamRating(selectedTeam)
  const teamPace = roundPace.find(({ team }) => team === rating?.team)?.pace
  const teamPaceCategories = ['Rush', 'Fast', 'Default', 'Late', 'No plant']

  function updateUrl(team, mapName) {
    const params = new URLSearchParams()
    if (team) params.set('team', team)
    if (mapName && mapName !== ALL_MAPS) params.set('map', mapName)
    const query = params.toString()
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${query ? `?${query}` : ''}`,
    )
  }

  function handleTeamChange(event) {
    const nextTeam = event.target.value
    const nextMaps = getTeamMapOptions(nextTeam)
    const nextMap = selectedMap === ALL_MAPS || nextMaps.includes(selectedMap)
      ? selectedMap
      : ALL_MAPS
    setSelectedTeam(nextTeam)
    setSelectedMap(nextMap)
    updateUrl(nextTeam, nextMap)
  }

  function handleMapChange(event) {
    const nextMap = event.target.value
    setSelectedMap(nextMap)
    updateUrl(selectedTeam, nextMap)
  }

  return (
    <>
      <DashboardNavigation activePage="map-room" />
      <main className="map-analytics-app">
      <header className="map-analytics-header">
        <div>
          <p className="eyebrow">VALORANT / TEAM MAP ANALYTICS</p>
          <h1>{selectedTeam} / {selectedMap === ALL_MAPS ? 'All maps' : selectedMap || 'No map data'}</h1>
        </div>
      </header>

      <div className="map-analytics-controls">
        <label>
          <span>TEAM</span>
          <select value={selectedTeam} onChange={handleTeamChange}>
            {teams.map((team) => <option key={team} value={team}>{team}</option>)}
          </select>
        </label>
        <label>
          <span>MAP</span>
          <select
            value={selectedMap}
            onChange={handleMapChange}
            disabled={!availableMaps.length}
          >
            <option value={ALL_MAPS}>All maps</option>
            {availableMaps.map((map) => <option key={map} value={map}>{map}</option>)}
          </select>
        </label>
      </div>

      <TeamIdentifier team={selectedTeam} />

      {availableMaps.length ? (
        <>
          <Panel
            title="ATTACK / DEFENSE ROUNDS"
            metric={`${stats.mapCount} maps`}
            metricTitle="Selected-team map appearances for the current map selection."
            className="map-analytics-panel"
          >
            <div className="map-round-results">
              <div className="map-round-result">
                <div className="map-round-result-heading">
                  <span>ATTACK</span>
                  <span>{stats.attackRounds} rounds</span>
                </div>
                <div
                  className="map-analytics-score"
                  title="Selected-team attack round wins divided by selected-team attack rounds."
                >
                  <strong>{formatPercent(stats.attackWinRate)}</strong>
                  <span>lg {formatPercent(stats.leagueAttackWinRate)}</span>
                </div>
              </div>
              <div className="map-round-result">
                <div className="map-round-result-heading">
                  <span>DEFENSE</span>
                  <span>{stats.defenseRounds} rounds</span>
                </div>
                <div
                  className="map-analytics-score"
                  title="Selected-team defense round wins divided by selected-team defense rounds."
                >
                  <strong>{formatPercent(stats.defenseWinRate)}</strong>
                  <span>lg {formatPercent(stats.leagueDefenseWinRate)}</span>
                </div>
              </div>
            </div>
          </Panel>

          <Panel
            title="PACE"
            metric="seconds from barrier drop"
            metricTitle="Means use replay event timestamps in milliseconds, converted to seconds."
            className="map-analytics-panel"
          >
            <div className="map-pace-rows">
              <PaceTimeRow
                label="First kill"
                teamValue={stats.firstKillAverage}
                leagueValue={stats.leagueFirstKillAverage}
                tooltip="Average time of the first kill in this team's attack rounds, compared with all mapped teams for the current map selection."
              />
              <PaceTimeRow
                label="Plant"
                teamValue={stats.plantAverage}
                leagueValue={stats.leaguePlantAverage}
                tooltip="Average time of spike plants in this team's attack rounds, compared with all mapped teams for the current map selection."
              />
              <div className="map-pace-axis" aria-hidden="true">
                <span />
                <div><span>0s</span><span>50</span><span>100</span></div>
                <span />
              </div>
              <PacePercentRow
                label="Fast hit (plant < 30s)"
                teamValue={stats.fastPlantRate}
                leagueValue={stats.leagueFastPlantRate}
                tooltip="Share of planted attack rounds with a plant before 30 seconds for the current map selection."
              />
              <PacePercentRow
                label="Late plant (70s+)"
                teamValue={stats.latePlantRate}
                leagueValue={stats.leagueLatePlantRate}
                tooltip="Share of planted attack rounds with a plant at or after 70 seconds for the current map selection."
              />
            </div>
            <div className="map-pace-distribution">
              <div className="map-pace-distribution-header">
                <span>TEAM-WIDE PACE</span>
                <span>ROUNDS</span>
                <span>SHARE</span>
                <span>WON</span>
              </div>
              {teamPace ? teamPaceCategories.map((category) => {
                const pace = teamPace[category]
                if (!pace) return null

                return (
                  <div className="map-pace-distribution-row" key={category}>
                    <span>{category}</span>
                    <span>{pace.rounds}</span>
                    <span>{pace.share_pct}%</span>
                    <span>{Number.isFinite(pace.won_pct) ? `${pace.won_pct}%` : '--'}</span>
                  </div>
                )
              }) : (
                <p className="map-analytics-note">No team-wide pace data is available.</p>
              )}
            </div>
            <p className="map-analytics-note">
              Team-wide pace is independent of the selected map. Plant-site labels are omitted because replay coordinates are not mapped to validated A/B site boundaries.
            </p>
          </Panel>

          <Panel
            title="OPENING DUELS"
            metric={`${stats.duels} duels`}
            metricTitle="Attack rounds with a recorded first kill for the current map selection."
            className="map-analytics-panel"
          >
            <div
              className="map-analytics-score"
              title="Share of attack-round opening kills won by the selected team's attackers."
            >
              <strong>{formatPercent(stats.openingDuelRate)}</strong>
              <span>lg {formatPercent(stats.leagueOpeningDuelRate)}</span>
            </div>
            <div className="opening-trade-metrics">
              <PacePercentRow
                label="Opening deaths traded"
                teamValue={stats.openingDeathsTraded}
                leagueValue={stats.leagueOpeningDeathsTraded}
                tooltip="Opening deaths traded by the attacking team within 5 seconds, divided by its opening deaths."
              />
              <PacePercentRow
                label="Opening kills traded back"
                teamValue={stats.openingKillsTradedBack}
                leagueValue={stats.leagueOpeningKillsTradedBack}
                tooltip="Opening killers eliminated by the defending team within 5 seconds, divided by attacking opening kills."
              />
            </div>
            <div className="opening-players-heading">
              <span>WHO OPENS</span>
              <span>SHARE</span>
              <span>WON</span>
              <span>N</span>
            </div>
            {stats.openers.length ? (
              <div className="opening-players-list">
                {stats.openers.map((player) => (
                  <div className="opening-player-row" key={player.name}>
                    <span className="opening-player-name" title={player.name}>{player.name}</span>
                    <span className="opening-share-bar" aria-hidden="true">
                      <span style={{ width: `${player.share || 0}%` }} />
                    </span>
                    <span>{formatPercent(player.share)}</span>
                    <span>{formatPercent(player.winRate)}</span>
                    <span>{player.openings}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="map-analytics-note">No opening kills were recorded for this team's attack rounds.</p>
            )}
          </Panel>
        </>
      ) : (
        <Panel title="MAP ANALYTICS" className="map-analytics-panel">
          <p className="map-analytics-note">No linked map replays are available for this team.</p>
        </Panel>
      )}
      </main>
    </>
  )
}

function TeamIdentifier({ team }) {
  const teamMaps = matches.filter(({ sideByTeam }) => sideByTeam[team])
  const rating = getTeamRating(team)
  const players = Object.entries(playerTeams)
    .filter(([, playerTeam]) => playerTeam === team)
    .map(([player]) => player)
    .sort((a, b) => a.localeCompare(b))
  const year = tournament.dates.match(/\d{4}/)?.[0]
  const latestDate = teamMaps.reduce((latest, { tournamentMatch }) => {
    const date = tournamentMatch.date?.split(',')[0]
    if (!date) return latest

    const timestamp = Date.parse(`${date} ${year}`)
    if (!Number.isFinite(timestamp) || (latest && timestamp <= latest.timestamp)) {
      return latest
    }

    return { date, timestamp }
  }, null)

  return (
    <section className="team-identifier" aria-label={`${rating?.team || team} team identifier`}>
      <div className="team-identifier-main">
        <h2>{rating?.team || team}</h2>
        <p className="team-identifier-meta">
          {rating?.region || 'Region unavailable'}
          {' · '}
          {teamMaps.length} linked map replays
          {latestDate && ` · last played ${latestDate.date}, ${year}`}
        </p>
        {players.length > 0 && (
          <div className="team-roster" aria-label="Team players">
            {players.map((player) => (
              <span className="team-roster-tag" key={player}>{player}</span>
            ))}
          </div>
        )}
      </div>
      <div className="team-rating">
        <strong className="team-rating-value">{rating?.rating ?? '--'}</strong>
        <span className="team-rating-label">RATING</span>
        {rating && (
          <p className="team-rating-context">
            ± {rating.rating_deviation} · #{rating.active_rank} active, #{rating.regional_rank} {rating.region}
          </p>
        )}
      </div>
    </section>
  )
}

function TeamDashboard() {
  const [selectedTeam, setSelectedTeam] = useState(teams[0] || '')
  const activeTeam = teams.includes(selectedTeam) ? selectedTeam : teams[0]
  const selectedRounds = roundsByTeam[activeTeam] || []
  const matchCount = new Set(selectedRounds.map((round) => round.matchId)).size
  const attackRounds = selectedRounds.filter((round) => round.phase === 'ATTACK')
  const defenseRounds = selectedRounds.filter((round) => round.phase === 'DEFENSE')
  const allAttackRounds = allRounds.filter((round) => round.phase === 'ATTACK')
  const allDefenseRounds = allRounds.filter((round) => round.phase === 'DEFENSE')

  return (
    <>
      <DashboardNavigation activePage="report" />
      <main className="app">
      <header className="dashboard-header">
        <div>
          <p className="eyebrow">VALORANT / MATCH ANALYTICS</p>
          <h1>Team performance</h1>
        </div>
        <div className="header-actions">
          <label className="team-picker">
            <span>SELECT TEAM</span>
            <select
              value={activeTeam}
              onChange={(event) => setSelectedTeam(event.target.value)}
              disabled={!teams.length}
            >
              {teams.map((team) => (
                <option key={team} value={team}>{team}</option>
              ))}
            </select>
          </label>
        </div>
      </header>

      <TeamIdentifier team={activeTeam} />

      <div className="dataset-summary">
        <span title="Distinct tournament match IDs with linked maps for the selected team.">
          {matchCount} matches
        </span>
        <span title="Selected-team rounds across all linked map replays.">
          {selectedRounds.length} rounds analyzed
        </span>
      </div>

      <div id="players">
        <PlayersPanel team={activeTeam} />
      </div>

      <MapPoolPanel team={activeTeam} />

      <div className="dashboard-grid">
        <Panel
          title="ECONOMY"
          metric="round win"
          metricTitle="Selected-team wins divided by selected-team rounds matching each economy category."
        >
          <StatsTable
            rows={economyRows}
            selectedRounds={selectedRounds}
            denominatorRounds={allRounds}
          />
        </Panel>

        <Panel
          title="HOW ROUNDS END"
          metric="share of rounds"
          metricTitle="Percentage of all selected-team rounds in each phase ending in each outcome."
        >
          {Object.entries(outcomeRows).map(([phase, rows]) => {
            const phaseRounds = phase === 'ATTACK' ? attackRounds : defenseRounds
            const allPhaseRounds = phase === 'ATTACK' ? allAttackRounds : allDefenseRounds

            return (
              <div className="outcome-group" key={phase}>
                <StatsTable
                  rows={rows.map((outcome) => ({
                    ...outcome,
                    matches: (round) => round.winType === outcome.winType
                      && round.won === outcome.won,
                  }))}
                  selectedRounds={phaseRounds}
                  denominatorRounds={allPhaseRounds}
                  shareOfRounds
                  categoryLabel={phase}
                />
              </div>
            )
          })}
        </Panel>
      </div>
      <p className="footnote">
        All is pooled across mapped teams in the linked tournament replays. Buy types use average player loadout value.
      </p>
      </main>
    </>
  )
}

function PlayerAnalyticsDashboard() {
  return (
    <>
      <DashboardNavigation activePage="player" />
      <main className="app">
        <header className="dashboard-header">
          <div>
            <p className="eyebrow">VALORANT / PLAYER ANALYTICS</p>
            <h1>Player performance</h1>
          </div>
        </header>
        <PlayersPanel filterable />
      </main>
    </>
  )
}

function PlayerCompareDashboard() {
  return (
    <>
      <DashboardNavigation activePage="compare" />
      <main className="app">
        <header className="dashboard-header">
          <div>
            <p className="eyebrow">VALORANT / PLAYER ANALYTICS</p>
            <h1>Compare players</h1>
          </div>
        </header>
        <PlayerComparePanel />
      </main>
    </>
  )
}

export default function App() {
  const path = window.location.pathname
  if (path.endsWith('/map-analytics.html')) return <MapAnalyticsDashboard />
  if (path.endsWith('/players.html')) return <PlayerAnalyticsDashboard />
  if (path.endsWith('/compare.html')) return <PlayerCompareDashboard />
  return <TeamDashboard />
}
